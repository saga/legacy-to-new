import type { AgentSelection, AgentUsage, ProviderId, TextGenerationRequest, TextGenerationResult } from "../contracts/index.js";
export { MAX_TEXT_GENERATION_RESPONSE_CHARS } from "../contracts/index.js";
export type { AgentSelection, AgentUsage, ProviderId, TextGenerationRequest, TextGenerationResult };
export interface AgentProvider {
  readonly id: ProviderId;
  generateText(request: TextGenerationRequest): Promise<TextGenerationResult>;
}
export interface AgentExecution { provider: AgentProvider; selection: AgentSelection; }
export type AgentResolver = (purpose: string) => AgentExecution;
