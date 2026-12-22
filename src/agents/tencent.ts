import { query } from "@tencent-ai/agent-sdk";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  AgentTextGenerationRequestSchema,
  MAX_TEXT_GENERATION_RESPONSE_CHARS,
  type AgentProvider,
  type TextGenerationRequest,
  type TextGenerationResult,
} from "./types.js";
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


const IMAGE_EXTENSION: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

interface StagedImages {
  paths: Set<string>;
  cleanup(): Promise<void>;
}

async function stageRequestImages(images: NonNullable<TextGenerationRequest["images"]>): Promise<StagedImages> {
  if (!images.length) return { paths: new Set<string>(), cleanup: async () => undefined };
  const directory = await mkdtemp(join(tmpdir(), "legacy-to-new-smartfunc-"));
  const paths = new Set<string>();
  try {
    for (let index = 0; index < images.length; index += 1) {
      const image = images[index]!;
      const path = join(directory, "image-" + (index + 1) + "." + IMAGE_EXTENSION[image.mimeType]);
      await writeFile(path, Buffer.from(image.data), { flag: "wx", mode: 0o600 });
      paths.add(resolve(path));
    }
  } catch (error) {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
  return {
    paths,
    cleanup: async () => { await rm(directory, { recursive: true, force: true }).catch(() => undefined); },
  };
}

function isAllowedViewImageInput(input: unknown, allowedPaths: Set<string>): boolean {
  const value = asRecord(input);
  const candidates = [value.path, value.file_path, value.filePath, value.image_path, value.imagePath];
  return candidates.some((candidate) =>
    typeof candidate === "string" && allowedPaths.has(resolve(candidate)),
  );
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
 * - 否则启动隔离的 SDK CLI：不加载设置、Skill 或 MCP；无图片时关闭全部工具，有图片时只开放受路径约束的 ViewImage；不持久化会话。
 */
export class TencentProvider implements AgentProvider {
  readonly id = "tencent" as const;

  async generateText(request: TextGenerationRequest): Promise<TextGenerationResult> {
    AgentTextGenerationRequestSchema.parse(request);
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
    const stagedImages = await stageRequestImages(request.images ?? []);
    if (request.signal?.aborted) {
      await stagedImages.cleanup();
      throw new Error("Tencent request was aborted while preparing screenshot files");
    }
    const imagePaths = [...stagedImages.paths];
    const prompt = imagePaths.length
      ? [
        request.prompt,
        "",
        "本次请求附带了截图。请使用 ViewImage 查看截图后再回答。",
        "ViewImage 只允许读取以下本次请求的临时图片路径：",
        ...imagePaths.map((path) => "- " + path),
        "不得读取或访问其他文件。",
      ].join("\n")
      : request.prompt;
    const canUseTool = async (toolName: string, input: Record<string, unknown>) => {
      if (toolName === "ViewImage" && isAllowedViewImageInput(input, stagedImages.paths)) {
        return { behavior: "allow" as const, updatedInput: input };
      }
      return {
        behavior: "deny" as const,
        message: "This modernization task only allows ViewImage for images attached to the current request.",
      };
    };
    let stream: QueryStream;
    try {
      stream = query({
        prompt,
        options: {
          model,
          cwd: request.cwd,
          systemPrompt: request.systemPrompt,
          permissionMode: "plan",
          settingSources: [],
          persistSession: false,
          maxTurns: imagePaths.length ? 4 : 2,
          thinking: { type: "disabled" },
          effort: "low",
          // 普通请求关闭全部工具；图片请求仅开放受精确路径约束的只读 ViewImage。
          tools: imagePaths.length ? ["ViewImage"] : [],
          allowedTools: imagePaths.length ? ["ViewImage"] : [],
          abortController,
          ...(sessionEnv ? { env: sessionEnv } : {}),
          canUseTool,
        },
      });
    } catch (error) {
      await stagedImages.cleanup();
      throw error;
    }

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
      if (iterator.return) await Promise.resolve(iterator.return()).catch(() => undefined);
      await stagedImages.cleanup();
    }
  }
}
