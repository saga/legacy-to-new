import { query } from "@tencent-ai/agent-sdk";
import {
  MAX_TEXT_GENERATION_RESPONSE_CHARS,
  TextGenerationRequestSchema,
} from "../contracts/index.js";
import type { AgentProvider, TextGenerationRequest, TextGenerationResult } from "./types.js";
import {
  generateViaLocalWorkBuddy,
  resolveLocalWorkBuddyConfig,
} from "./workbuddy-local.js";

const DEFAULT_TIMEOUT_MS = 180_000;
const DEFAULT_MODEL = "hy4flash";

type QueryStream = ReturnType<typeof query>;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function extractAssistantText(message: unknown): string[] {
  const envelope = asRecord(message);
  if (envelope.type !== "assistant") return [];
  const body = asRecord(envelope.message);
  if (!Array.isArray(body.content)) return [];
  return body.content.flatMap((item) => {
    const block = asRecord(item);
    return block.type === "text" && typeof block.text === "string" ? [block.text] : [];
  });
}

function inspectResultMessage(message: unknown): void {
  const envelope = asRecord(message);
  if (envelope.type !== "result") return;
  if (typeof envelope.subtype === "string" && envelope.subtype !== "success") {
    const errors = Array.isArray(envelope.errors) ? envelope.errors.join("; ") : "";
    throw new Error(
      "Tencent Agent task failed (" + envelope.subtype + "): " +
      (errors || String(envelope.subtype)),
    );
  }
}

function managedSessionEnvironment(): Record<string, string | undefined> | undefined {
  const managed = Boolean(process.env.CODEBUDDY_SESSION_ID || process.env.WORKBUDDY_CONFIG_DIR);
  if (!managed) return undefined;

  // SDK 启动的子 CLI 不得继承宿主 IDE 会话的服务端口或配置根目录。
  // 这些变量会被主动清空，不会复制给子进程。
  return {
    CODEBUDDY_SERVICE_PROXY_URL: undefined,
    CODEBUDDY_HOST: undefined,
    CODEBUDDY_SESSION_ID: undefined,
    CODEBUDDY_CONVERSATION_REQUEST_ID: undefined,
    CODEBUDDY_ROOT_REQUEST_ID: undefined,
    WORKBUDDY_CONFIG_DIR: undefined,
    ACC_PRODUCT_CONFIG_PATH: undefined,
  };
}

/**
 * 遵循 common-agent-lib 的 query() 边界的腾讯文本适配器：
 * - 在 WorkBuddy 宿主内运行时，优先走宿主注入的本地模型代理（复用宿主登录态，无需 CLI 登录）；
 * - 否则启动隔离的 SDK CLI：不加载设置、Skill 或 MCP；不开放内置工具；最多两轮；不持久化会话。
 */
export class TencentProvider implements AgentProvider {
  readonly id = "tencent" as const;

  async generateText(request: TextGenerationRequest): Promise<TextGenerationResult> {
    TextGenerationRequestSchema.parse(request);
    if (request.signal?.aborted) throw new Error("Tencent request was aborted before startup");

    const model = request.model ?? DEFAULT_MODEL;
    const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const localConfig = resolveLocalWorkBuddyConfig();
    if (localConfig) {
      return generateViaLocalWorkBuddy(request, localConfig, { model, timeoutMs });
    }

    const startedAt = Date.now();
    const abortController = new AbortController();
    const sessionEnv = managedSessionEnvironment();
    const stream: QueryStream = query({
      prompt: request.prompt,
      options: {
        model,
        cwd: request.cwd,
        systemPrompt: request.systemPrompt,
        permissionMode: "plan",
        settingSources: [],
        persistSession: false,
        maxTurns: 2,
        thinking: { type: "disabled" },
        effort: "low",
        // 仅 allowedTools 为空不会隐藏工具；必须显式传 tools: [] 才能关闭全部内置工具。
        tools: [],
        allowedTools: [],
        abortController,
        ...(sessionEnv ? { env: sessionEnv } : {}),
        canUseTool: async (toolName) => ({
          behavior: "deny",
          message: "This modernization task does not allow tool execution: " + toolName,
        }),
      },
    });

    let timeout: ReturnType<typeof setTimeout> | undefined;
    let rejectAbort: ((error: Error) => void) | undefined;
    let abortRequested = false;
    let text = "";
    const abortPromise = new Promise<never>((_, reject) => {
      rejectAbort = reject;
    });

    const interrupt = (reason: Error): void => {
      if (abortRequested) return;
      abortRequested = true;
      abortController.abort();
      void Promise.resolve(stream.interrupt()).catch(() => undefined);
      rejectAbort?.(reason);
    };
    const onAbort = (): void => interrupt(new Error("Tencent request was aborted"));

    const iterator = stream[Symbol.asyncIterator]();
    try {
      request.signal?.addEventListener("abort", onAbort, { once: true });
      timeout = setTimeout(
        () => interrupt(new Error("Tencent request timed out after " + timeoutMs + "ms")),
        timeoutMs,
      );

      for (;;) {
        const next = await Promise.race([iterator.next(), abortPromise]);
        if (next.done) break;
        inspectResultMessage(next.value);
        const chunks = extractAssistantText(next.value);
        if (chunks.length) {
          const addition = (text ? "\n" : "") + chunks.join("\n");
          if (text.length + addition.length > MAX_TEXT_GENERATION_RESPONSE_CHARS) {
            const error = new Error("Tencent Agent 响应超过公共字符上限：" + MAX_TEXT_GENERATION_RESPONSE_CHARS);
            interrupt(error);
            throw error;
          }
          text += addition;
        }
      }

      if (!text.trim()) throw new Error("Tencent Agent completed without an assistant text response");
      return {
        text: text.trim(),
        provider: this.id,
        model,
        durationMs: Date.now() - startedAt,
      };
    } catch (error) {
      if (abortRequested) throw error;
      const message = error instanceof Error ? error.message : String(error);
      const failure = /Authentication required|401 Unauthorized|status code 401/i.test(message)
        ? new Error("腾讯 Agent SDK 认证失败：本机 CodeBuddy/WorkBuddy CLI 登录已失效，请重新登录后重试。原始错误：" + message)
        : error instanceof Error ? error : new Error(message);
      interrupt(failure);
      throw failure;
    } finally {
      if (timeout) clearTimeout(timeout);
      request.signal?.removeEventListener("abort", onAbort);
      if (iterator.return) void Promise.resolve(iterator.return()).catch(() => undefined);
    }
  }
}
