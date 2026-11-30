export type TaskStatus =
  | "Queued"
  | "Waiting"
  | "Ready"
  | "In Progress"
  | "Blocked"
  | "Awaiting Approval"
  | "Done";

export interface TaskExecution {
  baselineTurn: number | null;
  sawWorking: boolean;
  submittedAt: number;
}

export interface TaskOptions {
  gitCommit: boolean;
  gitPush: boolean;
}

export interface Task {
  id: string;
  title: string;
  prompt: string;
  /** Migrated to prompt when loading older queue files. */
  description?: string;
  options: TaskOptions;
  status: TaskStatus;
  approved?: boolean;
  summary: string;
  history: { at: string; status: TaskStatus }[];
  blockReason?: string;
  waitingForCommandApproval?: boolean;
  approvalReason?: string;
  execution?: TaskExecution;
  handledEventIds?: string[];
}

export interface AgentQueue {
  agentId: string | null;
  running: boolean;
  started?: boolean;
  tasks: Task[];
}

export interface QueueStore {
  version: 1;
  queues: Record<string, AgentQueue>;
}

export type TaskOutcome =
  | { type: "awaiting_approval"; reason: string }
  | { type: "blocked"; reason: string }
  | { type: "done"; summary: string };
