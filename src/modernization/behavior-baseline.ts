import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";
import { readArtifact, writeArtifact } from "../storage/artifacts.js";
import { withWorkspaceLock } from "../storage/workspace-lock.js";

const behaviorCaseSchema = z.object({
  scenarioId: z.string().min(1).max(160),
  caseId: z.string().min(1).max(160),
  input: z.unknown(),
  output: z.unknown(),
  outcome: z.enum(["passed", "failed", "unknown"]).default("unknown"),
  evidenceRefs: z.array(z.string().min(1)).default([]),
}).strict();

const behaviorRunSchema = z.object({
  schemaVersion: z.literal(1),
  runId: z.string().min(1),
  phase: z.enum(["phase-a", "phase-b"]),
  sourceRevision: z.string().min(1),
  targetRevision: z.string().min(1).optional(),
  capturedAt: z.string().datetime(),
  environment: z.string().min(1),
  runtime: z.string().min(1),
  datasetFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  redactionVerified: z.literal(true),
  cases: z.array(behaviorCaseSchema).min(1).max(100_000),
}).strict().superRefine((run, context) => {
  const keys = new Set<string>();
  for (const item of run.cases) {
    const key = item.scenarioId + "\0" + item.caseId;
    if (keys.has(key)) context.addIssue({
      code: "custom", path: ["cases"], message: "scenarioId + caseId 必须唯一。",
    });
    keys.add(key);
  }
});

const storedBaselineSchema = z.object({
  schemaVersion: z.literal(1), runId: z.string(), phase: z.enum(["phase-a", "phase-b"]),
  sourceRevision: z.string(), capturedAt: z.string().datetime(), environment: z.string(),
  runtime: z.string(), datasetFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  redactionVerified: z.literal(true),
  cases: z.array(z.object({
    scenarioId: z.string(), caseId: z.string(),
    inputSha256: z.string().regex(/^[a-f0-9]{64}$/),
    outputSha256: z.string().regex(/^[a-f0-9]{64}$/),
    outcome: z.enum(["passed", "failed", "unknown"]), evidenceRefs: z.array(z.string()),
  }).strict()),
}).strict();

export type BehaviorRun = z.infer<typeof behaviorRunSchema>;
export interface BehaviorComparison {
  schemaVersion: 1;
  generatedAt: string;
  phase: "phase-a" | "phase-b";
  baselineRunId: string;
  candidateRunId: string;
  baselineSourceRevision: string;
  candidateSourceRevision: string;
  datasetFingerprint: string;
  summary: { unchanged: number; changed: number; missing: number; added: number; unknown: number };
  cases: Array<{
    scenarioId: string;
    caseId: string;
    status: "unchanged" | "changed" | "missing" | "added" | "unknown";
    baselineInputSha256?: string;
    candidateInputSha256?: string;
    baselineOutputSha256?: string;
    candidateOutputSha256?: string;
    evidenceRefs: string[];
  }>;
  limitations: string[];
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return "{" + entries.map(([key, item]) => JSON.stringify(key) + ":" + canonical(item)).join(",") + "}";
  }
  return JSON.stringify(value) ?? "null";
}
function digest(value: unknown): string {
  return createHash("sha256").update(canonical(value)).digest("hex");
}
function artifactName(phase: "phase-a" | "phase-b"): string {
  return phase === "phase-a" ? "BEHAVIOR_BASELINE_PHASE_A.json" : "BEHAVIOR_BASELINE_PHASE_B.json";
}

export async function importBehaviorRun(
  rootPath: string, phase: "phase-a" | "phase-b", inputPath: string,
): Promise<BehaviorRun> {
  const root = resolve(rootPath);
  const parsed = behaviorRunSchema.parse(JSON.parse(await readFile(resolve(inputPath), "utf8")));
  if (parsed.phase !== phase) throw new Error("运行记录 phase 与导入目标不一致。");
  if (parsed.sourceRevision === "unknown" || parsed.sourceRevision === "UNANSWERED") {
    throw new Error("运行记录必须绑定固定源码版本。");
  }
  const stored = {
    schemaVersion: 1 as const, runId: parsed.runId, phase: parsed.phase,
    sourceRevision: parsed.sourceRevision, capturedAt: parsed.capturedAt,
    environment: parsed.environment, runtime: parsed.runtime,
    datasetFingerprint: parsed.datasetFingerprint, redactionVerified: true as const,
    cases: parsed.cases.map((item) => ({
      scenarioId: item.scenarioId, caseId: item.caseId,
      inputSha256: digest(item.input), outputSha256: digest(item.output),
      outcome: item.outcome, evidenceRefs: item.evidenceRefs,
    })),
  };
  await withWorkspaceLock(root, async () => {
    const existingRaw = await readArtifact(root, artifactName(phase));
    if (existingRaw) {
      const existing = storedBaselineSchema.parse(JSON.parse(existingRaw));
      if (existing.datasetFingerprint !== parsed.datasetFingerprint) {
        throw new Error("数据集指纹变化；不能覆盖既有基线。请建立独立基线并记录差异原因。");
      }
      if (existing.sourceRevision !== parsed.sourceRevision) {
        throw new Error("源码版本变化；不能覆盖既有基线。请建立新的基线版本。");
      }
      if (canonical(existing) !== canonical(stored)) {
        throw new Error("行为基线已存在且内容不同；基线不可覆盖。请使用独立工作区或新增基线版本。");
      }
      return;
    }
    await writeArtifact(root, artifactName(phase), JSON.stringify(stored, null, 2) + "\n");
  });
  return parsed;
}

export async function compareBehaviorRun(
  rootPath: string, phase: "phase-a" | "phase-b", candidatePath: string,
): Promise<BehaviorComparison> {
  const root = resolve(rootPath);
  const baselineRaw = await readArtifact(root, artifactName(phase));
  if (!baselineRaw) throw new Error("缺少 " + phase + " 行为基线；先执行 baseline import。");
  const baseline = storedBaselineSchema.parse(JSON.parse(baselineRaw));
  const candidate = behaviorRunSchema.parse(JSON.parse(await readFile(resolve(candidatePath), "utf8")));
  if (candidate.phase !== phase) throw new Error("候选运行记录 phase 与比较目标不一致。");
  if (candidate.datasetFingerprint !== baseline.datasetFingerprint) {
    throw new Error("数据集指纹不同，不能进行直接行为等价比较。");
  }
  const baselineMap = new Map(baseline.cases.map((item) => [item.scenarioId + "\0" + item.caseId, item]));
  const candidateMap = new Map(candidate.cases.map((item) => [item.scenarioId + "\0" + item.caseId, item]));
  const keys = [...new Set([...baselineMap.keys(), ...candidateMap.keys()])].sort();
  const cases: BehaviorComparison["cases"] = keys.map((key) => {
    const before = baselineMap.get(key), after = candidateMap.get(key);
    const sample = before ?? after!;
    const baseInput = before ? before.inputSha256 : undefined;
    const nextInput = after ? digest(after.input) : undefined;
    const baseOutput = before ? before.outputSha256 : undefined;
    const nextOutput = after ? digest(after.output) : undefined;
    const status = !before ? "added" : !after ? "missing"
      : before.outcome === "unknown" || after.outcome === "unknown" ? "unknown"
      : baseInput !== nextInput ? "changed"
      : baseOutput === nextOutput && before.outcome === after.outcome ? "unchanged" : "changed";
    return {
      scenarioId: sample.scenarioId, caseId: sample.caseId, status,
      ...(baseInput ? { baselineInputSha256: baseInput } : {}),
      ...(nextInput ? { candidateInputSha256: nextInput } : {}),
      ...(baseOutput ? { baselineOutputSha256: baseOutput } : {}),
      ...(nextOutput ? { candidateOutputSha256: nextOutput } : {}),
      evidenceRefs: [...new Set([...(before?.evidenceRefs ?? []), ...(after?.evidenceRefs ?? [])])],
    };
  });
  const summary = {
    unchanged: cases.filter((item) => item.status === "unchanged").length,
    changed: cases.filter((item) => item.status === "changed").length,
    missing: cases.filter((item) => item.status === "missing").length,
    added: cases.filter((item) => item.status === "added").length,
    unknown: cases.filter((item) => item.status === "unknown").length,
  };
  const result: BehaviorComparison = {
    schemaVersion: 1, generatedAt: new Date().toISOString(), phase,
    baselineRunId: baseline.runId, candidateRunId: candidate.runId,
    baselineSourceRevision: baseline.sourceRevision, candidateSourceRevision: candidate.sourceRevision ?? candidate.runId,
    datasetFingerprint: baseline.datasetFingerprint, summary, cases,
    limitations: [
      "哈希相同只证明已导入 JSON 字段相同，不证明未采集的数据库、文件、消息、外部副作用或时间语义相同。",
      "环境、运行时、依赖和配置差异必须单独审查；本工具不会自动证明环境等价。",
      "added / missing / changed / unknown 均不是自动批准的行为变更；必须登记风险并经授权处置。",
      "redactionVerified 是导入方声明，工具不具备识别所有敏感业务载荷的能力。",
    ],
  };
  await withWorkspaceLock(root, async () => {
    await writeArtifact(root, phase === "phase-a" ? "BEHAVIOR_COMPARISON_PHASE_A.json" : "BEHAVIOR_COMPARISON_PHASE_B.json",
      JSON.stringify(result, null, 2) + "\n");
  });
  return result;
}
