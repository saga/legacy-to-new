import {
  MAX_TEXT_GENERATION_RESPONSE_CHARS,
  type AgentUsage,
  type TextGenerationRequest,
  type TextGenerationResult,
} from "./types.js";

export interface LocalWorkBuddyConfig {
  url: string;
  token: string;
  context: string;
}

/**
 * 解析 WorkBuddy 宿主注入的本地模型代理配置。
 * 仅当宿主同时提供 URL、会话令牌与上下文信封时才启用，缺一不可。
 */
export function resolveLocalWorkBuddyConfig(
  env: Record<string, string | undefined> = process.env,
): LocalWorkBuddyConfig | undefined {
  const url = env.WORKBUDDY_VLM_CHAT_URL?.trim();
  const token = env.WORKBUDDY_VLM_AUTH_TOKEN?.trim();
  const context = env.WORKBUDDY_VLM_CONTEXT?.trim();
  if (!url || !token || !context) return undefined;
  return { url, token, context };
}

const MAX_WORKBUDDY_RESPONSE_CHARS = MAX_TEXT_GENERATION_RESPONSE_CHARS;
const MAX_WORKBUDDY_EVENT_CHARS = 5 * 1024 * 1024;
const MAX_WORKBUDDY_BUFFER_CHARS = 5 * 1024 * 1024;

interface RawUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
  completion_tokens_details?: { reasoning_tokens?: number };
}

interface StreamChunk {
  id?: string;
  choices?: Array<{
    delta?: { content?: string | null; reasoning_content?: string | null };
    message?: { content?: string | null };
    finish_reason?: string | null;
  }>;
  usage?: RawUsage;
  error?: { message?: string; code?: string | number };
  code?: string | number;
  msg?: string;
  message?: string;
}

function toAgentUsage(raw: RawUsage | undefined): AgentUsage | undefined {
  if (!raw) return undefined;
  const usage: AgentUsage = {};
  if (typeof raw.prompt_tokens === "number") usage.inputTokens = raw.prompt_tokens;
  if (typeof raw.completion_tokens === "number") usage.outputTokens = raw.completion_tokens;
  if (typeof raw.total_tokens === "number") usage.totalTokens = raw.total_tokens;
  if (typeof raw.prompt_tokens_details?.cached_tokens === "number") {
    usage.cachedInputTokens = raw.prompt_tokens_details.cached_tokens;
  }
  if (typeof raw.completion_tokens_details?.reasoning_tokens === "number") {
    usage.reasoningTokens = raw.completion_tokens_details.reasoning_tokens;
  }
  return Object.keys(usage).length > 0 ? usage : undefined;
}

function describeFailureBody(status: number, raw: string): string {
  const trimmed = raw.trim();
  if (trimmed) {
    try {
      const parsed = JSON.parse(trimmed) as StreamChunk;
      const detail = parsed.msg || parsed.message || parsed.error?.message;
      if (detail) return "HTTP " + status + "：" + detail;
    } catch {
      // 非 JSON 响应直接截断原文。
    }
    return "HTTP " + status + "：" + trimmed.slice(0, 300);
  }
  return "HTTP " + status;
}

/**
 * 调用 WorkBuddy 宿主本地模型代理（OpenAI 兼容流式接口）。
 * 只读取 assistant 的 content，忽略 reasoning_content。
 */
export async function generateViaLocalWorkBuddy(
  request: TextGenerationRequest,
  config: LocalWorkBuddyConfig,
  options: { model: string; timeoutMs: number },
): Promise<TextGenerationResult> {
  if (request.signal?.aborted) throw new Error("腾讯本地 WorkBuddy 请求在启动前已取消");

  const startedAt = Date.now();
  const controller = new AbortController();
  let timedOut = false;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs);
  const onAbort = (): void => controller.abort();
  request.signal?.addEventListener("abort", onAbort, { once: true });

  const systemPrompt = request.systemPrompt?.trim() || "你是只读分析助手，请严格按用户要求输出文本。";
  const body = {
    model: options.model,
    messages: [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: request.images?.length
          ? [
            { type: "text", text: request.prompt },
            ...request.images.map((image) => ({
              type: "image_url",
              image_url: {
                url: "data:" + image.mimeType + ";base64," + Buffer.from(image.data).toString("base64"),
              },
            })),
          ]
          : request.prompt,
      },
    ],
    stream: true,
  };

  try {
    const response = await fetch(config.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + config.token,
        "x-workbuddy-mcp-context": config.context,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!response.ok) {
      const raw = await response.text().catch(() => "");
      throw new Error("WorkBuddy 本地模型代理调用失败（" + describeFailureBody(response.status, raw) + "）");
    }
    if (!response.body) {
      throw new Error("WorkBuddy 本地模型代理返回了空响应体");
    }

    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let content = "";
    let finished = false;
    let requestId = response.headers.get("x-request-id")?.trim() ||
      response.headers.get("request-id")?.trim() || undefined;
    let usage: AgentUsage | undefined;
    let eventId: string | undefined;
    let eventData: string[] = [];
    let eventDataChars = 0;

    const dispatchEvent = (): void => {
      if (eventId && !requestId) requestId = eventId;
      const payload = eventData.join("\n");
      eventId = undefined;
      eventData = [];
      eventDataChars = 0;
      if (payload.length > MAX_WORKBUDDY_EVENT_CHARS) {
        throw new Error("WorkBuddy 本地模型代理单个 SSE 事件超过大小上限");
      }
      if (!payload) return;
      if (payload.trim() === "[DONE]") {
        finished = true;
        return;
      }
      let chunk: StreamChunk;
      try {
        chunk = JSON.parse(payload) as StreamChunk;
      } catch {
        throw new Error("WorkBuddy 本地模型代理返回了无效的 SSE JSON 事件");
      }
      if (chunk.error || (chunk.code !== undefined && chunk.msg)) {
        throw new Error(
          "WorkBuddy 本地模型代理流式响应失败：" +
          (chunk.error?.message || chunk.msg || String(chunk.code)),
        );
      }
      if (typeof chunk.id === "string" && chunk.id.trim() && !requestId) requestId = chunk.id.trim();
      const mappedUsage = toAgentUsage(chunk.usage);
      if (mappedUsage) usage = { ...usage, ...mappedUsage };
      const choice = chunk.choices?.[0];
      const delta = choice?.delta?.content ?? choice?.message?.content ?? "";
      if (typeof delta === "string" && delta) {
        content += delta;
        if (content.length > MAX_WORKBUDDY_RESPONSE_CHARS) {
          throw new Error("WorkBuddy 本地模型代理输出超过字符上限（" + MAX_WORKBUDDY_RESPONSE_CHARS + "）");
        }
      }
    };

    const consumeLine = (rawLine: string): void => {
      const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
      if (line === "") {
        dispatchEvent();
        return;
      }
      if (line.startsWith(":")) return;
      const separator = line.indexOf(":");
      const field = separator < 0 ? line : line.slice(0, separator);
      let value = separator < 0 ? "" : line.slice(separator + 1);
      if (value.startsWith(" ")) value = value.slice(1);
      if (field === "id" && !value.includes("\0")) {
        eventId = value;
        if (value && !requestId) requestId = value;
      } else if (field === "data") {
        eventDataChars += value.length;
        if (eventDataChars > MAX_WORKBUDDY_EVENT_CHARS) {
          throw new Error("WorkBuddy 本地模型代理单个 SSE 事件超过大小上限");
        }
        eventData.push(value);
      }
    };

    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > MAX_WORKBUDDY_BUFFER_CHARS) {
        throw new Error("WorkBuddy 本地模型代理 SSE 行缓存超过大小上限");
      }
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        consumeLine(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
      }
    }
    buffer += decoder.decode();
    if (buffer.length) consumeLine(buffer);
    dispatchEvent();
    if (!finished && !content.trim()) {
      throw new Error("WorkBuddy 本地模型代理流提前结束且未返回文本");
    }
    if (!content.trim()) {
      throw new Error("WorkBuddy 本地模型代理未返回 assistant 文本内容");
    }
    return {
      text: content.trim(),
      provider: "tencent",
      model: options.model,
      durationMs: Date.now() - startedAt,
      ...(requestId ? { requestId } : {}),
      ...(usage ? { usage } : {}),
    };
  } catch (error) {
    controller.abort();
    await reader?.cancel().catch(() => undefined);
    if (timedOut) {
      throw new Error("WorkBuddy 本地模型代理请求超时（" + options.timeoutMs + "ms）");
    }
    if (request.signal?.aborted) {
      throw new Error("WorkBuddy 本地模型代理请求已取消");
    }
    throw error instanceof Error ? error : new Error(String(error));
  } finally {
    clearTimeout(timeout);
    request.signal?.removeEventListener("abort", onAbort);
  }
}
