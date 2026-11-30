import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex, Input, Textarea } from "gpui-base";
import { agents, closeOverlay, focused, theme, terminals } from "herdr";
import { currentTask, deliveredTasks, pendingTasks } from "../queue/task-model.js";

/** @param {any} view @param {Record<string, any>} t */
function activeAgentAccent(view, t) {
  const agent = agents().find((candidate) => candidate.address === view.agentId);
  const terminal = terminals().find((candidate) => candidate.address === view.agentId);
  return agent?.program?.color || terminal?.program?.color || t.accent;
}

/** @param {any} view @param {Record<string, any>} t */
function activeTerminalBorder(view, t) {
  const activeAgent = agents().find((candidate) => candidate.address === view.agentId);
  const terminalIsFocused = Boolean(view.agentId &&
    (activeAgent?.focused || focused()?.agent === view.agentId));
  return terminalIsFocused ? t.accent : t.border;
}

/** @param {string | null | undefined} value @param {`#${string}`} color @param {number} [size] */
function wrappedText(value, color, size = 12) {
  return div().min_w(0).text_size(size).text_color(color).whitespace_normal().child(value ?? "");
}

/** @param {string} label @param {(cx: any) => void} action @param {any} cx @param {boolean} [primary] @param {boolean} [disabled] */
export function button(label, action, cx, primary = false, disabled = false) {
  const t = /** @type {Record<string, any>} */ (theme());
  return div().px(10).py(7).rounded(6)
    .bg(primary ? t.solid : t.raised)
    .text_color(primary ? t.solid_foreground : t.foreground)
    .when(disabled, (el) => el.opacity(0.45))
    .hover((el) => el.bg(primary ? t.accent : t.hover))
    .on_click((_event, ctx) => { if (!disabled) action(ctx); })
    .child(label);
}

/** @param {string} icon @param {string} label @param {(cx: any) => void} action @param {any} cx @param {boolean} [primary] @param {boolean} [disabled] */
function iconButton(icon, label, action, cx, primary = false, disabled = false) {
  const t = /** @type {Record<string, any>} */ (theme());
  return div().flex().w(30).h(30).rounded(6).items_center().justify_center()
    .text_color(primary ? t.accent : t.muted)
    .when(disabled, (el) => el.opacity(0.4))
    .hover((el) => el.text_color(t.accent))
    .tooltip(label)
    .on_click((_event, ctx) => { if (!disabled) action(ctx); })
    .child(svg(`mods/task-queue-herdr/icons/${icon}.svg`).size(16));
}

/** @param {any} view @param {"gitCommit" | "gitPush"} option @param {string} label @param {string} help @param {boolean} checked @param {boolean} disabled @param {any} cx */
function taskOption(view, option, label, help, checked, disabled, cx) {
  const t = /** @type {Record<string, any>} */ (theme());
  return h_flex().gap(8).items_start()
    .child(iconButton(
      checked ? "checkbox-checked" : "checkbox",
      `${checked ? "Desativar" : "Ativar"}: ${label}`,
      (ctx) => { view.toggleTaskOption(option); ctx.notify(); }, cx, false, disabled,
    ))
    .child(v_flex().flex_1().min_w(0).gap(2)
      .child(wrappedText(label, disabled ? t.muted : t.foreground))
      .child(wrappedText(help, t.muted, 10)));
}

/** @param {any} view @param {import("../queue/task-types.js").Task} task @param {"gitCommit" | "gitPush"} option @param {string} icon @param {string} label @param {any} t @param {boolean} editable */
function taskOptionIndicator(view, task, option, icon, label, t, editable) {
  const checked = Boolean(task.options?.[option]);
  const git = view.gitCapabilities;
  const available = option === "gitCommit" ? git.repo : git.origin;
  const disabled = !editable || task.status === "Ready" || git.checking || !available;
  const stateLabel = checked ? "ativa" : "inativa";
  const help = git.checking ? "Verificando Git" : !available ? git.message : "";
  return div().flex().w(22).h(22).items_center().justify_center()
    .text_color(checked ? t.accent : t.dim)
    .when(disabled, (el) => el.opacity(checked ? 0.8 : 0.4))
    .when(!disabled, (el) => el.cursor_pointer().hover((item) => item.text_color(t.accent))
      .on_click((_event, ctx) => view.toggleTaskOptionForTask(task, option, ctx)))
    .tooltip(`${label}: ${stateLabel}${disabled && help ? ` (${help})` : ""}`)
    .child(svg(`mods/task-queue-herdr/icons/${icon}.svg`).size(14));
}

/** @param {any} view @param {import("../queue/task-types.js").Task} task @param {any} t @param {boolean} editable */
function taskOptionIndicators(view, task, t, editable) {
  return h_flex().items_center().justify_end().gap(3)
    .child(taskOptionIndicator(view, task, "gitCommit", "git-commit", "Fazer commits", t, editable))
    .child(taskOptionIndicator(view, task, "gitPush", "git-push", "Enviar push para origin", t, editable));
}

/** @param {any} view @param {any} cx */
export function renderNewTask(view, cx) {
  const t = /** @type {Record<string, any>} */ (theme());
  const agentAccent = activeAgentAccent(view, t);
  const git = view.gitCapabilities;
  const options = v_flex().gap(8)
    .child(div().text_size(11).font_semibold().text_color(t.dim).child("OPÇÕES"))
    .child(taskOption(view, "gitCommit", "Fazer commits", git.message, view.taskOptions.gitCommit, git.checking || !git.repo, cx))
    .child(taskOption(view, "gitPush", "Enviar push para origin", git.message, view.taskOptions.gitPush, git.checking || !git.origin, cx));
  const actions = h_flex().justify_end().gap(8)
    .child(button("Cancelar", () => closeOverlay(view.overlayId), cx))
    .child(button("Adicionar tarefa", (ctx) => view.submitNewTask(ctx), cx, true));

  return v_flex().id("new-task-dialog").size_full()
    .bg(t.surface).p(18).gap(12)
    .child(v_flex().gap(9).p(12).rounded(9).bg(t.background).border(1).border_color(agentAccent)
      .child(h_flex().items_center().gap(9)
        .child(div().w(3).h(30).rounded(2).bg(agentAccent))
        .child(v_flex().gap(3)
          .child(div().text_size(19).font_semibold().text_color(t.foreground).child("Nova tarefa"))
          .child(wrappedText("Defina o resultado esperado e o contexto para o agente.", t.muted))))
      .child(div().text_size(10).font_family("Cascadia Code").text_color(agentAccent).opacity(0.5).child("┌──●──┐  /  HERDR TASK FLOW")))
    .child(v_flex().gap(6)
      .child(div().text_size(11).font_semibold().text_color(t.dim).child("TÍTULO"))
      .child(Input.new(view.title).h(36).px(10).bg(t.input).text_color(t.foreground).rounded(6).border(1).border_color(t.border)))
    .child(v_flex().gap(6).flex_1()
      .child(div().text_size(11).font_semibold().text_color(t.dim).child("PROMPT"))
      .child(Textarea.new(view.prompt).flex_1().p(10).bg(t.input).text_color(t.foreground).rounded(6).border(1).border_color(t.border))
      .child(wrappedText("Descreva o resultado esperado, o contexto relevante e os limites do trabalho.", t.dim, 11)))
    .child(options)
    .when(Boolean(git.message), (el) => el.child(wrappedText(git.message, t.muted, 11)))
    .child(actions)
    .when(Boolean(view.error), (el) => el.child(wrappedText(view.error, t.blocked)));
}

/** @param {any} view @param {any} cx */
export function renderEditPrompt(view, cx) {
  const t = /** @type {Record<string, any>} */ (theme());
  const actions = h_flex().justify_end().gap(8)
    .child(button("Cancelar", () => closeOverlay(view.overlayId), cx))
    .child(button("Salvar prompt", (ctx) => view.submitPromptEdit(ctx), cx, true));

  return v_flex().id("edit-task-prompt-dialog").size_full()
    .bg(t.surface).p(18).gap(12)
    .child(v_flex().gap(4).p(12).rounded(9).bg(t.background).border(1).border_color(activeAgentAccent(view, t))
      .child(div().text_size(18).font_semibold().text_color(t.foreground).child("Editar prompt"))
      .child(wrappedText(view.dialogTaskTitle, t.muted)))
    .child(v_flex().flex_1().min_w(0).gap(6)
      .child(div().text_size(11).font_semibold().text_color(t.dim).child("PROMPT DA TAREFA"))
      .child(Textarea.new(view.prompt).flex_1().min_w(0).p(10).bg(t.input)
        .text_color(t.foreground).rounded(6).border(1).border_color(t.border)))
    .child(actions)
    .when(Boolean(view.error), (el) => el.child(wrappedText(view.error, t.blocked)));
}

/** @param {import("../queue/task-types.js").Task} task */
function statusColor(task) {
  if (task.status === "Ready") return "#22c55e";
  if (task.status === "Waiting" || task.waitingForCommandApproval) return "#f59e0b";
  if (task.status === "Blocked") return "#ef4444";
  if (task.status === "Awaiting Approval") return "#a78bfa";
  return null;
}

/** @param {any} view @param {import("../queue/task-types.js").Task} task @param {any} cx @param {any} t @param {boolean} [editable] */
function taskPromptBlock(view, task, cx, t, editable = false) {
  return v_flex().id(`task-prompt-${task.id}`).w_full().min_w(0)
    .max_h(170).overflow_y_scrollbar().gap(6).p(7).rounded(6)
    .bg(t.surface).border(1).border_color(editable ? t.accent : t.border)
    .when(editable, (el) => el.cursor_pointer()
      .tooltip("Clique para editar o prompt")
      .on_click((_event, ctx) => view.openEditPrompt(task, ctx)))
    .child(wrappedText(task.prompt, t.foreground))
    .when(editable, (el) => el.child(wrappedText("Clique para editar", t.muted, 10)));
}

/** @param {any} view @param {import("../queue/task-types.js").Task} task @param {number} index @param {any} cx @param {any} t */
function taskRow(view, task, index, cx, t) {
  const isDragging = view.dragIndex === index;
  const isDropTarget = view.dragIndex !== null && view.dragTargetIndex === index && !isDragging;
  const isReady = task.status === "Ready";
  const isWaiting = task.status === "Waiting" || task.status === "Queued";
  const canRemove = isWaiting && view.confirmRemoveTaskId === task.id;
  const canEditPrompt = view.canEditPrompt(task);
  const status = task.status === "Blocked" ? "Bloqueada"
    : task.status === "Awaiting Approval" ? "Decisão necessária"
    : task.status === "Ready" ? "Aprovada"
    : task.status === "Waiting" ? "Aguardando autorização"
    : "";
  const statusTint = statusColor(task) ?? t.muted;
  const action = isReady || isWaiting
    ? iconButton(isReady ? "check" : "play", isReady ? "Remover aprovação" : "Autorizar execução",
      (ctx) => view.toggleApproval(task, ctx), cx, isWaiting)
    : task.status === "Awaiting Approval"
      ? iconButton("arrow-right", "Continuar tarefa", (ctx) => view.continueTask(task, ctx), cx, true)
      : null;
  const taskHeader = h_flex().items_center().gap(7)
    .child(svg("mods/task-queue-herdr/icons/grip.svg").size(14)
      .text_color(isDragging || isDropTarget ? t.accent : t.dim))
    .child(v_flex().flex_1().min_w(0).gap(3)
      .on_click((_event, ctx) => { view.expanded = view.expanded === task.id ? null : task.id; ctx.notify(); })
      .child(wrappedText(task.title, isReady ? "#22c55e" : t.foreground))
      .when(Boolean(status), (el) => el.child(wrappedText(status, statusTint, 10))))
    .when(Boolean(action), (row) => row.child(action))
    .when(isWaiting, (row) => row.child(iconButton("close", "Remover tarefa", (ctx) => view.requestRemoveTask(task, ctx), cx)));
  const details = v_flex().min_w(0).pt(7).gap(7)
    .child(div().text_size(11).font_semibold().text_color(t.dim).child("PROMPT"))
    .child(taskPromptBlock(view, task, cx, t, canEditPrompt))
    .when(Boolean(task.approvalReason), (el) => el.child(wrappedText(task.approvalReason, t.accent)))
    .when(canRemove, (el) => el.child(h_flex().gap(6)
      .child(iconButton("trash", "Confirmar remoção", (ctx) => view.removeQueuedTask(task, ctx), cx, true))
      .child(iconButton("close", "Manter tarefa", (ctx) => view.requestRemoveTask(task, ctx), cx))));
  return v_flex().id(`task-${task.id}`).p(8).gap(4).rounded(7)
    .bg(t.background).border(1).border_color(t.border)
    .when(isDragging, (el) => el.cursor_grabbing().opacity(0.5).border_color(t.accent))
    .when(isDropTarget, (el) => el.bg(t.surface).border_color(t.accent))
    .when(!isDragging, (el) => el.cursor_grab())
    .on_mouse_down("left", (_event, ctx) => {
      view.dragIndex = index;
      view.dragTargetIndex = index;
      ctx.notify();
    })
    .on_hover((hovered, ctx) => {
      if (hovered && view.dragIndex !== null && view.dragTargetIndex !== index) {
        view.dragTargetIndex = index;
        ctx.notify();
      }
    })
    .on_window_mouse_up("left", (_event, ctx) => view.dropAt(index, ctx))
    .child(taskHeader)
    .when(view.expanded === task.id, (el) => el.child(details))
    .child(taskOptionIndicators(view, task, t, true));
}

/** @param {any} view @param {import("../queue/task-types.js").Task} task @param {any} cx @param {any} t */
function deliveredRow(view, task, cx, t) {
  const details = v_flex().min_w(0).pt(7).gap(7)
    .child(div().text_size(11).font_semibold().text_color(t.dim).child("PROMPT"))
    .child(taskPromptBlock(view, task, cx, t));
  const summary = v_flex().flex_1().min_w(0).gap(4)
    .on_click((_event, ctx) => { view.expanded = view.expanded === task.id ? null : task.id; ctx.notify(); })
    .child(wrappedText(task.title, t.foreground))
    .child(wrappedText(task.summary || "Sem resumo de entrega.", t.muted));

  return v_flex().id(`delivered-${task.id}`).min_w(0).gap(4).p(8).rounded(7).bg(t.background)
    .child(h_flex().items_start().gap(7).min_w(0)
      .child(summary)
      .child(iconButton("close", "Remover tarefa entregue", (ctx) => view.removeDeliveredTask(task, ctx), cx)))
    .when(view.expanded === task.id, (el) => el.child(details))
    .child(taskOptionIndicators(view, task, t, false));
}

/** @param {any} view @param {any} cx */
export function renderPanel(view, cx) {
  const t = /** @type {Record<string, any>} */ (theme());
  /** @type {import("../queue/task-types.js").AgentQueue} */
  const queue = view.queue();
  const current = currentTask(queue);
  const sending = queue.tasks.find((task) => task.id === view.sendingTaskId) ?? null;
  const now = current ?? sending;
  const pending = pendingTasks(queue);
  const delivered = deliveredTasks(queue);
  const selectedTerminal = view.selectedTerminal();
  const agentList = agents();
  const terminalList = terminals();
  const candidates = agentList.map((agent) => {
    const terminal = terminalList.find((item) => item.address === agent.address);
    return {
      address: agent.address,
      name: terminal?.name || agent.program?.name || agent.address,
      program: agent.program,
    };
  });
  const selectedAgent = agentList.find((agent) => agent.address === view.agentId);
  const agentAccent = selectedAgent?.program?.color || activeAgentAccent(view, t);
  const terminalBorder = activeTerminalBorder(view, t);
  const spinner = ["◴", "◷", "◶", "◵"][view.loadingFrame % 4];
  const loadingMessage = view.cancelPendingApprovalId ? "Cancelando aprovação…"
    : view.cancelingTaskId ? "Interrompendo a tarefa…"
    : view.sendingTaskId ? (view.sendingPurpose === "decision" ? "Enviando decisão…" : "Enviando tarefa…")
    : view.processingMessage ? view.processingMessage
    : current?.waitingForCommandApproval ? "Confirme o comando no chat do agente; a tarefa continuará automaticamente."
    : current?.status === "In Progress" ? "Agente executando a tarefa…" : "";
  const nowStatus = now?.waitingForCommandApproval ? "Aguardando comando" : now?.status ?? "";
  const nowColor = now?.waitingForCommandApproval ? "#f59e0b" : now ? statusColor(now) ?? t.muted : t.muted;

  const agentButtons = h_flex().gap(4).flex_wrap().children(candidates.map((agent) => {
    const address = agent.address;
    const name = agent.name || agent.program?.name || address;
    const active = address === view.agentId;
    const agentColor = agent.program?.color || t.accent;
    const iconPath = agent.program?.icon ?? null;
    const iconIsTinted = agent.program?.tint ?? false;
    const icon = iconPath
      ? iconIsTinted
        ? svg(iconPath).size(16).text_color(active ? agentColor : t.muted)
        : image(iconPath).size(16).opacity(active ? 1 : 0.35)
      : div().text_size(12).font_semibold().text_color(active ? agentColor : t.muted)
        .child((name || "?").slice(0, 1).toUpperCase());
    return div().id(`agent-${address}`).flex().w(30).h(30).rounded(6).items_center().justify_center()
      .cursor_pointer()
      .tooltip(name)
      .on_click((_event, ctx) => { view.agentId = address; ctx.notify(); })
      .child(icon);
  }));

  const nowControls = h_flex().items_center().justify_between().gap(8).min_w(0)
    .child(v_flex().flex_1().min_w(0).gap(3)
      .child(wrappedText(now?.title ?? "Nenhuma tarefa em execução", t.foreground))
      .when(Boolean(now), (el) => el.child(wrappedText(
        nowStatus + " | " + (selectedTerminal?.name ?? queue.agentId ?? "agente"), nowColor,
      ))))
    .when(current?.status === "In Progress", (row) => row.child(iconButton(
      "close",
      view.cancelingTaskId === current.id ? "Cancelando tarefa" : "Cancelar tarefa",
      (ctx) => view.cancelActiveTask(current, ctx), cx, false, Boolean(view.cancelingTaskId),
    )))
    .when(current?.status === "Blocked", (row) => row.child(iconButton(
      "play", "Retomar tarefa", (ctx) => view.resumeBlockedTask(current, ctx), cx, true,
    )));

  const nowSection = v_flex().p(9).gap(6).rounded(8).bg(t.background).border(1)
    .border_color(current ? agentAccent : t.border)
    .child(h_flex().items_center().gap(7)
      .child(div().w(6).h(6).rounded(3).bg(current ? agentAccent : t.dim))
      .child(div().text_size(10).font_semibold().text_color(t.dim).child("AGORA"))
      .child(div().text_size(9).text_color(t.muted).child("/ EXECUÇÃO ATUAL")))
    .child(nowControls)
    .when(Boolean(loadingMessage), (el) => el.child(h_flex().gap(7).items_center().min_w(0)
      .child(div().text_size(17).text_color(agentAccent).child(spinner))
      .child(wrappedText(loadingMessage, agentAccent))));

  const queueControls = h_flex().gap(7).flex_wrap()
    .child(iconButton("plus", "Nova tarefa", (ctx) => view.openNewTask(ctx), cx, true))
    .child(iconButton(queue.running ? "pause" : "play", queue.running ? "Parar fila" : "Retomar fila",
      (ctx) => queue.running ? view.stopQueue(ctx) : view.startQueue(ctx), cx));
  const queueHeader = h_flex().items_center().justify_between().flex_wrap().gap(6).pb(2)
    .child(div().text_size(10).font_semibold().text_color(t.dim).child(`FILA  /  ${pending.length}`))
    .child(queueControls);
  const queueList = v_flex().id("queue-list").min_w(0).gap(6)
    .when(pending.length === 0, (el) => el.child(div().p(12).child(wrappedText("Sua fila está vazia. Crie uma tarefa para começar.", t.dim))))
    .children(pending.map((task, index) => taskRow(view, task, index, cx, t)));
  const deliveredSection = v_flex().min_w(0).gap(6).pt(3)
    .child(div().text_size(10).font_semibold().text_color(t.dim).child(`ENTREGUES  /  ${delivered.length}`))
    .when(delivered.length === 0, (el) => el.child(wrappedText("As tarefas concluídas aparecerão aqui.", t.dim)))
    .children(delivered.map((task) => deliveredRow(view, task, cx, t)));

  const titleBar = h_flex().items_center().justify_between().flex_wrap().gap(6).pb(2)
    .child(h_flex().items_center().gap(8).flex_1().min_w(0)
      .child(div().w(3).h(24).rounded(2).bg(agentAccent))
      .child(v_flex().min_w(0).gap(1)
        .child(div().text_size(14).font_semibold().text_color(t.foreground).child("TASK QUEUE"))
        .child(wrappedText(selectedTerminal?.name ?? "Selecione um agente", t.muted, 9))))
    .child(agentButtons);

  return v_flex().id("task-queue-root").size_full().overflow_y_scrollbar()
    .bg(t.canvas).border(1).border_color(terminalBorder).rounded(8).p(8).gap(7)
    .child(titleBar)
    .child(nowSection)
    .child(queueHeader)
    .child(queueList)
    .child(deliveredSection)
    .when(Boolean(view.error), (el) => el.child(wrappedText(view.error, t.blocked)));
}
