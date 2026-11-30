/** @typedef {import("./task-types.js").TaskStatus} TaskStatus */
/** @typedef {import("./task-types.js").TaskExecution} TaskExecution */
/** @typedef {import("./task-types.js").Task} Task */
/** @typedef {import("./task-types.js").AgentQueue} AgentQueue */
/** @typedef {import("./task-types.js").QueueStore} QueueStore */

/** @returns {QueueStore} */
export function emptyStore() {
  return { version: 1, queues: {} };
}

/** @param {string | null} raw @returns {QueueStore} */
export function parseStore(raw) {
  if (!raw) return emptyStore();
  try {
    const value = JSON.parse(raw);
    if (value?.version !== 1 || !value.queues) return emptyStore();
    for (const queue of Object.values(value.queues)) {
      for (const task of queue.tasks ?? []) {
        task.prompt ??= task.description ?? "";
        delete task.description;
        task.options ??= { gitCommit: false, gitPush: false };
        delete task.options.createTodoList;
        delete task.items;
        task.options.gitCommit ??= false;
        task.options.gitPush ??= false;
        task.options.gitCommit = Boolean(task.options.gitCommit || task.options.gitPush);
        if (task.status === "Blocked" && task.blockReason?.includes("estado blocked")) {
          task.waitingForCommandApproval = true;
          task.history ??= [];
          setTaskStatus(task, "In Progress");
        }
      }
    }
    return value;
  } catch {
    return emptyStore();
  }
}

/** @param {string} title @param {string} prompt @param {import("./task-types.js").TaskOptions} options @returns {Task} */
export function createTask(title, prompt, options) {
  return {
    id: "task-" + Date.now(),
    title,
    prompt,
    options: { ...options, gitCommit: options.gitCommit || options.gitPush },
    status: "Queued",
    summary: "",
    history: [{ at: new Date().toISOString(), status: "Queued" }],
  };
}
/** @param {Task} task @param {TaskStatus} status */
export function setTaskStatus(task, status) {
  if (task.status === status) return;
  task.status = status;
  task.history.push({ at: new Date().toISOString(), status });
}

/** @param {QueueStore} store @returns {boolean} */
export function normalizeRunningQueues(store) {
  let changed = false;
  for (const queue of Object.values(store.queues)) {
    for (const task of queue.tasks) {
      if (queue.running && task.status === "Queued") {
        setTaskStatus(task, task.approved ? "Ready" : "Waiting");
        changed = true;
      } else if (!queue.running &&
        (task.status === "Waiting" || task.status === "Ready" ||
          (task.status === "Queued" && task.approved))) {
        if (task.status !== "Queued") setTaskStatus(task, "Queued");
        task.approved = false;
        changed = true;
      }
    }
  }
  return changed;
}

/** @param {Task} task @returns {boolean} */
export function isCurrentTask(task) {
  return task.status === "In Progress" || task.status === "Blocked";
}

/** @param {AgentQueue} queue @returns {Task[]} */
export function pendingTasks(queue) {
  return queue.tasks.filter((task) => task.status !== "Done" && !isCurrentTask(task));
}

/** @param {AgentQueue} queue @returns {Task | null} */
export function currentTask(queue) {
  return queue.tasks.find(isCurrentTask) ?? null;
}

/** @param {AgentQueue} queue @returns {Task[]} */
export function deliveredTasks(queue) {
  return queue.tasks.filter((task) => task.status === "Done").slice().reverse();
}

/** @param {AgentQueue} queue */
export function pauseQueueIfEmpty(queue) {
  const hasUnfinishedTasks = queue.tasks.some((task) => task.status !== "Done");
  if (!hasUnfinishedTasks) {
    queue.running = false;
    queue.started = true;
  }
}

/** @param {AgentQueue} queue @param {Task} task */
export function prioritizeReadyTask(queue, task) {
  task.approved = true;
  setTaskStatus(task, "Ready");
  const previousPosition = queue.tasks.indexOf(task);
  if (previousPosition < 0) return;
  queue.tasks.splice(previousPosition, 1);

  const lastReadyPosition = queue.tasks.reduce((last, entry, index) =>
    entry.status === "Ready" ? index : last, -1);
  const firstPendingPosition = queue.tasks.findIndex((entry) =>
    entry.status === "Waiting" || entry.status === "Queued" || entry.status === "Awaiting Approval");
  const position = lastReadyPosition >= 0
    ? lastReadyPosition + 1
    : firstPendingPosition >= 0 ? firstPendingPosition : queue.tasks.length;
  queue.tasks.splice(position, 0, task);
}

/** @param {AgentQueue} queue @param {Task} task */
export function placeCancelledTaskAfterApproved(queue, task) {
  task.approved = false;
  const previousPosition = queue.tasks.indexOf(task);
  if (previousPosition < 0) return;
  queue.tasks.splice(previousPosition, 1);

  const lastReadyPosition = queue.tasks.reduce((last, entry, index) =>
    entry.status === "Ready" ? index : last, -1);
  const position = lastReadyPosition >= 0 ? lastReadyPosition + 1 : queue.tasks.length;
  queue.tasks.splice(position, 0, task);
}

/** @param {Task} task @returns {string} */
export function taskPrompt(task) {
  const lines = [
    "Execute esta tarefa aprovada no projeto atual e faça as alterações necessárias.",
    "Título: " + task.title,
    "Prompt: " + task.prompt,
  ];

  if (task.options?.gitCommit) {
    lines.push(
      "Faça commits Git com mensagens claras para conjuntos lógicos de mudanças durante a implementação.",
      "Se um commit necessário falhar, informe o impedimento em vez de declarar a entrega completa."
    );
  }

  if (task.options?.gitPush) {
    lines.push(
      "Envie os commits desta tarefa para o repositório remoto origin ao concluir.",
      "Se o push falhar, informe o impedimento em vez de declarar a entrega completa."
    );
  }

  lines.push(
    "Ao terminar, responda com uma frase curta começando por 'Entrega:' e resumindo o resultado.",
    "Se não puder continuar, termine com 'Impedimento:' e explique o motivo.",
    "Se precisar de uma decisão, use 'Preciso de decisão:' e faça a pergunta."
  );

  return lines.join("\n");
}

/** @param {string} output @returns {{ type: "awaiting_approval" | "blocked" | "done", reason?: string, summary?: string } | null} */
export function taskOutcome(output) {
  const recentLines = String(output ?? "").split(/\r?\n/).slice(-40).join("\n");
  const matches = [...recentLines.matchAll(/^\s*(Entrega|Impedimento|Preciso de decisão):\s*(.+)$/gim)];
  const last = matches[matches.length - 1];
  if (!last) return null;
  if (last[1].toLowerCase() === "preciso de decisão") return { type: "awaiting_approval", reason: last[2].trim() };
  if (last[1].toLowerCase() === "impedimento") return { type: "blocked", reason: last[2].trim() };
  return { type: "done", summary: last[2].trim() };
}
