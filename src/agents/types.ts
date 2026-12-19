export type ProviderId = "copilot" | "tencent";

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
}

export interface AgentProvider {
  readonly id: ProviderId;
  generateText(request: TextGenerationRequest): Promise<TextGenerationResult>;
}
