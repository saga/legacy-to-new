import { CopilotClient } from "@microsoft/copilot-sdk";
import {
  AgentTextGenerationRequestSchema,
  MAX_TEXT_GENERATION_RESPONSE_CHARS,
} from "./types.js";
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
 * 按请求创建和释放 Copilot 会话的适配器。
 *
 * empty 模式会关闭编码代理的环境工具。本阶段工作流仅用于
 * 分析；未经宿主授权和审计，不得增加工具。
 */
export class CopilotProvider implements AgentProvider {
  readonly id = "copilot" as const;

  async generateText(request: TextGenerationRequest): Promise<TextGenerationResult> {
    AgentTextGenerationRequestSchema.parse(request);
    if (request.signal?.aborted) throw new Error("Copilot 请求在启动前已取消");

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
    const onAbort = (): void => abortRequest(new Error("Copilot 请求已取消"));

    try {
      request.signal?.addEventListener("abort", onAbort, { once: true });
      timeout = setTimeout(
        () => abortRequest(new Error("Copilot 请求超时，超过时间限制：" + timeoutMs + "ms")),
        timeoutMs,
      );

      operation = (async (): Promise<CopilotMessage> => {
        await client.start();
        if (abortRequested) throw new Error("Copilot 请求在启动过程中已取消");

        session = await client.createSession({
          model: request.model ?? "auto",
          tools: { availableTools: [] },
        });
        if (abortRequested) {
          await session.abort().catch(() => undefined);
          throw new Error("Copilot 请求已取消 during session creation");
        }

        const attachments = request.images?.map((image) => ({
          type: "blob" as const,
          data: Buffer.from(image.data).toString("base64"),
          mimeType: image.mimeType,
          displayName: image.displayName,
        }));
        const message = {
          prompt: composePrompt(request.systemPrompt, request.prompt),
          ...(attachments?.length ? { attachments } : {}),
        } as Parameters<CopilotSession["sendAndWait"]>[0];
        return await session.sendAndWait(message, timeoutMs);
      })();

      const response = await Promise.race([operation, abortPromise]);
      const content = (response as unknown as { data?: { content?: unknown } } | undefined)?.data?.content;
      if (typeof content !== "string" || !content.trim()) {
        throw new Error("Copilot 未返回可用的助手文本响应");
      }
      if (content.length > MAX_TEXT_GENERATION_RESPONSE_CHARS) {
        const error = new Error("Copilot 响应超过公共字符上限：" + MAX_TEXT_GENERATION_RESPONSE_CHARS);
        abortRequest(error);
        throw error;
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

      // 取消或启动 / 请求失败后，先短暂等待底层操作结束，再断开客户端。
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
          // 保留主要任务结果或错误；client.stop() 仍会执行清理。
        }
      }
      try {
        await client.stop();
      } catch {
        // 清理失败不得覆盖模型调用或超时的原始错误。
      }
    }
  }
}
