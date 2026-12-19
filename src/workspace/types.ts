export type TaskStatus = "pending" | "in_progress" | "partial" | "done" | "blocked";
export type CheckStatus = "pending" | "done";
export type ModernizationTrack = "undecided" | "understand" | "uplift" | "transform" | "reimagine" | "rehost" | "replace";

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
  schemaVersion: 2;
  workspaceId: string;
  createdAt: string;
  updatedAt: string;
  target: {
    root: string;
    name: string;
  };
  source: {
    path: string;
    access: "read-only";
    revision: { commit: string | null; branch: string | null; dirty: boolean | null };
    scope: { kind: "unknown" | "whole-repository" | "slice"; include: string[]; exclude: string[] };
  };
  intent: {
    goal: string;
    track: ModernizationTrack;
    targetStack: string | null;
    constraints: string[];
    nonGoals: string[];
  };
  preflight: { status: "pending" | "approved"; artifact: string; approvedAt?: string };
  baseline: { status: "not-captured" | "captured" | "stale"; artifact: string; sourceRevision: string | null };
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
  schemaVersion: 2;
  updatedAt: string;
  tasks: WorkspaceTask[];
}
