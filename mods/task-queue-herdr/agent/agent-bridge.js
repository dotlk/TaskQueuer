import { hc, terminals } from "herdr";
import { pauseQueueIfEmpty, setTaskStatus, taskOutcome } from "../queue/task-model.js";

/** @typedef {import("../queue/task-types.js").Task} Task */
/** @typedef {import("../queue/task-types.js").TaskExecution} TaskExecution */
/** @typedef {import("../queue/task-types.js").AgentQueue} AgentQueue */

/** @param {unknown} error */
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Send and submit a prompt. If the agent did not start and is still idle,
 * submit the visible draft once more to cover terminals that missed Enter.
 * @param {{ address: string }} terminal
 * @param {string} prompt
 * @param {() => boolean} [isCancelled]
 * @returns {Promise<TaskExecution>}
 */
export async function submitAgentPrompt(terminal, prompt, isCancelled = () => false) {
  const result = await hc(["send", "--json", "--if", "idle", terminal.address, prompt]);
  if (result.code !== 0) {
    const detail = result.stderr || result.stdout || "O Herdr não enviou o prompt.";
    if (/status_mismatch|working/i.test(detail)) {
      throw new Error("O agente está ocupado. A tarefa continua aguardando na fila.");
    }
    throw new Error(detail);
  }

  const delivery = JSON.parse(result.stdout);
  if (delivery.started === false) {
    // The send may have been canceled while Herdr was waiting for a draft to settle.
    // Do not press Enter afterward; the caller interrupts and clears the input after this returns.
    if (isCancelled()) {
      return {
        baselineTurn: typeof delivery.turn === "number" ? delivery.turn : null,
        sawWorking: delivery.started === true,
        submittedAt: Date.now(),
      };
    }
    const latest = await hc(["get", terminal.address, "--json"]);
    if (latest.code !== 0) throw new Error(latest.stderr || latest.stdout);
    const latestState = JSON.parse(latest.stdout);
    if (latestState.status?.state === "idle" && !isCancelled()) {
      const enter = await hc(["keys", terminal.address, "enter"]);
      if (enter.code !== 0) {
        throw new Error(enter.stderr || enter.stdout || "Não foi possível submeter o prompt.");
      }
    }
  }

  return {
    baselineTurn: typeof delivery.turn === "number" ? delivery.turn : null,
    sawWorking: delivery.started === true,
    submittedAt: Date.now(),
  };
}

/** @param {any} view @param {any} cx */
export async function pollAgent(view, cx) {
  if (view.busy || view.sendingTaskId || view.cancelingTaskId || view.polling) return;
  /** @type {AgentQueue[]} */
  const queues = Object.values(view.store.queues);
  const readyQueue = queues.find((queue) => queue.running &&
    !queue.tasks.some((task) => task.status === "In Progress" || task.status === "Blocked" || task.status === "Awaiting Approval") &&
    queue.tasks.some((task) => task.status === "Ready" && task.approved));
  const readyTask = readyQueue?.tasks.find((task) => task.status === "Ready" && task.approved);
  if (readyQueue && readyTask) {
    view.approve(readyTask, cx, true, readyQueue.agentId);
    return;
  }

  const connectedTerminals = terminals();
  const activeQueues = queues.map((queue) => ({
    queue,
    active: queue.tasks.find((task) => task.status === "In Progress"),
    terminal: connectedTerminals.find((terminal) => terminal.address === queue.agentId),
  })).filter((entry) => entry.active && entry.terminal);
  if (activeQueues.length === 0) return;
  const lastIndex = activeQueues.findIndex((entry) => entry.queue.agentId === view.lastPolledAgentId);
  const target = activeQueues[(lastIndex + 1) % activeQueues.length];
  if (!target?.active || !target.terminal || !target.queue.agentId) return;
  /** @type {AgentQueue} */
  const queue = target.queue;
  const agentId = queue.agentId;
  const active = target.active;
  const terminal = target.terminal;
  const isVisibleQueue = () => agentId === view.agentId;
  view.lastPolledAgentId = agentId;
  view.polling = true;

  try {
    const terminalResult = await hc(["get", terminal.address, "--json"]);
    if (terminalResult.code !== 0) throw new Error(terminalResult.stderr || terminalResult.stdout);
    const terminalState = JSON.parse(terminalResult.stdout);
    const agentStatus = terminalState.status?.state;
    const turnAdvanced = active.execution?.baselineTurn !== null &&
      active.execution?.baselineTurn !== undefined &&
      typeof terminalState.turn === "number" && terminalState.turn > active.execution.baselineTurn;
    // Herdr keeps finished, unfocused agents in `done` until someone looks at
    // their chat. Treat that as completion here so queue advancement does not
    // depend on focusing the terminal and changing its status to `idle`.
    const executionFinished = agentStatus === "done" ||
      Boolean(active.execution?.sawWorking || turnAdvanced);
    const timedOutBeforeStart = Boolean(active.execution &&
      Date.now() - active.execution.submittedAt > 30000 && !executionFinished);
    if (isVisibleQueue() && (agentStatus === "done" || agentStatus === "idle") &&
        executionFinished && active.status === "In Progress") {
      view.processingMessage = "Confirmando a resposta final do agente…";
      cx.notify();
    }
    const lastProgressReadAt = view.lastProgressReadAtByAgent[agentId] ?? 0;
    const readProgress = agentStatus === "working" && Date.now() - lastProgressReadAt >= 1000;
    const shouldReadOutput = agentStatus === "blocked" || agentStatus === "error" || readProgress ||
      (agentStatus === "done" && executionFinished) ||
      (agentStatus === "idle" && (executionFinished || !active.execution || timedOutBeforeStart));
    const output = shouldReadOutput
      ? await hc(["read", terminal.address, "--lines", "120"])
      : { stdout: "" };
    if (readProgress) view.lastProgressReadAtByAgent[agentId] = Date.now();

    let changed = false;
    /** @type {import("../queue/task-types.js").Task | null} */
    let taskToAutoStart = null;
    for (const line of output.stdout.split(/\r?\n/)) {
      const marker = line.indexOf("HERDR_TASK_EVENT ");
      if (marker < 0) continue;
      try {
        const event = JSON.parse(line.slice(marker + "HERDR_TASK_EVENT ".length));
        if (event.taskId !== active.id || !event.eventId) continue;
        if (event.type !== "blocked" && event.type !== "awaiting_approval" && event.type !== "done") continue;
        active.handledEventIds ??= [];
        if (active.handledEventIds.includes(event.eventId)) continue;
        active.handledEventIds.push(event.eventId);
        if (event.type === "blocked") {
          active.blockReason = String(event.reason ?? "Impedimento informado pelo agente.");
          setTaskStatus(active, "Blocked");
        } else if (event.type === "awaiting_approval") {
          active.approvalReason = String(event.reason ?? "O agente precisa de uma decisao.");
          setTaskStatus(active, "Awaiting Approval");
        } else if (event.type === "done") {
          active.summary = String(event.summary ?? "");
          setTaskStatus(active, "Done");
          taskToAutoStart = advanceQueue(queue);
        }
        changed = true;
      } catch {
        // Ignore legacy or malformed structured events.
      }
    }

    if (active.status === "In Progress" && agentStatus === "working") {
      if (active.waitingForCommandApproval) {
        active.waitingForCommandApproval = false;
        active.blockReason = "";
        changed = true;
      }
      active.execution ??= {
        baselineTurn: typeof terminalState.turn === "number" ? terminalState.turn - 1 : null,
        sawWorking: false,
        submittedAt: Date.now(),
      };
      if (!active.execution.sawWorking) {
        active.execution.sawWorking = true;
        changed = true;
      }
    } else if (active.status === "In Progress" && agentStatus === "blocked") {
      if (!active.waitingForCommandApproval) {
        active.waitingForCommandApproval = true;
        active.blockReason = "Aguardando confirma\u00e7\u00e3o de comando no chat do agente. A tarefa continuar\u00e1 automaticamente quando o agente retomar.";
        changed = true;
      }
    } else if (active.status === "In Progress" && agentStatus === "error") {
      active.waitingForCommandApproval = false;
      active.blockReason = "O terminal do agente informou erro. Confira o chat antes de retomar.";
      setTaskStatus(active, "Blocked");
      changed = true;
    } else if (active.status === "In Progress" && (agentStatus === "idle" || agentStatus === "done")) {
      const outcome = taskOutcome(output.stdout);
      active.waitingForCommandApproval = false;
      if (outcome?.type === "awaiting_approval") {
        active.approvalReason = outcome.reason;
        setTaskStatus(active, "Awaiting Approval");
        changed = true;
      } else if (outcome?.type === "blocked") {
        active.blockReason = outcome.reason;
        setTaskStatus(active, "Blocked");
        changed = true;
      } else if (executionFinished) {
        active.summary = outcome?.summary || "Tarefa conclu\u00edda pelo agente. Consulte a resposta no chat.";
        setTaskStatus(active, "Done");
        taskToAutoStart = advanceQueue(queue);
        changed = true;
      } else if (!active.execution || timedOutBeforeStart) {
        active.blockReason = "O chat ficou ocioso sem confirmar o in\u00edcio ou a conclus\u00e3o desta tarefa. Confira o chat antes de retom\u00e1-la.";
        setTaskStatus(active, "Blocked");
        changed = true;
      }
    }
    if (changed) {
      if (isVisibleQueue()) {
        view.processingMessage = active.status === "Done"
          ? "Salvando conclusão e atualizando a fila…"
          : "Salvando progresso da tarefa…";
        cx.notify();
      }
      await view.save(cx, isVisibleQueue());
    }
    if (taskToAutoStart) {
      if (isVisibleQueue()) {
        view.processingMessage = "Preparando a próxima tarefa…";
        cx.notify();
      }
      view.approve(taskToAutoStart, cx, true, agentId);
    }
  } catch (error) {
    if (isVisibleQueue()) {
      view.error = `Não foi possível ler atualizações do agente: ${errorMessage(error)}`;
      cx.notify();
    }
  } finally {
    view.polling = false;
    if (isVisibleQueue() && view.processingMessage) {
      view.processingMessage = "";
      cx.notify();
    }
  }
}

/** @param {import("../queue/task-types.js").AgentQueue} queue @returns {import("../queue/task-types.js").Task | null} */
function advanceQueue(queue) {
  if (!queue.running || queue.tasks.some((task) => task.status === "Awaiting Approval")) return null;
  const nextReady = queue.tasks.find((task) => task.status === "Ready");
  if (nextReady) return nextReady;
  const next = queue.tasks.find((task) => task.status === "Waiting" || task.status === "Queued");
  if (next?.status === "Queued") setTaskStatus(next, "Waiting");
  if (next) return null;
  pauseQueueIfEmpty(queue);
  return null;
}
