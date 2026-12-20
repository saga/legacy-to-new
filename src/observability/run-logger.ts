import { randomUUID } from "node:crypto";
import { appendWorkspaceFile } from "../storage/artifacts.js";
import { redactSensitiveValues } from "../discovery/scanner.js";

export type LogLevel = "debug" | "info" | "warn" | "error";
export interface RunLoggerOptions {
  runId?: string;
  traceId?: string;
  command: string;
  workflowVersion?: number;
}

function isSensitiveKey(key: string): boolean {
  const normalized = key.replace(/[^a-z0-9]/gi, "").toLowerCase();
  return /(password|passwd|secret|token|apikey|authorization|privatekey|credential|cookie|connectionstring)/.test(normalized);
}

function sanitizeDiagnostic(text: string): string {
  return redactSensitiveValues(text)
    .replace(/\(proxy:[^)]*\)/gi, "(proxy:[已遮蔽])")
    .replace(/\(auth-type:[^)]*\)/gi, "(auth:[已遮蔽])");
}

function safeValue(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[MAX_DEPTH]";
  if (value === undefined) return undefined;
  if (typeof value === "string") return sanitizeDiagnostic(value).slice(0, 4_000);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) {
    return value.slice(0, 100).map((item) => safeValue(item, depth + 1))
      .filter((item) => item !== undefined);
  }
  if (typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 100)) {
      if (/^(prompt|systemPrompt|content|rawSource|sourceText)$/i.test(key) || isSensitiveKey(key)) {
        output[key] = "[OMITTED]";
      } else {
        const safe = safeValue(item, depth + 1);
        if (safe !== undefined) output[key] = safe;
      }
    }
    return output;
  }
  return String(value);
}

export function describeError(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    const candidate = error as Error & { code?: unknown; cause?: unknown };
    return {
      name: error.name,
      message: sanitizeDiagnostic(error.message).slice(0, 4_000),
      ...(typeof candidate.code === "string" ? { code: candidate.code.slice(0, 200) } : {}),
      stack: error.stack ? sanitizeDiagnostic(error.stack).slice(0, 12_000) : undefined,
      ...(candidate.cause ? { cause: safeValue(String(candidate.cause)) } : {}),
    };
  }
  return { name: "UnknownError", message: sanitizeDiagnostic(String(error)).slice(0, 4_000) };
}

/**
 * 本地 JSONL 运行记录器。记录诊断运行所需的元数据，但不会保存
 * 原始提示词、模型响应、源码、凭据或生产数据。
 */
export class RunLogger {
  readonly runId: string;
  readonly traceId: string;
  readonly path: string;
  private sequence = 0;
  private pending: Promise<void> = Promise.resolve();
  private readonly command: string;
  private readonly workflowVersion: number | undefined;

  constructor(private readonly rootPath: string, options: RunLoggerOptions) {
    this.runId = options.runId ?? randomUUID();
    this.traceId = options.traceId ?? randomUUID();
    this.path = "logs/" + this.runId + ".jsonl";
    this.command = options.command;
    this.workflowVersion = options.workflowVersion;
  }

  async emit(
    event: string,
    fields: Record<string, unknown> = {},
    level: LogLevel = "info",
  ): Promise<void> {
    this.sequence += 1;
    const safeFields = safeValue(fields) as Record<string, unknown>;
    const record = {
      ...safeFields,
      schemaVersion: 1,
      eventId: randomUUID(),
      timestamp: new Date().toISOString(),
      sequence: this.sequence,
      level,
      event,
      runId: this.runId,
      traceId: this.traceId,
      correlationId: this.traceId,
      command: this.command,
      workflowVersion: this.workflowVersion,
      nodeVersion: process.version,
      nodeEngineSatisfied: Number(process.versions.node.split(".")[0]) >= 26,
      platform: process.platform,
    };
    const line = JSON.stringify(record) + "\n";
    const operation = this.pending.then(async () => {
      await appendWorkspaceFile(this.rootPath, this.path, line);
    });
    this.pending = operation.catch(() => undefined);
    await operation;
  }

  async flush(): Promise<void> {
    await this.pending;
  }
}
