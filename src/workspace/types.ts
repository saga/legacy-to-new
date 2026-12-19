export type TaskStatus = "pending" | "in_progress" | "done" | "blocked";
export type CheckStatus = "pending" | "done";

export interface WorkflowCheckDefinition {
  id: string;
  description: string;
  required?: boolean;
}

export interface WorkflowStepDefinition {
  id: string;
  title: string;
  skill: string;
  mode: "deterministic" | "llm" | "human";
  dependsOn?: string[];
  checks: WorkflowCheckDefinition[];
  enabled?: boolean;
}

export interface WorkspaceContext {
  schemaVersion: 1;
  workspaceId: string;
  createdAt: string;
  updatedAt: string;
  target: {
    root: string;
    name: string;
  };
  workflow: {
    skill: string;
    version: number;
  };
  status: "active" | "blocked" | "complete";
  currentStage: string;
  artifacts: Record<string, string>;
}

export interface TaskCheck {
  id: string;
  description: string;
  required: boolean;
  status: CheckStatus;
  evidence: string[];
  completedAt?: string;
}

export interface WorkspaceTask {
  id: string;
  title: string;
  skill: string;
  mode: "deterministic" | "llm" | "human";
  dependsOn: string[];
  enabled: boolean;
  status: TaskStatus;
  checks: TaskCheck[];
  startedAt?: string;
  completedAt?: string;
  updatedAt: string;
  notes: string[];
}

export interface TasksDocument {
  schemaVersion: 1;
  updatedAt: string;
  tasks: WorkspaceTask[];
}
