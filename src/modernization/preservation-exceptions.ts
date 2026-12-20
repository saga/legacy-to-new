import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { z } from "zod";
import {
  appendWorkspaceFile, readArtifact, readWorkspaceFile, writeArtifact,
} from "../storage/artifacts.js";
import { withWorkspaceLock } from "../storage/workspace-lock.js";

const evidenceSchema = z.object({
  path: z.string().min(1),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

const approvalSchema = z.object({
  actor: z.string().min(1),
  rationale: z.string().min(1),
  approvedAt: z.string().datetime(),
  approvedEntrySha256: z.string().regex(/^[a-f0-9]{64}$/),
  businessManifestSha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

const exceptionEntrySchema = z.object({
  id: z.string().min(1),
  claimId: z.string().min(2),
  phase: z.enum(["phase-a", "phase-b"]),
  changeKind: z.enum(["business-behavior", "defect-fix", "security-fix", "compatibility-change", "replatform"]),
  currentBehavior: z.string().min(10),
  proposedBehavior: z.string().min(10),
  rationale: z.string().min(10),
  evidence: z.array(evidenceSchema).min(1),
  riskIds: z.array(z.string()),
  uncertaintyIds: z.array(z.string()),
  sourceRevision: z.string().min(1),
  businessManifestSha256: z.string().regex(/^[a-f0-9]{64}$/),
  createdAt: z.string().datetime(),
  createdBy: z.string().min(1),
  status: z.enum(["proposed", "approved", "rejected", "superseded"]),
  approval: approvalSchema.optional(),
}).strict().superRefine((entry, context) => {
  if (entry.phase === "phase-a" && entry.changeKind === "replatform") {
    context.addIssue({
      code: "custom",
      path: ["changeKind"],
      message: "Phase A 不允许 re-platform；必须作为独立 Phase B 计划。",
    });
  }
  if ((entry.status === "approved") !== Boolean(entry.approval)) {
    context.addIssue({
      code: "custom",
      path: ["approval"],
      message: "只有 approved 条目才可以包含审批记录。",
    });
  }
});

const registerSchema = z.object({
  schemaVersion: z.literal(1),
  generatedAt: z.string().datetime(),
  sourceRevision: z.string().min(1),
  businessManifestSha256: z.string().regex(/^[a-f0-9]{64}$/),
  entries: z.array(exceptionEntrySchema),
}).strict();

type PreservationException = z.infer<typeof exceptionEntrySchema>;
type PreservationExceptionRegister = z.infer<typeof registerSchema>;
export type PreservationExceptionChangeKind = PreservationException["changeKind"];
export type PreservationExceptionPhase = PreservationException["phase"];
type ChangeKind = PreservationExceptionChangeKind;
type Phase = PreservationExceptionPhase;

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

async function readEvidence(root: string, sourcePath: string): Promise<string> {
  const prefix = ".legacy-modernization/";
  if (sourcePath.startsWith(prefix)) {
    const content = await readWorkspaceFile(root, sourcePath.slice(prefix.length));
    if (content === undefined) throw new Error("例外证据文件不存在：" + sourcePath);
    return content;
  }
  const absolute = resolve(root, sourcePath);
  const rootReal = await realpath(resolve(root));
  const rel = relative(rootReal, absolute);
  if (isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep)) {
    throw new Error("例外证据路径越过仓库根目录：" + sourcePath);
  }
  const info = await lstat(absolute);
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new Error("例外证据必须是仓库内的普通文件：" + sourcePath);
  }
  const canonical = await realpath(absolute);
  const canonicalRel = relative(rootReal, canonical);
  if (isAbsolute(canonicalRel) || canonicalRel === ".." || canonicalRel.startsWith(".." + sep)) {
    throw new Error("例外证据真实路径越过仓库根目录：" + sourcePath);
  }
  return readFile(absolute, "utf8");
}

async function loadRegister(root: string): Promise<PreservationExceptionRegister> {
  const [raw, manifestRaw] = await Promise.all([
    readArtifact(root, "PRESERVATION_EXCEPTIONS.json"),
    readArtifact(root, "BUSINESS_ARTIFACTS.json"),
  ]);
  if (!manifestRaw) {
    throw new Error("必须先执行 business，生成 BUSINESS_ARTIFACTS.json 后才能登记保真例外。");
  }
  const manifest = asRecord(JSON.parse(manifestRaw));
  if (!raw) {
    return registerSchema.parse({
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      sourceRevision: String(manifest.sourceRevision ?? "unknown"),
      businessManifestSha256: sha256(manifestRaw),
      entries: [],
    });
  }
  const parsed = registerSchema.parse(JSON.parse(raw));
  return parsed;
}

async function verifyExceptionInputs(
  root: string,
  entry: PreservationException,
  register: PreservationExceptionRegister,
): Promise<void> {
  const manifestRaw = await readArtifact(root, "BUSINESS_ARTIFACTS.json");
  if (!manifestRaw || sha256(manifestRaw) !== entry.businessManifestSha256 ||
      register.businessManifestSha256 !== entry.businessManifestSha256) {
    throw new Error("保真例外 " + entry.id + " 绑定的业务基线已变化；需要重新提出并重新审批。");
  }
  for (const evidence of entry.evidence) {
    const current = await readEvidence(root, evidence.path);
    if (sha256(current) !== evidence.sha256) {
      throw new Error("保真例外 " + entry.id + " 的证据已变化：" + evidence.path);
    }
  }
}

function entryDigest(entry: PreservationException): string {
  const { status: _status, approval: _approval, ...proposal } = entry;
  return sha256(JSON.stringify(proposal));
}

export async function syncPreservationExceptionRegister(
  root: string,
  sourceRevision: string,
  businessManifestSha256: string,
): Promise<void> {
  await withWorkspaceLock(root, async () => {
    const raw = await readArtifact(root, "PRESERVATION_EXCEPTIONS.json");
    if (raw) {
      const parsed = registerSchema.parse(JSON.parse(raw));
      const previousManifestSha256 = parsed.businessManifestSha256;
      if (previousManifestSha256 !== businessManifestSha256) {
        for (const entry of parsed.entries) {
          if (entry.status === "proposed" || entry.status === "approved") {
            const previousStatus = entry.status;
            entry.status = "superseded";
            delete entry.approval;
            await appendWorkspaceFile(root, "PRESERVATION_EXCEPTIONS.jsonl", JSON.stringify({
              at: new Date().toISOString(),
              event: "exception-superseded-by-new-business-baseline",
              id: entry.id,
              previousStatus,
              previousBusinessManifestSha256: entry.businessManifestSha256,
              newBusinessManifestSha256: businessManifestSha256,
              reason: "A new business extraction generated a different baseline; prior exception approval is not reusable.",
            }) + "\n");
          }
        }
      }
      parsed.generatedAt = new Date().toISOString();
      parsed.sourceRevision = sourceRevision;
      parsed.businessManifestSha256 = businessManifestSha256;
      await writeArtifact(root, "PRESERVATION_EXCEPTIONS.json", JSON.stringify(parsed, null, 2) + "\n");
      return;
    }
    const initial = registerSchema.parse({
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      sourceRevision,
      businessManifestSha256,
      entries: [],
    });
    await writeArtifact(root, "PRESERVATION_EXCEPTIONS.json", JSON.stringify(initial, null, 2) + "\n");
  });
}

export async function proposePreservationException(
  root: string,
  input: {
    claimId: string;
    phase: Phase;
    changeKind: ChangeKind;
    currentBehavior: string;
    proposedBehavior: string;
    rationale: string;
    evidencePaths: string[];
    riskIds?: string[];
    uncertaintyIds?: string[];
    actor: string;
  },
): Promise<PreservationException> {
  if (!input.actor.trim() || input.rationale.trim().length < 10 ||
      input.currentBehavior.trim().length < 10 || input.proposedBehavior.trim().length < 10) {
    throw new Error("保真例外必须提供 actor、当前行为、拟议行为和至少 10 个字符的理由。");
  }
  if (!input.evidencePaths.length) throw new Error("保真例外至少需要一个可复查证据文件。");
  if (input.phase === "phase-a" && input.changeKind === "replatform") {
    throw new Error("Phase A 不允许 re-platform；请在 Phase B 建立独立计划和 ADR。");
  }
  let created!: PreservationException;
  await withWorkspaceLock(root, async () => {
    const register = await loadRegister(root);
    const manifestRaw = (await readArtifact(root, "BUSINESS_ARTIFACTS.json"))!;
    const evidence = await Promise.all([...new Set(input.evidencePaths)].map(async (path) => ({
      path,
      sha256: sha256(await readEvidence(root, path)),
    })));
    const id = "EXC-" + sha256(JSON.stringify({
      claimId: input.claimId,
      phase: input.phase,
      changeKind: input.changeKind,
      proposedBehavior: input.proposedBehavior,
      businessManifestSha256: sha256(manifestRaw),
      createdAt: new Date().toISOString(),
      nonce: randomUUID(),
    })).slice(0, 16).toUpperCase();
    created = exceptionEntrySchema.parse({
      id,
      claimId: input.claimId,
      phase: input.phase,
      changeKind: input.changeKind,
      currentBehavior: input.currentBehavior,
      proposedBehavior: input.proposedBehavior,
      rationale: input.rationale,
      evidence,
      riskIds: input.riskIds ?? [],
      uncertaintyIds: input.uncertaintyIds ?? [],
      sourceRevision: register.sourceRevision,
      businessManifestSha256: sha256(manifestRaw),
      createdAt: new Date().toISOString(),
      createdBy: input.actor,
      status: "proposed",
    });
    register.entries.push(created);
    register.generatedAt = new Date().toISOString();
    await writeArtifact(root, "PRESERVATION_EXCEPTIONS.json", JSON.stringify(register, null, 2) + "\n");
    await appendWorkspaceFile(root, "PRESERVATION_EXCEPTIONS.jsonl", JSON.stringify({
      at: created.createdAt, event: "exception-proposed", id, claimId: created.claimId,
      phase: created.phase, changeKind: created.changeKind, actor: created.createdBy,
      proposalSha256: entryDigest(created),
    }) + "\n");
  });
  return created;
}

export async function approvePreservationException(
  root: string, id: string, actor: string, rationale: string,
): Promise<void> {
  if (!actor.trim() || rationale.trim().length < 10) {
    throw new Error("审批保真例外必须提供 actor 和至少 10 个字符的处置理由。");
  }
  await withWorkspaceLock(root, async () => {
    const register = await loadRegister(root);
    const entry = register.entries.find((item) => item.id === id);
    if (!entry) throw new Error("不存在保真例外：" + id);
    if (entry.status !== "proposed") throw new Error("只有 proposed 状态的保真例外可以审批。");
    await verifyExceptionInputs(root, entry, register);
    const approvedAt = new Date().toISOString();
    entry.status = "approved";
    entry.approval = {
      actor, rationale, approvedAt,
      approvedEntrySha256: entryDigest(entry),
      businessManifestSha256: entry.businessManifestSha256,
    };
    register.generatedAt = approvedAt;
    await writeArtifact(root, "PRESERVATION_EXCEPTIONS.json", JSON.stringify(register, null, 2) + "\n");
    await appendWorkspaceFile(root, "PRESERVATION_EXCEPTIONS.jsonl", JSON.stringify({
      at: approvedAt, event: "exception-approved", id, actor, rationale,
      approvedEntrySha256: entry.approval.approvedEntrySha256,
    }) + "\n");
  });
}

export async function rejectPreservationException(
  root: string, id: string, actor: string, rationale: string,
): Promise<void> {
  if (!actor.trim() || rationale.trim().length < 10) {
    throw new Error("拒绝保真例外必须提供 actor 和至少 10 个字符的理由。");
  }
  await withWorkspaceLock(root, async () => {
    const register = await loadRegister(root);
    const entry = register.entries.find((item) => item.id === id);
    if (!entry) throw new Error("不存在保真例外：" + id);
    if (entry.status !== "proposed") throw new Error("只有 proposed 状态的保真例外可以拒绝。");
    entry.status = "rejected";
    register.generatedAt = new Date().toISOString();
    await writeArtifact(root, "PRESERVATION_EXCEPTIONS.json", JSON.stringify(register, null, 2) + "\n");
    await appendWorkspaceFile(root, "PRESERVATION_EXCEPTIONS.jsonl", JSON.stringify({
      at: register.generatedAt, event: "exception-rejected", id, actor, rationale,
    }) + "\n");
  });
}

export async function assertPreservationExceptionsSettled(root: string): Promise<void> {
  const register = await loadRegister(root);
  for (const entry of register.entries) {
    if (entry.status === "proposed") {
      throw new Error("保真例外 " + entry.id + " 尚未审批或拒绝，阻断业务审批 / 转换。");
    }
    if (entry.status === "approved") {
      if (!entry.approval || entry.approval.businessManifestSha256 !== entry.businessManifestSha256 ||
          entry.approval.approvedEntrySha256 !== entryDigest(entry)) {
        throw new Error("保真例外 " + entry.id + " 的审批绑定无效。");
      }
      await verifyExceptionInputs(root, entry, register);
    }
  }
}
