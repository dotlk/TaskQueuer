import { InputState, TextareaState } from "gpui-base";
import {
  appHome,
  agents,
  checking,
  closeOverlay,
  exec,
  focused,
  hc,
  nextCommand,
  openOverlay,
  props,
  readTextFile,
  run,
  setShared,
  shared,
  spaces,
  terminals,
  writeTextFile,
} from "herdr";
import { submitAgentPrompt, pollAgent } from "../agent/agent-bridge.js";
import {
  createTask,
  emptyStore,
  normalizeRunningQueues,
  pendingTasks,
  pauseQueueIfEmpty,
  placeCancelledTaskAfterApproved,
  prioritizeReadyTask,
  setTaskStatus,
  taskPrompt,
} from "../queue/task-model.js";
import { loadQueue, queueDataPath, saveQueue } from "../storage/queue-storage.js";
import { renderEditPrompt, renderNewTask, renderPanel } from "../ui/queue-view.js";

const DATA_PATH = queueDataPath(appHome());
const NEW_TASK_DRAFT_KEY = "task-queue-herdr:new-task-draft";
const CREATE_TASK_COMMAND = "create-task";

/** @param {unknown} error */
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export default class TaskQueueController {
  /** @type {"panel" | "new-task" | "edit-prompt"} */
  mode = "panel";
  /** @type {string | null} */
  dialogAgentId = null;
  /** @type {string | null} */
  dialogTaskId = null;
  /** @type {string} */
  dialogTaskTitle = "";
  /** @type {string | null} */
  overlayId = null;
  /** @type {import("../queue/task-types.js").QueueStore} */
  store = emptyStore();
  /** @type {string | null} */
  snapshot = null;
  /** @type {string | null} */
  agentId = null;
  /** @type {string | null} */
  lastFocusedAgent = null;
  /** @type {string | null} */
  expanded = null;
  /** @type {string | null} */
  confirmRemoveTaskId = null;
  /** @type {number | null} */
  dragIndex = null;
  /** @type {number | null} */
  dragTargetIndex = null;
  /** @type {{ index: number, x: number, y: number } | null} */
  dragPress = null;
  busy = false;
  /** @type {string | null} */
  sendingTaskId = null;
  /** @type {"task" | "decision" | null} */
  sendingPurpose = null;
  /** @type {string | null} */
  cancelPendingApprovalId = null;
  /** @type {string | null} */
  cancelingTaskId = null;
  loadingFrame = 0;
  polling = false;
  /** @type {string | null} */
  lastPolledAgentId = null;
  /** @type {Record<string, number>} */
  lastProgressReadAtByAgent = {};
  processingMessage = "";
  error = "";
  /** @type {import("gpui-base").InputState} */
  title = null;
  /** @type {import("gpui-base").TextareaState} */
  prompt = null;
  /** @type {import("../queue/task-types.js").TaskOptions} */
  taskOptions = { gitCommit: false, gitPush: false };
  /** @type {{ checking: boolean, repo: boolean, origin: boolean, message: string }} */
  gitCapabilities = { checking: false, repo: false, origin: false, message: "" };
  /** @type {string | null} */
  lastDraftId = null;

  /** @param {any} _props @param {any} cx */
  init(_props, cx) {
    const initialProps = _props ?? props() ?? {};
    this.mode = initialProps.mode === "new-task" || initialProps.mode === "edit-prompt"
      ? initialProps.mode
      : "panel";
    this.dialogAgentId = initialProps.agentId ?? null;
    this.dialogTaskId = initialProps.taskId ?? null;
    this.dialogTaskTitle = initialProps.taskTitle ?? "";
    this.overlayId = props()?.overlay ?? initialProps.overlay ?? null;
    this.store = emptyStore();
    this.snapshot = null;
    this.agentId = this.mode === "new-task"
      ? this.dialogAgentId
      : focused()?.agent ?? focused()?.terminal ?? null;
    this.lastFocusedAgent = focused()?.agent ?? null;
    this.expanded = null;
    this.confirmRemoveTaskId = null;
    this.dragIndex = null;
    this.dragTargetIndex = null;
    this.dragPress = null;
    this.busy = false;
    this.sendingTaskId = null;
    this.sendingPurpose = null;
    this.cancelPendingApprovalId = null;
    this.cancelingTaskId = null;
    this.loadingFrame = 0;
    this.polling = false;
    this.lastPolledAgentId = null;
    this.lastProgressReadAtByAgent = {};
    this.processingMessage = "";
    this.error = "";
    this.title = InputState.new({ placeholder: "Nome curto da tarefa" });
    this.prompt = TextareaState.new({
      value: initialProps.prompt ?? "",
      placeholder: "Descreva o resultado esperado, o contexto relevante e os limites do trabalho.",
      rows: 5,
    });
    this.title.on("change", (_event, cx) => cx.notify());
    this.prompt.on("change", (_event, cx) => cx.notify());
    this.taskOptions = { gitCommit: false, gitPush: false };
    this.gitCapabilities = { checking: false, repo: false, origin: false, message: "" };

    if (!checking() && this.mode === "new-task") {
      cx.spawn(async (/** @type {any} */ cx) => this.detectGitCapabilities(cx));
    }

    if (!checking() && this.mode === "panel") {
      cx.spawn(async (/** @type {any} */ cx) => this.detectGitCapabilities(cx));
      cx.spawn(async (/** @type {any} */ cx) => {
        try {
          const loaded = await loadQueue(readTextFile, DATA_PATH);
          this.snapshot = loaded.snapshot;
          this.store = loaded.store;
          if (normalizeRunningQueues(this.store) || loaded.migrated) await this.save(cx);
          cx.notify();
        } catch (error) {
          this.error = `Não foi possível carregar as filas: ${errorMessage(error)}`;
          cx.notify();
        }
      });
      cx.timer.every(500, (/** @type {any} */ cx) => {
        this.syncFocusedAgent(cx);
        pollAgent(this, cx);
      });
      cx.timer.every(250, (/** @type {any} */ cx) => {
        const taskIsRunning = this.queue().tasks.some((task) => task.status === "In Progress" || task.waitingForCommandApproval);
        if (this.sendingTaskId || this.cancelPendingApprovalId || this.cancelingTaskId ||
            this.processingMessage || taskIsRunning) {
          this.loadingFrame = (this.loadingFrame + 1) % 4;
          cx.notify();
        }
      });
      cx.spawn(async (/** @type {any} */ cx) => {
        for (;;) {
          const command = await nextCommand();
          if (command === CREATE_TASK_COMMAND || command === `task-queue-herdr.${CREATE_TASK_COMMAND}` ||
              command.endsWith(`:${CREATE_TASK_COMMAND}`)) {
            await this.consumeNewTaskDraft(cx);
          }
        }
      });
    }
  }

  /** @param {string | null} [agentId] @returns {import("../queue/task-types.js").AgentQueue} */
  queue(agentId = this.agentId) {
    if (!agentId) return { agentId: null, running: false, tasks: [] };
    if (!this.store.queues[agentId]) {
      this.store.queues[agentId] = { agentId, running: false, tasks: [] };
    }
    return this.store.queues[agentId];
  }

  /** @param {any} cx */
  async save(cx, showProcessing = true) {
    const ownsProcessingMessage = showProcessing && !this.processingMessage;
    if (ownsProcessingMessage) this.processingMessage = "Salvando alterações da fila…";
    cx.notify();
    try {
      this.snapshot = await saveQueue(writeTextFile, DATA_PATH, this.store, this.snapshot);
      if (showProcessing) this.error = "";
    } catch (error) {
      this.error = `Falha ao salvar. Recarregue antes de editar novamente: ${errorMessage(error)}`;
    } finally {
      if (ownsProcessingMessage) this.processingMessage = "";
      cx.notify();
    }
  }

  /** @param {string | null} [agentId] @returns {(Record<string, any> & { address: string, name?: string, program?: { name?: string } }) | null} */
  selectedTerminal(agentId = this.agentId) {
    const selected = agentId;
    const terminal = selected
      ? terminals().find((item) => item.address === selected)
      : terminals().find((item) => item.address === focused()?.terminal);
    return terminal ? /** @type {Record<string, any> & { address: string }} */ (/** @type {unknown} */ (terminal)) : null;
  }

  /** @param {any} cx */
  syncFocusedAgent(cx) {
    const focusedAgent = focused()?.agent ?? null;
    if (focusedAgent === this.lastFocusedAgent) return;
    this.lastFocusedAgent = focusedAgent;
    if (!focusedAgent || !agents().some((agent) => agent.address === focusedAgent)) return;
    this.agentId = focusedAgent;
    this.expanded = null;
    this.confirmRemoveTaskId = null;
    this.processingMessage = "";
    cx.notify();
  }

  /** @param {any} cx */
  async detectGitCapabilities(cx) {
    const terminal = this.selectedTerminal();
    const currentFocus = focused();
    const availableSpaces = spaces();
    const space = availableSpaces.find((entry) => entry.id === (terminal?.space ?? currentFocus?.space)) ??
      availableSpaces.find((entry) => entry.active);
    const candidates = [terminal?.cwd, currentFocus?.cwd, space?.folder]
      .filter((path, index, all) => Boolean(path) && all.indexOf(path) === index);
    const on = terminal?.machine ?? space?.machine ?? null;
    if (candidates.length === 0) {
      this.gitCapabilities = { checking: false, repo: false, origin: false, message: "Pasta do agente indispon\u00edvel; op\u00e7\u00f5es Git desativadas." };
      cx.notify();
      return;
    }
    this.gitCapabilities = { checking: true, repo: false, origin: false, message: "Verificando Git..." };
    cx.notify();
    try {
      let repositoryPath = null;
      for (const cwd of candidates) {
        const result = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on, timeout: 5000 });
        if (result.code === 0 && result.stdout.trim()) {
          repositoryPath = cwd;
          break;
        }
      }
      if (!repositoryPath) {
        this.gitCapabilities = { checking: false, repo: false, origin: false, message: "Este projeto n\u00e3o est\u00e1 em um reposit\u00f3rio Git." };
      } else {
        const origin = await exec("git", ["remote", "get-url", "origin"], { cwd: repositoryPath, on, timeout: 5000 });
        const hasOrigin = origin.code === 0 && Boolean(origin.stdout.trim());
        this.gitCapabilities = {
          checking: false,
          repo: true,
          origin: hasOrigin,
          message: hasOrigin ? "Reposit\u00f3rio Git e origin detectados." : "Reposit\u00f3rio Git detectado, mas n\u00e3o h\u00e1 remote origin.",
        };
      }
    } catch (error) {
      this.gitCapabilities = {
        checking: false,
        repo: false,
        origin: false,
        message: "N\u00e3o foi poss\u00edvel verificar o Git: " + errorMessage(error),
      };
    }
    if (!this.gitCapabilities.repo) this.taskOptions = { ...this.taskOptions, gitCommit: false, gitPush: false };
    else if (!this.gitCapabilities.origin) this.taskOptions = { ...this.taskOptions, gitPush: false };
    cx.notify();
  }
  /** @param {"gitCommit" | "gitPush"} option */
  toggleTaskOption(option) {
    if (option === "gitCommit" && !this.gitCapabilities.repo) return;
    if (option === "gitPush" && !this.gitCapabilities.origin) return;
    const enabled = !this.taskOptions[option];
    this.taskOptions = {
      ...this.taskOptions,
      [option]: enabled,
      ...(option === "gitPush" && enabled ? { gitCommit: true } : {}),
      ...(option === "gitCommit" && !enabled ? { gitPush: false } : {}),
    };
  }

  /** @param {import("../queue/task-types.js").Task} task @param {"gitCommit" | "gitPush"} option @param {any} cx */
  toggleTaskOptionForTask(task, option, cx) {
    const queue = this.queue();
    if (task.status === "Ready" || task.status === "Done" || !queue.tasks.includes(task)) return;
    if (this.gitCapabilities.checking) return;
    if (option === "gitCommit" && !this.gitCapabilities.repo) return;
    if (option === "gitPush" && !this.gitCapabilities.origin) return;

    task.options ??= { gitCommit: false, gitPush: false };
    const enabled = !task.options[option];
    task.options = {
      ...task.options,
      [option]: enabled,
      ...(option === "gitPush" && enabled ? { gitCommit: true } : {}),
      ...(option === "gitCommit" && !enabled ? { gitPush: false } : {}),
    };
    this.save(cx);
  }

  /** @param {any} cx */
  async consumeNewTaskDraft(cx) {
    /** @type {{ requestId?: string, action?: string, agentId?: string, taskId?: string, title?: string, prompt?: string, options?: import("../queue/task-types.js").TaskOptions } | null} */
    const draft = /** @type {any} */ (shared(NEW_TASK_DRAFT_KEY));
    if (!draft?.requestId || !draft.prompt?.trim() || draft.requestId === this.lastDraftId) return;
    this.lastDraftId = draft.requestId;
    setShared(NEW_TASK_DRAFT_KEY, null);
    if (draft.action === "edit-prompt") {
      const queue = this.queue(draft.agentId ?? null);
      const task = queue.tasks.find((entry) => entry.id === draft.taskId);
      if (!task || !this.canEditPrompt(task)) {
        this.error = "Este prompt não pode mais ser editado porque a tarefa já foi aprovada ou começou.";
        cx.notify();
        return;
      }
      task.prompt = draft.prompt.trim();
      this.error = "";
      await this.save(cx);
      return;
    }
    if (!draft.agentId || !draft.title?.trim()) return;
    await this.createTask(cx, {
      agentId: draft.agentId,
      title: draft.title,
      prompt: draft.prompt,
      options: draft.options ?? { gitCommit: false, gitPush: false },
    });
  }

  /** @param {any} cx */
  openNewTask(cx) {
    if (!this.agentId) {
      this.error = "Selecione um agente antes de criar a tarefa.";
      cx.notify();
      return;
    }
    openOverlay({
      mod: "task-queue-herdr",
      props: { mode: "new-task", agentId: this.agentId },
      kind: "dialog",
      width: 520,
      height: 640,
    });
  }

  /** @param {import("../queue/task-types.js").Task} task */
  canEditPrompt(task) {
    return !task.approved && (task.status === "Queued" || task.status === "Waiting");
  }

  /** @param {import("../queue/task-types.js").Task} task @param {any} cx */
  openEditPrompt(task, cx) {
    if (!this.canEditPrompt(task)) return;
    openOverlay({
      mod: "task-queue-herdr",
      props: {
        mode: "edit-prompt",
        agentId: this.agentId,
        taskId: task.id,
        taskTitle: task.title,
        prompt: task.prompt,
      },
      kind: "dialog",
      width: 560,
      height: 520,
    });
  }

  /** @param {any} cx */
  submitNewTask(cx) {
    const title = this.title.value().trim();
    const prompt = this.prompt.value().trim();
    if (!title || !prompt) return;
    setShared(NEW_TASK_DRAFT_KEY, {
      requestId: `draft-${Date.now()}`,
      agentId: this.dialogAgentId,
      title,
      prompt,
      options: { ...this.taskOptions },
    });
    run(`task-queue-herdr.${CREATE_TASK_COMMAND}`);
    closeOverlay(this.overlayId);
  }

  /** @param {any} cx */
  submitPromptEdit(cx) {
    const prompt = this.prompt.value().trim();
    if (!prompt || !this.dialogAgentId || !this.dialogTaskId) return;
    setShared(NEW_TASK_DRAFT_KEY, {
      requestId: `edit-${Date.now()}`,
      action: "edit-prompt",
      agentId: this.dialogAgentId,
      taskId: this.dialogTaskId,
      prompt,
    });
    run(`task-queue-herdr.${CREATE_TASK_COMMAND}`);
    closeOverlay(this.overlayId);
  }

  /** @param {any} cx @param {{ agentId: string, title: string, prompt: string, options: import("../queue/task-types.js").TaskOptions }} draft */
  async createTask(cx, draft) {
    const title = draft.title.trim();
    const prompt = draft.prompt.trim();
    if (!draft.agentId || !title || !prompt || this.busy) return;
    this.busy = true;
    try {
      const task = createTask(title, prompt, draft.options);
      const queue = this.queue(draft.agentId);
      if (queue.running) this.setStatus(task, "Waiting");
      queue.tasks.push(task);
      this.error = "";
      await this.save(cx);
    } catch (error) {
      this.error = `Não foi possível adicionar a tarefa: ${errorMessage(error)}`;
      cx.notify();
    } finally {
      this.busy = false;
      cx.notify();
    }
  }

  /** @param {import("../queue/task-types.js").Task} task @param {import("../queue/task-types.js").TaskStatus} status */
  setStatus(task, status) {
    setTaskStatus(task, status);
  }

  /** @param {any} cx */
  async startQueue(cx) {
    const queue = this.queue();
    queue.running = true;
    queue.started = true;
    for (const task of queue.tasks) {
      if (task.status === "Queued" || task.status === "Waiting" || task.status === "Ready") {
        task.approved = false;
        this.setStatus(task, "Waiting");
      }
    }
    pauseQueueIfEmpty(queue);
    await this.save(cx);
  }

  /** @param {any} cx */
  async stopQueue(cx) {
    const queue = this.queue();
    queue.running = false;
    for (const task of queue.tasks) {
      if (task.status === "Waiting" || task.status === "Ready" || task.status === "Queued") {
        task.approved = false;
        this.setStatus(task, "Queued");
      }
    }
    await this.save(cx);
  }

  /** @param {import("../queue/task-types.js").Task} task @param {any} cx @param {boolean} [preapproved] @param {string | null} [agentId] */
  approve(task, cx, preapproved = false, agentId = this.agentId) {
    const queue = this.queue(agentId);
    const showQueueMessage = () => this.agentId === agentId;
    if (!queue.running) {
      if (showQueueMessage()) this.error = "Inicie ou retome a fila antes de aprovar a tarefa.";
      cx.notify();
      return;
    }

    const anotherTaskIsActive = queue.tasks.some((entry) => entry.id !== task.id &&
      (entry.status === "In Progress" || entry.status === "Blocked" || entry.status === "Awaiting Approval"));
    const anotherTaskIsBeingSent = Boolean(this.sendingTaskId && this.sendingTaskId !== task.id);
    if (task.status === "Ready" && !preapproved && (anotherTaskIsActive || anotherTaskIsBeingSent)) {
      task.approved = false;
      this.setStatus(task, "Waiting");
      placeCancelledTaskAfterApproved(queue, task);
      this.error = "A aprovação de " + task.title + " foi removida.";
      this.save(cx);
      return;
    }

    if (!preapproved && (task.status === "Queued" || task.status === "Waiting")) {
      prioritizeReadyTask(queue, task);
      if (anotherTaskIsActive || anotherTaskIsBeingSent) {
        this.error = task.title + " aprovada e priorizada.";
        this.save(cx);
        return;
      }
      const nextReady = queue.tasks.find((entry) => entry.status === "Ready");
      if (nextReady && nextReady.id !== task.id) {
        this.save(cx);
        this.approve(nextReady, cx, true, agentId);
        return;
      }
    }

    if (task.status === "Queued" && preapproved) this.setStatus(task, "Ready");

    const terminal = this.selectedTerminal(agentId);
    if ((task.status !== "Ready" && task.status !== "Waiting") || this.sendingTaskId) return;
    if (!terminal) {
      if (showQueueMessage()) this.error = "Não encontrei o terminal do agente selecionado. Selecione o agente novamente e tente outra vez.";
      cx.notify();
      return;
    }
    task.approved = true;
    this.sendingTaskId = task.id;
    this.sendingPurpose = "task";
    if (agentId) this.lastProgressReadAtByAgent[agentId] = 0;
    this.cancelPendingApprovalId = null;
    task.waitingForCommandApproval = false;
    this.setStatus(task, "In Progress");
    if (showQueueMessage()) this.error = "Enviando tarefa ao agente…";
    cx.notify();
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        if (this.cancelPendingApprovalId === task.id) {
          if (showQueueMessage()) this.error = "Aprovação cancelada. A tarefa continua aguardando.";
          return;
        }
        const execution = await submitAgentPrompt(
          terminal,
          taskPrompt(task),
          () => this.cancelPendingApprovalId === task.id,
        );
        if (this.cancelPendingApprovalId === task.id) {
          let interruptionError = "";
          try {
            const interruption = await hc(["interrupt", "--timeout", "1", terminal.address]);
            if (interruption.code !== 0) {
              interruptionError = interruption.stderr || interruption.stdout || "O Herdr não confirmou a interrupção.";
            }
          } catch (error) {
            interruptionError = errorMessage(error);
          }
          if (interruptionError) throw new Error(interruptionError);
          this.setStatus(task, this.queue(agentId).running ? "Waiting" : "Queued");
          placeCancelledTaskAfterApproved(this.queue(agentId), task);
          if (showQueueMessage()) this.error = "Aprovação desfeita. Se o prompt ficou no campo de texto, limpe-o manualmente.";
          await this.save(cx, showQueueMessage());
          return;
        }
        task.execution = execution;
        this.setStatus(task, "In Progress");
        if (showQueueMessage()) this.error = "";
        await this.save(cx, showQueueMessage());
      } catch (error) {
        if (this.cancelPendingApprovalId === task.id) {
          const message = errorMessage(error);
          if (/status_mismatch|agente está ocupado/i.test(message)) {
            this.setStatus(task, this.queue(agentId).running ? "Waiting" : "Queued");
            placeCancelledTaskAfterApproved(this.queue(agentId), task);
            if (showQueueMessage()) this.error = "A tarefa foi cancelada antes do envio; o agente já estava ocupado.";
          } else {
            task.approved = false;
            this.setStatus(task, "Blocked");
            task.blockReason = "O cancelamento não pôde ser confirmado. Confira o chat do agente antes de retomar. " + message;
            if (showQueueMessage()) this.error = "Não foi possível confirmar o cancelamento; a tarefa foi bloqueada por segurança. Confira o chat do agente.";
          }
          await this.save(cx, showQueueMessage());
        } else {
          this.setStatus(task, this.queue(agentId).running ? "Waiting" : "Queued");
          placeCancelledTaskAfterApproved(this.queue(agentId), task);
          if (showQueueMessage()) this.error = "Falha ao enviar a tarefa: " + errorMessage(error);
          await this.save(cx, showQueueMessage());
        }
        cx.notify();
      } finally {
        this.sendingTaskId = null;
        this.sendingPurpose = null;
        this.cancelPendingApprovalId = null;
        cx.notify();
      }
    });
  }
  /** @param {import("../queue/task-types.js").Task} task @param {any} cx */
  toggleApproval(task, cx) {
    if (this.sendingTaskId === task.id) {
      if (this.cancelPendingApprovalId === task.id) return;
      this.cancelPendingApprovalId = task.id;
      this.error = "Cancelando a aprovação…";
      cx.notify();
      const terminal = this.selectedTerminal();
      if (terminal) {
        cx.spawn(async (/** @type {any} */ cx) => {
          try {
            await hc(["interrupt", "--timeout", "1", terminal.address]);
            this.error = "Cancelamento enviado ao agente. A tarefa voltará para aguardando.";
          } catch (error) {
            this.error = `Não foi possível cancelar imediatamente: ${errorMessage(error)}`;
          }
          cx.notify();
        });
      }
      return;
    }
    this.approve(task, cx);
  }

  /** @param {import("../queue/task-types.js").Task} task @param {any} cx */
  resumeBlockedTask(task, cx) {
    if (task.status !== "Blocked") return;
    const queue = this.queue();
    task.blockReason = "";
    task.approved = false;
    this.setStatus(task, queue.running ? "Waiting" : "Queued");
    placeCancelledTaskAfterApproved(queue, task);
    this.save(cx);
  }

  /** @param {import("../queue/task-types.js").Task} task @param {any} cx */
  continueTask(task, cx) {
    const terminal = this.selectedTerminal();
    if (task.status !== "Awaiting Approval" || this.sendingTaskId) return;
    if (!terminal) {
      this.error = "Não encontrei o terminal do agente selecionado. Selecione o agente novamente e tente outra vez.";
      cx.notify();
      return;
    }
    this.sendingTaskId = task.id;
    this.sendingPurpose = "decision";
    this.cancelPendingApprovalId = null;
    task.waitingForCommandApproval = false;
    this.setStatus(task, "In Progress");
    this.error = "Enviando a decisão ao agente…";
    cx.notify();
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const execution = await submitAgentPrompt(terminal, [
          `Decisão do usuário para a tarefa “${task.title}”: pode prosseguir.`,
          "Continue no contexto e siga as instruções da tarefa anterior.",
          "Ao terminar, responda normalmente com uma frase curta começando por 'Entrega:'. Não inclua JSON ou marcadores de protocolo.",
          "Se não puder continuar, termine com 'Impedimento:' ou 'Preciso de decisão:' e explique o motivo.",
        ].join("\n"), () => this.cancelPendingApprovalId === task.id);
        if (this.cancelPendingApprovalId === task.id) {
          const interruption = await hc(["interrupt", "--timeout", "1", terminal.address]);
          if (interruption.code !== 0) {
            throw new Error(interruption.stderr || interruption.stdout || "O Herdr não confirmou a interrupção.");
          }
          task.approved = false;
          this.setStatus(task, "Awaiting Approval");
          placeCancelledTaskAfterApproved(this.queue(), task);
          this.error = "Continuação cancelada. A tarefa voltou à fila na mesma posição.";
          await this.save(cx);
          return;
        }
        task.execution = execution;
        task.approvalReason = "";
        this.setStatus(task, "In Progress");
        this.error = "";
        await this.save(cx);
      } catch (error) {
        if (this.cancelPendingApprovalId === task.id) {
          task.approved = false;
          this.setStatus(task, "Blocked");
          task.blockReason = `O cancelamento da continuação não pôde ser confirmado. Confira o chat. ${errorMessage(error)}`;
          this.error = "Não foi possível confirmar o cancelamento. A tarefa foi bloqueada para conferência.";
          await this.save(cx);
        } else {
          task.approved = false;
          this.setStatus(task, "Awaiting Approval");
          this.error = `Falha ao enviar a decisão: ${errorMessage(error)}`;
          await this.save(cx);
        }
        cx.notify();
      } finally {
        this.sendingTaskId = null;
        this.sendingPurpose = null;
        this.cancelPendingApprovalId = null;
        cx.notify();
      }
    });
  }

  /** @param {import("../queue/task-types.js").Task} task @param {any} cx */
  cancelActiveTask(task, cx) {
    if (this.sendingTaskId === task.id) {
      this.toggleApproval(task, cx);
      return;
    }
    const terminal = this.selectedTerminal();
    if (task.status !== "In Progress" || this.cancelingTaskId) return;
    if (!terminal) {
      this.error = "Não encontrei o terminal do agente selecionado. Selecione o agente novamente e tente outra vez.";
      cx.notify();
      return;
    }
    this.cancelingTaskId = task.id;
    this.error = "Interrompendo a tarefa…";
    cx.notify();
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        await hc(["interrupt", terminal.address]);
        const queue = this.queue();
        task.waitingForCommandApproval = false;
        this.setStatus(task, queue.running ? "Waiting" : "Queued");
        placeCancelledTaskAfterApproved(queue, task);
        this.error = "Tarefa interrompida e devolvida à fila. Revise o progresso antes de aprová-la novamente.";
        await this.save(cx);
      } catch (error) {
      this.error = `Não foi possível interromper a tarefa: ${errorMessage(error)}`;
        cx.notify();
      } finally {
        this.cancelingTaskId = null;
        cx.notify();
      }
    });
  }

  /** @param {import("../queue/task-types.js").Task} task @param {any} cx */
  requestRemoveTask(task, cx) {
    if (task.status !== "Queued" && task.status !== "Waiting") return;
    if (this.confirmRemoveTaskId === task.id) {
      this.confirmRemoveTaskId = null;
      cx.notify();
      return;
    }
    this.confirmRemoveTaskId = task.id;
    this.expanded = task.id;
    cx.notify();
  }

  /** @param {import("../queue/task-types.js").Task} task @param {any} cx */
  async removeQueuedTask(task, cx) {
    const queue = this.queue();
    if (task.status !== "Queued" && task.status !== "Waiting") {
      this.confirmRemoveTaskId = null;
      this.error = "Só é possível remover tarefas que ainda não começaram.";
      cx.notify();
      return;
    }
    const taskIndex = queue.tasks.indexOf(task);
    if (taskIndex < 0) return;
    queue.tasks.splice(taskIndex, 1);
    pauseQueueIfEmpty(queue);
    this.confirmRemoveTaskId = null;
    this.expanded = null;
    await this.save(cx);
  }

  /** @param {import("../queue/task-types.js").Task} task @param {any} cx */
  async removeDeliveredTask(task, cx) {
    if (task.status !== "Done") return;
    const queue = this.queue();
    const taskIndex = queue.tasks.indexOf(task);
    if (taskIndex < 0) return;
    queue.tasks.splice(taskIndex, 1);
    await this.save(cx);
  }

  /** @param {number} index @param {number} target @param {any} cx */
  moveTask(index, target, cx) {
    const queue = this.queue();
    const pending = pendingTasks(queue);
    const task = pending[index];
    if (!task || task.status === "In Progress" || target < 0 || target >= pending.length) return;
    const oldPosition = queue.tasks.indexOf(task);
    queue.tasks.splice(oldPosition, 1);
    const remainingPending = pendingTasks(queue);
    const targetTask = remainingPending[target];
    const targetPosition = targetTask ? queue.tasks.indexOf(targetTask) : queue.tasks.length;
    queue.tasks.splice(targetPosition, 0, task);
    this.save(cx);
  }

  /** @param {number} _index @param {any} cx */
  dropAt(index, cx) {
    this.dragPress = null;
    if (this.dragIndex === null) return;
    const target = this.dragTargetIndex ?? index;
    if (this.dragIndex !== target) this.moveTask(this.dragIndex, target, cx);
    this.dragIndex = null;
    this.dragTargetIndex = null;
  }

  /** @param {number} index @param {{x: number, y: number}} position */
  beginTaskDrag(index, position) {
    this.dragPress = { index, x: position.x, y: position.y };
  }

  /** @param {number} index @param {{x: number, y: number, pressed_button?: string}} position @param {any} cx */
  updateTaskDrag(index, position, cx) {
    const press = this.dragPress;
    if (!press || index !== press.index || position.pressed_button !== "left") return;

    if (this.dragIndex === null) {
      const distance = Math.hypot(position.x - press.x, position.y - press.y);
      if (distance < 5) return;
      this.dragIndex = press.index;
      this.dragTargetIndex = index;
      cx.notify();
    }
  }

  /** @param {any} cx */
  render(cx) {
    if (this.mode === "new-task") return renderNewTask(this, cx);
    if (this.mode === "edit-prompt") return renderEditPrompt(this, cx);
    return renderPanel(this, cx);
  }
}

