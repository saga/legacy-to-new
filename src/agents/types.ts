import { z } from "zod";
import {
  MAX_TEXT_GENERATION_RESPONSE_CHARS,
  TextGenerationRequestSchema as BaseTextGenerationRequestSchema,
} from "../contracts/index.js";
import type { AgentSelection, AgentUsage, ProviderId, TextGenerationResult } from "../contracts/index.js";

export { MAX_TEXT_GENERATION_RESPONSE_CHARS };
export type { AgentSelection, AgentUsage, ProviderId, TextGenerationResult };

export const MAX_AGENT_IMAGE_BYTES = 8 * 1024 * 1024;
export const AgentImageAttachmentSchema = z.object({
  data: z.instanceof(Uint8Array).refine((value) => value.byteLength > 0 && value.byteLength <= MAX_AGENT_IMAGE_BYTES, {
    message: "图片必须大于 0 且不超过 8 MiB",
  }),
  mimeType: z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]),
  displayName: z.string().trim().min(1).max(160),
});
export type AgentImageAttachment = z.infer<typeof AgentImageAttachmentSchema>;

/** Provider 调用使用的请求契约；普通文本任务不需要传 images。 */
export const AgentTextGenerationRequestSchema = BaseTextGenerationRequestSchema.extend({
  images: z.array(AgentImageAttachmentSchema).max(4).optional(),
});
export type TextGenerationRequest = z.infer<typeof AgentTextGenerationRequestSchema>;

export interface AgentProvider {
  readonly id: ProviderId;
  generateText(request: TextGenerationRequest): Promise<TextGenerationResult>;
}
export interface AgentExecution { provider: AgentProvider; selection: AgentSelection; }
export type AgentResolver = (purpose: string) => AgentExecution;
