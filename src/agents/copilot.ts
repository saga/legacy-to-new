import { CopilotClient } from "@microsoft/copilot-sdk";
import type { AgentProvider, TextGenerationRequest, TextGenerationResult } from "./types.js";

const DEFAULT_TIMEOUT_MS = 180_000;
const ABORT_DRAIN_GRACE_MS = 8_000;
type CopilotSession = Awaited<ReturnType<CopilotClient["createSession"]>>;
type CopilotMessage = Awaited<ReturnType<CopilotSession["sendAndWait"]>>;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function composePrompt(systemPrompt: string, prompt: string): string {
  return [
    "SYSTEM INSTRUCTIONS",
    systemPrompt.trim(),
    "USER REQUEST",
    prompt.trim(),
  ].join("\n\n");
}

/**
 * Request-scoped Copilot adapter.
 *
 * Empty mode disables ambient coding-agent tools. This first-stage workflow is
 * analysis-only; do not add tools without host-owned authorization and auditing.
 */
export class CopilotProvider implements AgentProvider {
  readonly id = "copilot" as const;

  async generateText(request: TextGenerationRequest): Promise<TextGenerationResult> {
    if (request.signal?.aborted) throw new Error("Copilot request was aborted before startup");

    const startedAt = Date.now();
    const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const client = new CopilotClient({ mode: "empty" });
    let session: CopilotSession | undefined;
    let operation: Promise<CopilotMessage> | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let abortRequested = false;
    let rejectAbort: ((error: Error) => void) | undefined;
    const abortPromise = new Promise<never>((_, reject) => {
      rejectAbort = reject;
    });

    const abortRequest = (reason: Error): void => {
      if (abortRequested) return;
      abortRequested = true;
      if (session) void session.abort().catch(() => undefined);
      rejectAbort?.(reason);
    };
    const onAbort = (): void => abortRequest(new Error("Copilot request was aborted"));

    try {
      request.signal?.addEventListener("abort", onAbort, { once: true });
      timeout = setTimeout(
        () => abortRequest(new Error("Copilot request timed out after " + timeoutMs + "ms")),
        timeoutMs,
      );

      operation = (async (): Promise<CopilotMessage> => {
        await client.start();
        if (abortRequested) throw new Error("Copilot request was aborted during startup");

        session = await client.createSession({
          model: request.model ?? "auto",
          tools: { availableTools: [] },
        });
        if (abortRequested) {
          await session.abort().catch(() => undefined);
          throw new Error("Copilot request was aborted during session creation");
        }

        return await session.sendAndWait(
          { prompt: composePrompt(request.systemPrompt, request.prompt) },
          timeoutMs,
        );
      })();

      const response = await Promise.race([operation, abortPromise]);
      const content = (response as unknown as { data?: { content?: unknown } } | undefined)?.data?.content;
      if (typeof content !== "string" || !content.trim()) {
        throw new Error("Copilot completed without an assistant text response");
      }

      return {
        text: content.trim(),
        provider: this.id,
        model: request.model ?? "auto",
        durationMs: Date.now() - startedAt,
      };
    } catch (error) {
      if (!abortRequested && session) {
        abortRequest(error instanceof Error ? error : new Error(String(error)));
      }
      throw error;
    } finally {
      if (timeout) clearTimeout(timeout);
      request.signal?.removeEventListener("abort", onAbort);

      // Drain a cancelled or failed startup/turn briefly before disconnecting the client.
      if (abortRequested && operation) {
        await Promise.race([
          operation.then(() => undefined, () => undefined),
          delay(ABORT_DRAIN_GRACE_MS),
        ]);
      }

      if (session) {
        try {
          await session.disconnect();
        } catch {
          // Preserve the primary task result/error; client.stop() still performs cleanup.
        }
      }
      try {
        await client.stop();
      } catch {
        // Cleanup failures must not mask the primary model or timeout error.
      }
    }
  }
}
