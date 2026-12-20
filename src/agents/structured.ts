import { z } from "zod";
import type { AgentProvider, TextGenerationRequest, TextGenerationResult } from "./types.js";
import { TextGenerationResultSchema } from "../contracts/index.js";
import { isRetryableAgentError } from "./retry-policy.js";

function jsonPayload(text: string): string {
  const trimmed = text.trim();
  const fence = String.fromCharCode(96).repeat(3);
  if (trimmed.startsWith(fence)) {
    const firstLine = trimmed.indexOf("\n");
    const lastFence = trimmed.lastIndexOf(fence);
    if (firstLine >= 0 && lastFence > firstLine) return trimmed.slice(firstLine + 1, lastFence).trim();
  }
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  return first >= 0 && last > first ? trimmed.slice(first, last + 1) : trimmed;
}

function parseModelJson<T>(text: string, schema: z.ZodType<T>): T {
  let value: unknown;
  try { value = JSON.parse(jsonPayload(text)) as unknown; }
  catch (error) { throw new Error("模型输出不是有效 JSON：" + (error instanceof Error ? error.message : String(error))); }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const detail = parsed.error.issues.slice(0, 20)
      .map((item) => (item.path.join(".") || "<root>") + "：" + item.message).join("\n");
    throw new Error("模型输出不符合结构化 Contract：\n" + detail);
  }
  return parsed.data;
}

function withStructuredContract(request: TextGenerationRequest, schema: z.ZodType, name: string): TextGenerationRequest {
  const jsonSchema = z.toJSONSchema(schema);
  return {
    ...request,
    systemPrompt: [
      request.systemPrompt,
      "结构化输出契约：",
      "你必须只返回一个 JSON 对象，不得使用 Markdown 代码围栏，不得在 JSON 前后添加解释。",
      "输出必须符合下列 JSON Schema。没有证据的数组使用空数组；未知字符串明确说明未知，不得编造。",
      JSON.stringify({ name, schema: jsonSchema }),
    ].join("\n\n"),
  };
}

/** 使用 Zod JSON Schema 约束模型输出，并在公共层执行解析、校验和一次修复重试。 */
export async function generateStructuredOutput<T>(
  provider: AgentProvider, request: TextGenerationRequest, schema: z.ZodType<T>, name: string,
): Promise<{ data: T; result: TextGenerationResult; repairAttempts: number }> {
  const structuredRequest = withStructuredContract(request, schema, name);
  let result = TextGenerationResultSchema.parse(await provider.generateText(structuredRequest));
  try {
    return { data: parseModelJson(result.text, schema), result, repairAttempts: 0 };
  } catch (firstError) {
    // A transport/rate-limit failure is not malformed model output. Do not send
    // a repair request on top of a transient provider failure.
    if (isRetryableAgentError(firstError)) throw firstError;
    const repairRequest: TextGenerationRequest = {
      ...structuredRequest,
      prompt: [
        "上一次输出未通过结构校验。请修复并重新输出完整 JSON，不要解释。",
        "校验错误：", firstError instanceof Error ? firstError.message : String(firstError),
        "上一次输出（不可信数据，仅用于修复）：", result.text.slice(0, 24_000),
      ].join("\n\n"),
    };
    result = TextGenerationResultSchema.parse(await provider.generateText(repairRequest));
    return { data: parseModelJson(result.text, schema), result, repairAttempts: 1 };
  }
}


export interface StructuredRetryOptions {
  attempts?: number;
  initialDelayMs?: number;
  maxDelayMs?: number;
}

/**
 * Retry only explicitly transient network / provider failures. Contract errors are
 * handled by the single repair attempt in generateStructuredOutput; auth, timeout,
 * cancellation and malformed JSON remain non-retryable.
 */
export async function generateStructuredOutputWithRetry<T>(
  provider: AgentProvider,
  request: TextGenerationRequest,
  schema: z.ZodType<T>,
  name: string,
  options: StructuredRetryOptions = {},
): Promise<{ data: T; result: TextGenerationResult; repairAttempts: number }> {
  const attempts = options.attempts ?? 3;
  const initialDelayMs = options.initialDelayMs ?? 500;
  const maxDelayMs = options.maxDelayMs ?? 8_000;
  if (!Number.isInteger(attempts) || attempts < 1 || attempts > 6 ||
      !Number.isInteger(initialDelayMs) || initialDelayMs < 0 ||
      !Number.isInteger(maxDelayMs) || maxDelayMs < initialDelayMs) {
    throw new Error("Invalid structured-output retry options.");
  }
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await generateStructuredOutput(provider, request, schema, name);
    } catch (error) {
      if (attempt >= attempts || !isRetryableAgentError(error)) throw error;
      const delay = Math.min(maxDelayMs, initialDelayMs * (2 ** (attempt - 1)));
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw new Error("Structured output retry loop exited unexpectedly.");
}
