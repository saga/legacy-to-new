import { query } from "@tencent-ai/agent-sdk";
import type { AgentProvider, TextGenerationRequest, TextGenerationResult } from "./types.js";

const DEFAULT_TIMEOUT_MS = 180_000;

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

  // The SDK's child CLI must not inherit the host IDE session's service port or config root.
  // Values are deliberately unset, not copied into another process.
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
 * Text-only Tencent adapter following common-agent-lib's query() boundary:
 * no loaded settings / Skills / MCP, no tools, one turn, no persisted session.
 */
export class TencentProvider implements AgentProvider {
  readonly id = "tencent" as const;

  async generateText(request: TextGenerationRequest): Promise<TextGenerationResult> {
    if (request.signal?.aborted) throw new Error("Tencent request was aborted before startup");

    const startedAt = Date.now();
    const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const abortController = new AbortController();
    const sessionEnv = managedSessionEnvironment();
    const stream: QueryStream = query({
      prompt: request.prompt,
      options: {
        model: request.model ?? "deepseek-v4.1-flash",
        cwd: request.cwd,
        systemPrompt: request.systemPrompt,
        permissionMode: "plan",
        settingSources: [],
        persistSession: false,
        maxTurns: 1,
        thinking: { type: "disabled" },
        effort: "low",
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
        if (chunks.length) text += (text ? "\n" : "") + chunks.join("\n");
      }

      if (!text.trim()) throw new Error("Tencent Agent completed without an assistant text response");
      return {
        text: text.trim(),
        provider: this.id,
        model: request.model ?? "deepseek-v4.1-flash",
        durationMs: Date.now() - startedAt,
      };
    } catch (error) {
      if (abortRequested) throw error;
      interrupt(error instanceof Error ? error : new Error(String(error)));
      throw error;
    } finally {
      if (timeout) clearTimeout(timeout);
      request.signal?.removeEventListener("abort", onAbort);
      if (iterator.return) void Promise.resolve(iterator.return()).catch(() => undefined);
    }
  }
}
