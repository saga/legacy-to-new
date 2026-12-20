import { createHash } from "node:crypto";
import { readArtifact, writeArtifact } from "../storage/artifacts.js";

type JsonRecord = Record<string, unknown>;
type AuditStatus = "open" | "investigating" | "accepted" | "mitigating" | "resolved";

interface AuditHistoryEntry {
  at: string;
  event: string;
  actor?: string;
  rationale?: string;
  fromStatus?: AuditStatus;
  toStatus?: AuditStatus;
  evidenceFingerprint?: string;
}

interface AuditEntry extends JsonRecord {
  id: string;
  status: AuditStatus;
  evidenceFingerprint: string;
  history: AuditHistoryEntry[];
  disposition: string;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function record(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : {};
}

function array(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.map(record) : [];
}

function stableId(prefix: string, value: unknown): string {
  return prefix + "-" + sha256(JSON.stringify(value)).slice(0, 20);
}

function evidenceFingerprint(value: unknown): string {
  return sha256(JSON.stringify(value));
}

function preserveEntry(
  candidate: Omit<AuditEntry, "history" | "status" | "disposition" | "evidenceFingerprint">,
  previous: AuditEntry | undefined,
): AuditEntry {
  const fingerprint = evidenceFingerprint(candidate);
  const history = previous?.history ? [...previous.history] : [];
  if (previous && previous.evidenceFingerprint !== fingerprint) {
    history.push({
      at: new Date().toISOString(),
      event: "evidence-refreshed",
      fromStatus: previous.status,
      evidenceFingerprint: fingerprint,
    });
  }
  return {
    ...candidate,
    status: previous?.status ?? "open",
    disposition: previous?.disposition ?? "unreviewed",
    ...(previous?.owner ? { owner: previous.owner } : {}),
    ...(previous?.decision ? { decision: previous.decision } : {}),
    ...(previous?.decisionBy ? { decisionBy: previous.decisionBy } : {}),
    ...(previous?.decisionAt ? { decisionAt: previous.decisionAt } : {}),
    evidenceFingerprint: fingerprint,
    history,
  };
}

async function readRegister(root: string, name: string): Promise<Map<string, AuditEntry>> {
  const raw = await readArtifact(root, name);
  if (!raw) return new Map();
  try {
    const parsed = record(JSON.parse(raw));
    const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
    return new Map(entries.map((item) => {
      const entry = record(item) as AuditEntry;
      return [entry.id, entry];
    }).filter(([id]) => typeof id === "string"));
  } catch {
    throw new Error(name + " 不是有效 JSON；为防止覆盖人工审核记录，拒绝重新生成。");
  }
}

export interface BehaviorAuditRegisterResult {
  risks: number;
  uncertainties: number;
  riskPath: string;
  uncertaintyPath: string;
}

export async function refreshBehaviorAuditRegisters(root: string): Promise<BehaviorAuditRegisterResult> {
  const [traceRaw, manifestRaw] = await Promise.all([
    readArtifact(root, "BUSINESS_TRACEABILITY.json"),
    readArtifact(root, "BUSINESS_ARTIFACTS.json"),
  ]);
  if (!traceRaw || !manifestRaw) {
    throw new Error("生成风险和不确定性登记前，必须先生成 BUSINESS_TRACEABILITY.json 与 BUSINESS_ARTIFACTS.json。");
  }
  const trace = record(JSON.parse(traceRaw));
  const manifest = record(JSON.parse(manifestRaw));
  const coverage = record(manifest.coverage);
  const items = array(trace.businessItems);
  const sourceFiles = array(trace.sourceFiles);
  const previousRisks = await readRegister(root, "RISK_REGISTER.json");
  const previousUnknowns = await readRegister(root, "UNCERTAINTY_REGISTER.json");
  const generatedAt = new Date().toISOString();
  const sourceRevision = typeof manifest.sourceRevision === "string" ? manifest.sourceRevision : "unknown";
  const analysisFingerprint = typeof manifest.analysisFingerprint === "string" ? manifest.analysisFingerprint : "unknown";

  const risks: AuditEntry[] = [];
  const addRisk = (
    category: string, title: string, description: string, severity: "critical" | "high" | "medium" | "low",
    evidence: unknown[], relatedBusinessItemIds: string[] = [],
  ): void => {
    const identity = { category, title, evidence: evidence.map((item) => record(item).path ?? item), relatedBusinessItemIds };
    const id = stableId("risk", identity);
    risks.push(preserveEntry({
      id, category, title, description, severity,
      evidence, relatedBusinessItemIds,
      sourceRevision, analysisFingerprint,
    } as Omit<AuditEntry, "history" | "status" | "disposition" | "evidenceFingerprint">, previousRisks.get(id)));
  };

  const uncertainties: AuditEntry[] = [];
  const addUncertainty = (
    category: string, title: string, description: string,
    evidence: unknown[], relatedBusinessItemIds: string[] = [],
  ): void => {
    const identity = { category, title, evidence, relatedBusinessItemIds };
    const id = stableId("uncertainty", identity);
    uncertainties.push(preserveEntry({
      id, category, title, description,
      evidence, relatedBusinessItemIds, sourceRevision, analysisFingerprint,
    } as Omit<AuditEntry, "history" | "status" | "disposition" | "evidenceFingerprint">, previousUnknowns.get(id)));
  };

  const incompleteCoverage = coverage.status === "partial" || trace.inventory === undefined;
  if (incompleteCoverage) {
    addRisk(
      "analysis-coverage",
      "业务反向工程覆盖不完整",
      "业务反向工程输入存在截断、抽样或缺失。未分析内容不能被视为不存在；在覆盖补齐或明确接受前，不应据此批准全系统行为等价结论。",
      "high",
      [{ path: ".legacy-modernization/BUSINESS_ARTIFACTS.json", detail: coverage }],
    );
    addUncertainty(
      "coverage-gap",
      "尚未证明全量业务资产已被分析",
      "当前业务抽取只覆盖 manifest 所列范围；未覆盖文件、程序、作业或语义关系仍属于未知。",
      [{ path: ".legacy-modernization/BUSINESS_ARTIFACTS.json", detail: coverage }],
    );
  }

  for (const item of items) {
    const id = typeof item.id === "string" ? item.id : "unknown-item";
    const kind = typeof item.kind === "string" ? item.kind : "unknown";
    const title = typeof item.title === "string" ? item.title : id;
    const description = typeof item.description === "string" ? item.description : "业务行为描述缺失。";
    const status = typeof item.status === "string" ? item.status : "unknown";
    const refs = Array.isArray(item.sourceRefs) ? item.sourceRefs : [];
    const questions = Array.isArray(item.openQuestions) ? item.openQuestions : [];
    const hasRuntimeEvidence = refs.some((ref) => {
      const evidenceType = record(ref).evidenceType;
      return evidenceType === "runtime" || evidenceType === "test" || evidenceType === "data";
    });

    if (status === "conflict") {
      addRisk("business-evidence-conflict", "业务行为证据冲突：" + title,
        "现有来源之间存在行为描述冲突。保真基线默认保持当前稳定生产行为；在差异证据及授权决策明确前，不允许模型自行选择一方。",
        "high", refs, [id]);
    }
    if (["unknown", "inferred", "conflict"].includes(status) || refs.length === 0) {
      addUncertainty("business-item-" + status, "业务行为尚未确认：" + title,
        description + " 当前分类：" + status + "。该记录是审核对象，不代表系统不存在此行为。",
        refs, [id]);
    }
    for (const question of questions) {
      if (typeof question !== "string" || !question.trim()) continue;
      addUncertainty("open-question", title + "：" + question,
        "业务反向工程提出了未解决问题：" + question,
        refs, [id]);
    }
    if (["rule", "calculation", "process", "state", "job"].includes(kind) && !hasRuntimeEvidence) {
      addRisk("production-baseline-gap", "关键业务行为缺少运行时或测试证据：" + title,
        "该业务行为目前只能由源码、文档或推断支持，尚无 runtime-observed / test-observed / data evidence。源码行为仍应默认保留，但不能声称已完成生产行为基线验证。",
        status === "conflict" ? "high" : "medium", refs, [id]);
    }
  }

  for (const source of sourceFiles) {
    const status = source.mappingStatus;
    if (status !== "unmapped" && status !== "unknown") continue;
    const path = typeof source.path === "string" ? source.path : "unknown-path";
    addRisk("unmapped-source", "源码文件尚未映射到业务行为：" + path,
      "该文件尚未建立可靠的业务功能映射。不得因此认定其没有业务意义；需要继续追踪调用、数据、接口和作业关系。",
      status === "unmapped" ? "medium" : "high",
      [{ path, detail: source.note ?? source.role ?? "mapping unknown" }],
      Array.isArray(source.businessItemIds) ? source.businessItemIds.filter((x): x is string => typeof x === "string") : []);
    addUncertainty("source-purpose-unknown", "源码业务用途未知：" + path,
      "尚未确定该文件所属业务功能、交易、作业或接口边界。",
      [{ path, detail: source.note ?? source.role ?? "mapping unknown" }]);
  }

  const riskDocument = {
    schemaVersion: 1,
    generatedAt,
    sourceRevision,
    analysisFingerprint,
    summary: {
      total: risks.length,
      open: risks.filter((item) => item.status === "open").length,
      criticalOrHigh: risks.filter((item) => item.severity === "critical" || item.severity === "high").length,
    },
    policy: "疑似缺陷、证据缺口和覆盖不足必须记录；不得将风险登记自动解释为缺陷，也不得在保真翻新中静默改变当前稳定生产行为。",
    entries: risks.sort((a, b) => a.id.localeCompare(b.id)),
  };
  const uncertaintyDocument = {
    schemaVersion: 1,
    generatedAt,
    sourceRevision,
    analysisFingerprint,
    summary: {
      total: uncertainties.length,
      open: uncertainties.filter((item) => item.status === "open").length,
    },
    policy: "inferred / unknown / conflict / open-question 表示证据状态，不是模型可以自行补齐的空白；每个关闭或接受决定都必须有责任人和理由。",
    entries: uncertainties.sort((a, b) => a.id.localeCompare(b.id)),
  };

  await writeArtifact(root, "RISK_REGISTER.json", JSON.stringify(riskDocument, null, 2) + "\n");
  await writeArtifact(root, "UNCERTAINTY_REGISTER.json", JSON.stringify(uncertaintyDocument, null, 2) + "\n");
  return {
    risks: risks.length,
    uncertainties: uncertainties.length,
    riskPath: ".legacy-modernization/RISK_REGISTER.json",
    uncertaintyPath: ".legacy-modernization/UNCERTAINTY_REGISTER.json",
  };
}

export async function recordAuditDecision(
  root: string,
  registerKind: "risk" | "uncertainty",
  id: string,
  status: AuditStatus,
  actor: string,
  rationale: string,
): Promise<void> {
  if (!actor.trim() || !rationale.trim()) throw new Error("审计决策必须提供 --actor 和 --comment。");
  const name = registerKind === "risk" ? "RISK_REGISTER.json" : "UNCERTAINTY_REGISTER.json";
  const raw = await readArtifact(root, name);
  if (!raw) throw new Error("审计登记不存在：" + name);
  const document = record(JSON.parse(raw));
  if (!Array.isArray(document.entries)) throw new Error(name + " 缺少 entries。");
  const entries = document.entries.map((value) => record(value) as AuditEntry);
  const entry = entries.find((item) => item.id === id);
  if (!entry) throw new Error(name + " 中不存在 ID：" + id);
  const previous = entry.status;
  entry.status = status;
  entry.decision = rationale;
  entry.decisionBy = actor;
  entry.decisionAt = new Date().toISOString();
  entry.history = [...(entry.history ?? []), {
    at: entry.decisionAt,
    event: "human-disposition",
    actor,
    rationale,
    fromStatus: previous,
    toStatus: status,
    evidenceFingerprint: entry.evidenceFingerprint,
  }];
  document.generatedAt = new Date().toISOString();
  document.entries = entries;
  const open = entries.filter((item) => item.status === "open").length;
  document.summary = { ...record(document.summary), open, total: entries.length };
  await writeArtifact(root, name, JSON.stringify(document, null, 2) + "\n");
}

export async function auditRegisterIds(root: string, kind: "risk" | "uncertainty"): Promise<string[]> {
  const name = kind === "risk" ? "RISK_REGISTER.json" : "UNCERTAINTY_REGISTER.json";
  const raw = await readArtifact(root, name);
  if (!raw) return [];
  const document = record(JSON.parse(raw));
  return array(document.entries).map((item) => item.id).filter((id): id is string => typeof id === "string");
}
