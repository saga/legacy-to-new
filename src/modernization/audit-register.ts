import { createHash } from "node:crypto";
import { appendWorkspaceFile, readArtifact, writeArtifact } from "../storage/artifacts.js";
import { withWorkspaceLock } from "../storage/workspace-lock.js";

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

type AuditEntryCandidate = { id: string } & JsonRecord;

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
  candidate: AuditEntryCandidate,
  previous: AuditEntry | undefined,
): AuditEntry {
  const fingerprint = evidenceFingerprint(candidate);
  const history = previous?.history ? [...previous.history] : [];
  const evidenceChanged = Boolean(previous && previous.evidenceFingerprint !== fingerprint);
  if (evidenceChanged) {
    history.push({
      at: new Date().toISOString(),
      event: "evidence-refreshed; previous-disposition-invalidated",
      fromStatus: previous!.status,
      toStatus: "open",
      evidenceFingerprint: fingerprint,
    });
  }
  return {
    ...candidate,
    status: evidenceChanged ? "open" : previous?.status ?? "open",
    disposition: evidenceChanged ? "unreviewed" : previous?.disposition ?? "unreviewed",
    ...(previous?.owner ? { owner: previous.owner } : {}),
    ...(!evidenceChanged && previous?.decision ? { decision: previous.decision } : {}),
    ...(!evidenceChanged && previous?.decisionBy ? { decisionBy: previous.decisionBy } : {}),
    ...(!evidenceChanged && previous?.decisionAt ? { decisionAt: previous.decisionAt } : {}),
    sourceNoLongerDetected: false,
    evidenceFingerprint: fingerprint,
    history,
  } as AuditEntry;
}

async function readRegister(root: string, name: string): Promise<Map<string, AuditEntry>> {
  const raw = await readArtifact(root, name);
  if (!raw) return new Map();
  try {
    const parsed = record(JSON.parse(raw));
    const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
    const result = new Map<string, AuditEntry>();
    for (const item of entries) {
      const entry = record(item) as AuditEntry;
      if (typeof entry.id === "string") result.set(entry.id, entry);
    }
    return result;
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
  const [traceRaw, manifestRaw, phaseAComparisonRaw, phaseBComparisonRaw, hazardsRaw] = await Promise.all([
    readArtifact(root, "BUSINESS_TRACEABILITY.json"),
    readArtifact(root, "BUSINESS_ARTIFACTS.json"),
    readArtifact(root, "BEHAVIOR_COMPARISON_PHASE_A.json"),
    readArtifact(root, "BEHAVIOR_COMPARISON_PHASE_B.json"),
    readArtifact(root, "LEGACY_HAZARDS.json"),
  ]);
  if (!traceRaw || !manifestRaw) {
    throw new Error("生成风险和不确定性登记前，必须先生成 BUSINESS_TRACEABILITY.json 与 BUSINESS_ARTIFACTS.json。");
  }
  const trace = record(JSON.parse(traceRaw));
  const manifest = record(JSON.parse(manifestRaw));
  const coverage = record(manifest.coverage);
  const items = array(trace.businessItems);
  const sourceFiles = array(trace.sourceFiles);
  const previousRiskRaw = await readArtifact(root, "RISK_REGISTER.json");
  const previousRiskDocument = previousRiskRaw ? record(JSON.parse(previousRiskRaw)) : {};
  const archivedRiskEntries = array(previousRiskDocument.archivedEntries);
  const previousRisks = await readRegister(root, "RISK_REGISTER.json");
  // 旧版本为每条 Claim 建立的 production-baseline-gap 风险改为模块级聚合。
  // 原记录连同历史、责任人和原处置状态进入 archivedEntries，不静默删除。
  const legacyBaselineGapEntries = [...previousRisks.values()]
    .filter((entry) => entry.category === "production-baseline-gap");
  for (const entry of legacyBaselineGapEntries) previousRisks.delete(entry.id);
  const previousUnknowns = await readRegister(root, "UNCERTAINTY_REGISTER.json");
  const generatedAt = new Date().toISOString();
  const sourceRevision = typeof manifest.sourceRevision === "string" ? manifest.sourceRevision : "unknown";
  const analysisFingerprint = typeof manifest.analysisFingerprint === "string" ? manifest.analysisFingerprint : "unknown";

  const risks: AuditEntry[] = [];
  const addRisk = (
    category: string, title: string, description: string, severity: "critical" | "high" | "medium" | "low",
    evidence: unknown[], relatedBusinessItemIds: string[] = [],
  ): void => {
    const paths = evidence.map((item) => record(item).path ?? item).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    const identity = {
      category,
      relatedBusinessItemIds: [...relatedBusinessItemIds].sort(),
      paths,
      title: relatedBusinessItemIds.length ? undefined : title,
    };
    const id = stableId("risk", identity);
    risks.push(preserveEntry({
      id, category, title, description, severity,
      evidence, relatedBusinessItemIds,
      sourceRevision, analysisFingerprint,
    } as AuditEntryCandidate, previousRisks.get(id)));
  };

  const uncertainties: AuditEntry[] = [];
  const addUncertainty = (
    category: string, title: string, description: string,
    evidence: unknown[], relatedBusinessItemIds: string[] = [],
  ): void => {
    const paths = evidence.map((item) => record(item).path ?? item).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    const identity = {
      category,
      relatedBusinessItemIds: [...relatedBusinessItemIds].sort(),
      paths,
      title: category === "open-question" || relatedBusinessItemIds.length === 0 ? title : undefined,
    };
    const id = stableId("uncertainty", identity);
    uncertainties.push(preserveEntry({
      id, category, title, description,
      evidence, relatedBusinessItemIds, sourceRevision, analysisFingerprint,
    } as AuditEntryCandidate, previousUnknowns.get(id)));
  };

  const incompleteCoverage = coverage.status === "partial" ||
    coverage.inventoryTruncated === true || trace.inventory === undefined;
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

  const baselineGapsByModule = new Map<string, Array<{ id: string; title: string; refs: JsonRecord[] }>>();
  const moduleKeyForEvidencePath = (path: string): string => {
    const parts = path.split("/").filter(Boolean);
    return parts.length > 1 ? parts.slice(0, 2).join("/") : parts[0] ?? "(unmapped)";
  };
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
      const firstPath = typeof record(refs[0]).path === "string"
        ? String(record(refs[0]).path) : "(unmapped)";
      const moduleKey = moduleKeyForEvidencePath(firstPath);
      const group = baselineGapsByModule.get(moduleKey) ?? [];
      group.push({
        id,
        title,
        refs: refs.map(record),
      });
      baselineGapsByModule.set(moduleKey, group);
    }
  }

  // 缺少运行时/测试证据属于覆盖缺口，按模块形成一个可追踪风险，避免每条 Claim 产生重复风险。
  for (const [moduleKey, group] of [...baselineGapsByModule].sort(([a], [b]) => a.localeCompare(b))) {
    const relatedIds = group.map((item) => item.id).sort();
    const sourcePaths = [...new Set(group.flatMap((item) =>
      item.refs.map((ref) => ref.path).filter((path): path is string => typeof path === "string")))].sort();
    addRisk(
      "production-baseline-gap-module",
      "模块关键业务行为缺少运行时或测试证据：" + moduleKey,
      "本模块有 " + group.length + " 条 rule / calculation / process / state / job Claim 目前只能由源码、文档或推断支持，尚无 runtime-observed / test-observed / data evidence。源码行为仍应默认保留；该记录表示模块级基线覆盖缺口，不代表每条 Claim 都是独立缺陷。具体 Claim ID 保存在 relatedBusinessItemIds。",
      "medium",
      [{
        path: moduleKey,
        module: moduleKey,
        claimCount: group.length,
        sourcePaths: sourcePaths.slice(0, 100),
        omittedSourcePaths: Math.max(0, sourcePaths.length - 100),
      }],
      relatedIds,
    );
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

  const functionExtraction = record(trace.businessFunctionExtraction);
  for (const unit of array(functionExtraction.units)) {
    if (unit.status !== "skipped-large") continue;
    const id = typeof unit.id === "string" ? unit.id : "unknown-unit";
    const path = typeof unit.path === "string" ? unit.path : "unknown-path";
    const title = "Business Function 超长、尚未提取：" + id;
    const evidence = [{
      path, unitId: id, symbol: unit.symbol, startLine: unit.startLine, endLine: unit.endLine,
      artifact: ".legacy-modernization/BUSINESS_FUNCTIONS.json",
    }];
    addRisk("business-function-skipped-large", title,
      "该函数或模块单元超过单次输入上限，当前没有完成业务语义提取。不得将其解释为没有业务行为；需要拆分、补充专项证据或明确接受覆盖缺口。",
      "high", evidence);
    addUncertainty("business-function-skipped-large", title,
      "Business Function " + id + " 的内容超过抽取上限，业务语义仍未知；需要进一步分析。",
      evidence);
  }

  for (const unit of array(functionExtraction.removedUnits)) {
    const id = typeof unit.id === "string" ? unit.id : "unknown-unit";
    const path = typeof unit.path === "string" ? unit.path : "unknown-path";
    const reason = typeof unit.reason === "string" ? unit.reason : "当前版本未找到此前的单元标识。";
    const title = "Business Function 删除或重命名候选：" + id;
    const evidence = [{
      path, unitId: id, symbol: unit.symbol,
      artifact: ".legacy-modernization/BUSINESS_FUNCTIONS.json",
      reason,
    }];
    addRisk("business-function-removed-candidate", title,
      reason + " 这只是跨版本单元差异，不代表代码已被证明为 dead code；必须检查重命名、入口、动态调用、外部调度和数据副作用。",
      "high", evidence);
    addUncertainty("business-function-removed-candidate", title,
      "此前存在的 Business Function " + id + " 在当前分析中未匹配到。尚未确认是删除、重命名、扫描范围变化还是 AST 识别差异。",
      evidence);
  }

  for (const unit of array(functionExtraction.unresolvedPreviousUnits)) {
    const id = typeof unit.id === "string" ? unit.id : "unknown-unit";
    const path = typeof unit.path === "string" ? unit.path : "unknown-path";
    const reason = typeof unit.reason === "string" ? unit.reason : "当前 AST 无法确认该单元状态。";
    const title = "Business Function 历史单元未解析：" + id;
    const evidence = [{
      path, unitId: id, symbol: unit.symbol,
      artifact: ".legacy-modernization/BUSINESS_FUNCTIONS.json",
      reason,
    }];
    addRisk("business-function-unresolved-previous", title,
      reason + " 在 AST 恢复完整之前，不能判断该业务行为是否仍存在。",
      "high", evidence);
    addUncertainty("business-function-unresolved-previous", title,
      "历史 Business Function " + id + " 当前无法解析；它不能被视为已删除或没有业务含义。",
      evidence);
  }

  if (hazardsRaw) {
    let report: JsonRecord;
    try { report = record(JSON.parse(hazardsRaw)); }
    catch { throw new Error("LEGACY_HAZARDS.json 不是有效 JSON；拒绝跳过遗留风险发现。"); }
    for (const item of array(report.findings)) {
      const category = typeof item.category === "string" ? item.category : "legacy-hazard";
      const title = typeof item.title === "string" ? item.title : String(item.id ?? "Legacy hazard");
      const severityValue = String(item.severity ?? "low").toLowerCase();
      const severity = ["critical", "high", "medium", "low"].includes(severityValue)
        ? severityValue as "critical" | "high" | "medium" | "low" : "low";
      const evidence = Array.isArray(item.evidence) ? item.evidence : [];
      const riskCategory = "legacy-" + category;
      addRisk(riskCategory, title,
        (typeof item.description === "string" ? item.description : "静态审计发现需要人工核验的遗留风险。") +
        " 该条目仍是 candidate，不能据此删除代码或改变行为。建议验证：" +
        String(item.recommendedVerification ?? "补充构建、链接及运行时证据。"),
        severity, evidence);
      addUncertainty("legacy-hazard", "遗留风险待确认：" + title,
        "静态审计发现 " + category + " / " + String(item.rule ?? "unknown") +
        "。该结果是候选而非已确认事实；需检查动态调用、配置变体、生成代码、部署和运行时证据。",
        evidence);
    }
  }

  for (const [phase, raw] of [["phase-a", phaseAComparisonRaw], ["phase-b", phaseBComparisonRaw]] as const) {
    if (!raw) continue;
    let comparison: JsonRecord;
    try { comparison = record(JSON.parse(raw)); }
    catch { throw new Error("行为比较报告不是有效 JSON；拒绝忽略已有审核证据。"); }
    for (const item of array(comparison.cases)) {
      const status = item.status;
      if (status !== "changed" && status !== "missing" && status !== "added" && status !== "unknown") continue;
      const scenarioId = typeof item.scenarioId === "string" ? item.scenarioId : "unknown-scenario";
      const caseId = typeof item.caseId === "string" ? item.caseId : "unknown-case";
      const severity = status === "added" ? "medium" : "high";
      const evidence = [{
        path: ".legacy-modernization/BEHAVIOR_COMPARISON_" + (phase === "phase-a" ? "PHASE_A" : "PHASE_B") + ".json",
        scenarioId, caseId, comparisonStatus: status,
        baselineRunId: comparison.baselineRunId, candidateRunId: comparison.candidateRunId,
      }];
      addRisk("behavior-differential", phase.toUpperCase() + " 行为差异：" + scenarioId + "/" + caseId,
        "旧/新运行记录在固定输入和数据集下存在 " + status + " 差异。该差异必须由业务负责人确认是否属于缺陷、允许的保真例外或证据缺口；不能自动批准。",
        severity, evidence);
      addUncertainty("behavior-differential", phase.toUpperCase() + " 行为差异待确认：" + scenarioId + "/" + caseId,
        "比较器发现 " + status + " 状态；当前尚未完成业务归因和授权处置。",
        evidence);
    }
  }

  // 旧条目不能因为新一轮模型未再次提及就自动消失或被视为已解决。
  const retainUndetected = (
    current: AuditEntry[],
    previous: Map<string, AuditEntry>,
  ): AuditEntry[] => {
    const ids = new Set(current.map((item) => item.id));
    for (const [id, old] of previous) {
      if (ids.has(id)) continue;
      const alreadyRecorded = old.lastNotDetectedAnalysisFingerprint === analysisFingerprint;
      current.push({
        ...old,
        sourceNoLongerDetected: true,
        lastNotDetectedAnalysisFingerprint: analysisFingerprint,
        history: alreadyRecorded ? [...(old.history ?? [])] : [...(old.history ?? []), {
          at: generatedAt,
          event: "not-reproduced-by-current-analysis; requires-human-verification",
          fromStatus: old.status,
          evidenceFingerprint: old.evidenceFingerprint,
        }],
      });
    }
    return current;
  };
  retainUndetected(risks, previousRisks);
  retainUndetected(uncertainties, previousUnknowns);

  const newlyArchivedRiskEntries = legacyBaselineGapEntries.map((entry) => ({
    ...entry,
    archivedAt: generatedAt,
    archiveReason: "由逐 Claim 的重复运行时证据缺口改为模块级聚合；原始状态、责任人、决定和 history 均保留。",
    history: [...(entry.history ?? []), {
      at: generatedAt,
      event: "reclassified-into-module-level-production-baseline-gap",
      fromStatus: entry.status,
      evidenceFingerprint: entry.evidenceFingerprint,
    }],
  }));
  const archivedById = new Map<string, JsonRecord>();
  for (const entry of [...archivedRiskEntries, ...newlyArchivedRiskEntries]) {
    if (typeof entry.id === "string") archivedById.set(entry.id, entry);
  }
  if (newlyArchivedRiskEntries.length) {
    await appendWorkspaceFile(root, "AUDIT_TRAIL.jsonl", newlyArchivedRiskEntries.map((entry) =>
      JSON.stringify({
        timestamp: generatedAt,
        event: "risk-reclassified-to-module-level-aggregation",
        register: "RISK_REGISTER.json",
        entryId: entry.id,
        previousStatus: entry.status,
        archiveReason: entry.archiveReason,
      })).join("\n") + "\n");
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
      archivedByAggregation: archivedById.size,
    },
    policy: "疑似缺陷、证据缺口和覆盖不足必须记录；同类运行时基线缺口按模块聚合，原逐 Claim 记录保存在 archivedEntries；不得将风险登记自动解释为缺陷，也不得在保真翻新中静默改变当前稳定生产行为。",
    entries: risks.sort((a, b) => a.id.localeCompare(b.id)),
    archivedEntries: [...archivedById.values()].sort((a, b) => String(a.id).localeCompare(String(b.id))),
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

export async function assertHighRiskDisposition(root: string): Promise<void> {
  const raw = await readArtifact(root, "RISK_REGISTER.json");
  if (!raw) throw new Error("缺少 RISK_REGISTER.json；必须先完成业务反向工程和风险登记。");
  const document = record(JSON.parse(raw));
  const unresolved = array(document.entries).filter((entry) => {
    const severity = String(entry.severity ?? "").toLowerCase();
    const status = String(entry.status ?? "open");
    return (severity === "critical" || severity === "high") &&
      !["accepted", "mitigating", "resolved"].includes(status);
  });
  if (unresolved.length) {
    throw new Error("仍有 " + unresolved.length + " 项 critical/high 风险没有责任人处置。请先使用 decision risk <ID> accepted|mitigating|resolved <仓库> --actor <审阅人> --comment <理由>，再审批业务理解。未处置：" +
      unresolved.map((entry) => String(entry.id) + " (" + String(entry.title ?? "") + ")").join("；"));
  }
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
  await withWorkspaceLock(root, async () => {
    const name = registerKind === "risk" ? "RISK_REGISTER.json" : "UNCERTAINTY_REGISTER.json";
    const raw = await readArtifact(root, name);
    if (!raw) throw new Error("审计登记不存在：" + name);
    const beforeDigest = sha256(raw);
    const document = record(JSON.parse(raw));
    if (!Array.isArray(document.entries)) throw new Error(name + " 缺少 entries。");
    const entries = document.entries.map((value) => record(value) as AuditEntry);
    const entry = entries.find((item) => item.id === id);
    if (!entry) throw new Error(name + " 中不存在 ID：" + id);
    const previous = entry.status;
    const decisionAt = new Date().toISOString();
    entry.status = status;
    entry.disposition = status === "accepted" ? "accepted" : status === "resolved" ? "resolved" : status;
    entry.decision = rationale;
    entry.decisionBy = actor;
    entry.decisionAt = decisionAt;
    entry.sourceNoLongerDetected = false;
    entry.history = [...(entry.history ?? []), {
      at: decisionAt,
      event: "human-disposition",
      actor,
      rationale,
      fromStatus: previous,
      toStatus: status,
      evidenceFingerprint: entry.evidenceFingerprint,
    }];
    document.generatedAt = decisionAt;
    document.entries = entries;
    const open = entries.filter((item) => item.status === "open").length;
    document.summary = {
      ...record(document.summary),
      open,
      total: entries.length,
      criticalOrHigh: entries.filter((item) => item.severity === "critical" || item.severity === "high").length,
    };
    await appendWorkspaceFile(root, "AUDIT_TRAIL.jsonl", JSON.stringify({
      timestamp: decisionAt,
      event: "human-audit-disposition",
      register: name,
      entryId: id,
      fromStatus: previous,
      toStatus: status,
      actor,
      rationale,
      previousRegisterSha256: beforeDigest,
    }) + "\n");
    await writeArtifact(root, name, JSON.stringify(document, null, 2) + "\n");
  });
}

export async function recordAuditDecisions(
  root: string,
  registerKind: "risk" | "uncertainty",
  ids: string[],
  status: AuditStatus,
  actor: string,
  rationale: string,
): Promise<void> {
  const uniqueIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
  if (!actor.trim() || !rationale.trim()) throw new Error("审计决策必须提供 --actor 和 --comment。");
  if (!uniqueIds.length || uniqueIds.length > 500) {
    throw new Error("批量审计决策必须提供 1 到 500 个不同的 ID。");
  }
  if (!["open", "investigating", "accepted", "mitigating", "resolved"].includes(status)) {
    throw new Error("审计决策状态无效。");
  }
  await withWorkspaceLock(root, async () => {
    const name = registerKind === "risk" ? "RISK_REGISTER.json" : "UNCERTAINTY_REGISTER.json";
    const raw = await readArtifact(root, name);
    if (!raw) throw new Error("审计登记不存在：" + name);
    const beforeDigest = sha256(raw);
    const document = record(JSON.parse(raw));
    if (!Array.isArray(document.entries)) throw new Error(name + " 缺少 entries。");
    const entries = document.entries.map((value) => record(value) as AuditEntry);
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    const missing = uniqueIds.filter((id) => !byId.has(id));
    if (missing.length) {
      throw new Error(name + " 中不存在以下 ID；本次没有修改任何记录：" + missing.join(", "));
    }
    const decisionAt = new Date().toISOString();
    const events: JsonRecord[] = [];
    for (const id of uniqueIds) {
      const entry = byId.get(id)!;
      const previous = entry.status;
      entry.status = status;
      entry.disposition = status === "accepted" ? "accepted" : status === "resolved" ? "resolved" : status;
      entry.decision = rationale;
      entry.decisionBy = actor;
      entry.decisionAt = decisionAt;
      entry.sourceNoLongerDetected = false;
      entry.history = [...(entry.history ?? []), {
        at: decisionAt,
        event: "human-batch-disposition",
        actor,
        rationale,
        fromStatus: previous,
        toStatus: status,
        evidenceFingerprint: entry.evidenceFingerprint,
      }];
      events.push({
        timestamp: decisionAt,
        event: "human-audit-batch-disposition",
        register: name,
        entryId: id,
        fromStatus: previous,
        toStatus: status,
        actor,
        rationale,
        batchSize: uniqueIds.length,
        previousRegisterSha256: beforeDigest,
      });
    }
    document.generatedAt = decisionAt;
    document.entries = entries;
    document.summary = {
      ...record(document.summary),
      open: entries.filter((entry) => entry.status === "open").length,
      total: entries.length,
      criticalOrHigh: entries.filter((entry) => entry.severity === "critical" || entry.severity === "high").length,
    };
    await appendWorkspaceFile(root, "AUDIT_TRAIL.jsonl", events.map((event) => JSON.stringify(event)).join("\n") + "\n");
    await writeArtifact(root, name, JSON.stringify(document, null, 2) + "\n");
  });
}

export async function auditRegisterIds(root: string, kind: "risk" | "uncertainty"): Promise<string[]> {
  const name = kind === "risk" ? "RISK_REGISTER.json" : "UNCERTAINTY_REGISTER.json";
  const raw = await readArtifact(root, name);
  if (!raw) return [];
  const document = record(JSON.parse(raw));
  return array(document.entries).map((item) => item.id).filter((id): id is string => typeof id === "string");
}
