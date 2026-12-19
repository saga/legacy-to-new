export type ProviderId = "copilot" | "tencent";

export interface AgentUsage {
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
  contextWindowTokens?: number;
  contextWindowOccupancy?: number;
  cost?: { amount: number; currency: string; unit?: string };
}

export interface TextGenerationRequest {
  prompt: string;
  systemPrompt: string;
  model?: string;
  cwd: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface TextGenerationResult {
  text: string;
  provider: ProviderId;
  model?: string;
  durationMs: number;
  requestId?: string;
  usage?: AgentUsage;
}

export interface AgentProvider {
  readonly id: ProviderId;
  generateText(request: TextGenerationRequest): Promise<TextGenerationResult>;
}

export interface AgentSelection {
  profile: string;
  provider: ProviderId;
  model: string;
  timeoutMs: number;
}

export interface AgentExecution {
  provider: AgentProvider;
  selection: AgentSelection;
}

export type AgentResolver = (purpose: string) => AgentExecution;
