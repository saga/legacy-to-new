import { createHash } from "node:crypto";
import { parseSourceRevision } from "./source-revision.js";
import { lstat, readFile, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, posix, relative, resolve, sep } from "node:path";
import type { AstSnapshot } from "../discovery/ast.js";
import type { CodeEvidenceGraph } from "../discovery/evidence-graph.js";
import type { DiscoverySnapshot, ScannedFile } from "../discovery/scanner.js";
import { assertDiscoveryFresh, redactSensitiveValues } from "../discovery/scanner.js";
import { readArtifact, writeArtifact } from "../storage/artifacts.js";

type Severity = "critical" | "high" | "medium" | "low";
type Confidence = "high" | "medium" | "low";
type Category = "conditional-compilation" | "unreferenced-symbol" | "documentation-drift" |
  "duplicate-source" | "dependency-hotspot" | "shared-data-coupling" | "analysis-coverage";
interface Evidence { path: string; startLine?: number; endLine?: number; detail: string }
export interface LegacyHazardFinding {
  id: string; category: Category; rule: string; severity: Severity; confidence: Confidence;
  status: "candidate"; title: string; description: string; evidence: Evidence[];
  recommendedVerification: string; disposition: "preserve-until-verified";
}
export interface LegacyHazardReport {
  schemaVersion: 1; generatedAt: string; sourceRevision: string; analysisFingerprint: string;
  inputDigests: { discovery: string; ast: string; codeEvidenceGraph: string };
  sourceFileDigests: Record<string, string>;
  coverage: {
    inventoryFiles: number; inspectedTextFiles: number; skippedFiles: number;
    astAnalyzedFiles: number; astUnsupportedFiles: number; compileDatabaseEntries: number;
    compileProfilesBySource: Record<string, number>; cppFilesWithConditionals: number;
    conditionalBlocks: number; configurationDependentBlocks: number; literalDisabledBlocks: number;
    inactiveBuildProfileBlocks: number; contradictoryBlocks: number; documentationFiles: number; documentationLinksChecked: number;
    unparsedSourceFiles: string[];
  };
  summary: { findings: number; byCategory: Record<string, number>; bySeverity: Record<string, number> };
  findings: LegacyHazardFinding[]; limitations: string[];
}
interface Source { file: ScannedFile; text: string; digest: string }
interface Profile { sourcePath: string; definitions: Map<string, string | null> }
const DOC_EXT = new Set([".md", ".mdx", ".rst", ".txt"]);
const CPP_EXT = new Set([".c", ".h", ".cc", ".cpp", ".cxx", ".hpp", ".hh", ".hxx", ".m", ".mm"]);
const SOURCE_EXT = new Set([...CPP_EXT, ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".java", ".kt", ".kts",
  ".scala", ".groovy", ".py", ".go", ".rs", ".cs", ".fs", ".vb", ".php", ".rb", ".swift", ".dart",
  ".cbl", ".cob", ".cobol", ".cpy", ".jcl", ".proc", ".prc", ".asm", ".mac", ".sql", ".ddl", ".dcl",
  ".psb", ".dbd", ".bms", ".csd", ".ctl"]);
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_FINDINGS = 20_000;

function hash(value: string | Uint8Array): string { return createHash("sha256").update(value).digest("hex"); }
function idFor(rule: string, evidence: Evidence[]): string {
  return "hazard-" + hash(rule + "|" + evidence.map((e) =>
    e.path + ":" + (e.startLine ?? 0) + ":" + (e.endLine ?? 0) + ":" + e.detail).join("|")).slice(0, 20);
}
function checkedPath(root: string, path: string): string {
  const absolute = resolve(root, path), rel = relative(root, absolute);
  if (isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep)) throw new Error("审计路径越界：" + path);
  return absolute;
}
async function readSources(rootPath: string, snapshot: DiscoverySnapshot): Promise<{
  sources: Source[]; digests: Record<string, string>; skipped: number;
}> {
  const root = await realpath(resolve(rootPath)), sources: Source[] = [], digests: Record<string, string> = {};
  let skipped = 0;
  for (const file of [...snapshot.files].sort((a, b) => a.path.localeCompare(b.path))) {
    const absolute = checkedPath(root, file.path), info = await lstat(absolute);
    if (info.isSymbolicLink() || !info.isFile()) throw new Error("审计输入不是普通文件：" + file.path);
    const real = await realpath(absolute), rel = relative(root, real);
    if (isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep)) throw new Error("审计真实路径越界：" + file.path);
    if (info.size > MAX_BYTES) { skipped += 1; continue; }
    const bytes = await readFile(absolute), digest = hash(bytes);
    digests[file.path] = digest;
    if (bytes.includes(0)) { skipped += 1; continue; }
    sources.push({ file, text: bytes.toString("utf8"), digest });
  }
  return { sources, digests, skipped };
}
function tokenize(command: string): string[] {
  const tokens: string[] = [];
  for (const match of command.matchAll(/"([^"]*)"|'([^']*)'|([^\s]+)/g)) tokens.push(match[1] ?? match[2] ?? match[3] ?? "");
  return tokens;
}
function parseDefines(args: string[]): Map<string, string | null> {
  const result = new Map<string, string | null>();
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    const define = arg.match(/^(?:-D|\/D)([A-Za-z_]\w*)(?:=(.*))?$/);
    const undef = arg.match(/^(?:-U|\/U)([A-Za-z_]\w*)$/);
    if (define) result.set(define[1]!, define[2] ?? "1");
    else if (undef) result.set(undef[1]!, null);
    else if (["-D", "/D", "-U", "/U"].includes(arg)) {
      const next = args[i + 1] ?? "";
      const parsed = next.match(/^([A-Za-z_]\w*)(?:=(.*))?$/);
      if (parsed && (arg === "-D" || arg === "/D")) result.set(parsed[1]!, parsed[2] ?? "1");
      else if (/^[A-Za-z_]\w*$/.test(next)) result.set(next, null);
      i += 1;
    }
  }
  return result;
}
function compileProfiles(root: string, sources: Source[]): { profiles: Profile[]; entries: number } {
  const db = sources.find((item) => basename(item.file.path).toLowerCase() === "compile_commands.json");
  if (!db) return { profiles: [], entries: 0 };
  try {
    const entries = JSON.parse(db.text) as Array<{ directory?: string; file?: string; command?: string; arguments?: string[] }>;
    if (!Array.isArray(entries)) return { profiles: [], entries: 0 };
    const profiles = entries.flatMap((entry) => {
      if (!entry.file) return [];
      const directory = resolve(root, entry.directory ?? ".");
      const absolute = resolve(directory, entry.file), path = relative(root, absolute).split(sep).join("/");
      if (isAbsolute(path) || path === ".." || path.startsWith("../")) return [];
      return [{ sourcePath: path, definitions: parseDefines(entry.arguments ?? tokenize(entry.command ?? "")) }];
    });
    return { profiles, entries: profiles.length };
  } catch { return { profiles: [], entries: 0 }; }
}
function evaluate(directive: string, expression: string, defines: Map<string, string | null>):
  { value?: boolean; macro?: string; polarity?: boolean } {
  const text = expression.trim();
  if (directive === "if" || directive === "elif") {
    if (/^(0|false)$/i.test(text)) return { value: false };
    if (/^(1|true)$/i.test(text)) return { value: true };
  }
  if (directive === "ifdef" || directive === "ifndef") {
    const macro = text.match(/^([A-Za-z_]\w*)$/)?.[1];
    if (!macro) return {};
    const polarity = directive === "ifdef";
    if (!defines.has(macro)) return { macro, polarity };
    const defined = defines.get(macro) !== null;
    return { value: polarity ? defined : !defined, macro, polarity };
  }
  if (directive === "if" || directive === "elif") {
    const defined = text.match(/^(!\s*)?defined\s*\(?\s*([A-Za-z_]\w*)\s*\)?$/);
    if (defined) {
      const macro = defined[2]!, polarity = !defined[1];
      if (!defines.has(macro)) return { macro, polarity };
      const isDefined = defines.get(macro) !== null;
      return { value: polarity ? isDefined : !isDefined, macro, polarity };
    }
    const simple = text.match(/^([A-Za-z_]\w*)$/);
    if (simple) {
      const macro = simple[1]!;
      if (!defines.has(macro)) return { macro, polarity: true };
      const value = defines.get(macro);
      return { value: value !== null && value !== "0", macro, polarity: true };
    }
  }
  return {};
}
interface Frame {
  expression: string; start: number; bodyStart: number; condition?: boolean;
  macro?: string; polarity?: boolean; parentImpossible: boolean; branchTaken: boolean;
  inactive: boolean; configurationDependent: boolean;
  rule: "literal-disabled-branch" | "inactive-build-profile-branch" | "contradictory-macro-branch" | undefined;
}
function scanConditionals(source: Source, profiles: Profile[]): {
  findings: LegacyHazardFinding[]; blocks: number; configBlocks: number;
} {
  const lines = source.text.split(/\r?\n/), matching = profiles.filter((p) => p.sourcePath === source.file.path);
  const configs = matching.length ? matching.map((p) => p.definitions) : [new Map<string, string | null>()];
  const merged = new Map<string, { rule: string; start: number; end: number; condition: string; profiles: number }>();
  const configBranches = new Map<string, { start: number; end: number; condition: string; profiles: number }>();
  let configBlocks = 0;
  for (const defines of configs) {
    const stack: Frame[] = [];
    const finish = (frame: Frame, end: number): void => {
      if (end < frame.bodyStart) return;
      if (frame.inactive) {
        const key = [frame.rule, frame.start, frame.bodyStart, end, frame.expression].join("|");
        const item = merged.get(key) ?? { rule: frame.rule ?? "literal-disabled-branch",
          start: frame.bodyStart, end, condition: frame.expression, profiles: 0 };
        item.profiles += 1;
        merged.set(key, item);
      } else if (frame.configurationDependent) {
        const key = [frame.start, frame.bodyStart, end, frame.expression].join("|");
        const item = configBranches.get(key) ?? { start: frame.bodyStart, end, condition: frame.expression, profiles: 0 };
        item.profiles += 1;
        configBranches.set(key, item);
      }
    };
    for (let i = 0; i < lines.length; i += 1) {
      const lineNo = i + 1, m = (lines[i] ?? "").match(/^\s*#\s*(if|ifdef|ifndef|elif|else|endif)\b\s*(.*)$/);
      if (!m) continue;
      const directive = m[1]!, expression = m[2] ?? "";
      if (["if", "ifdef", "ifndef"].includes(directive)) {
        const result = evaluate(directive, expression, defines);
        const parentImpossible = stack.some((f) => f.inactive &&
          (f.rule === "literal-disabled-branch" || f.rule === "contradictory-macro-branch"));
        const contradiction = result.macro && result.polarity !== undefined &&
          stack.some((f) => f.macro === result.macro && f.polarity !== undefined && f.polarity !== result.polarity);
        const literal = directive === "if" && result.value === false;
        const inactiveInProfile = directive !== "if" && result.value === false;
        const inactive = parentImpossible || Boolean(contradiction) || literal || inactiveInProfile;
        const rule = parentImpossible ? undefined : contradiction ? "contradictory-macro-branch" :
          inactiveInProfile ? "inactive-build-profile-branch" :
          literal ? "literal-disabled-branch" : undefined;
        stack.push({ expression, start: lineNo, bodyStart: lineNo + 1,
          ...(result.value !== undefined ? { condition: result.value } : {}),
          ...(result.macro ? { macro: result.macro } : {}),
          ...(result.polarity !== undefined ? { polarity: result.polarity } : {}),
          parentImpossible, branchTaken: result.value === true, inactive,
          configurationDependent: result.value === undefined && Boolean(result.macro), rule });
        if (result.value === undefined && result.macro) configBlocks += 1;
        continue;
      }
      const frame = stack.at(-1);
      if (!frame) continue;
      if (directive === "elif" || directive === "else") {
        finish(frame, lineNo - 1);
        let next: boolean | undefined;
        if (directive === "else") {
          if (frame.condition !== undefined) next = !frame.branchTaken;
        } else {
          const result = evaluate("elif", expression, defines);
          if (frame.branchTaken) next = false;
          else if (result.value !== undefined) next = result.value;
        }
        const result = directive === "elif" ? evaluate("elif", expression, defines) : {};
        const contradiction = result.macro && result.polarity !== undefined &&
          stack.slice(0, -1).some((f) => f.macro === result.macro && f.polarity !== undefined && f.polarity !== result.polarity);
        frame.expression = directive === "else" ? "else of " + frame.expression : expression;
        frame.bodyStart = lineNo + 1;
        frame.inactive = frame.parentImpossible || Boolean(contradiction) || next === false;
        frame.rule = frame.parentImpossible ? undefined : contradiction ? "contradictory-macro-branch" :
          next === false ? "inactive-build-profile-branch" : undefined;
        if (next === true) frame.branchTaken = true;
        continue;
      }
      finish(frame, lineNo - 1); stack.pop();
    }
    while (stack.length) finish(stack.pop()!, lines.length);
  }
  const findings: LegacyHazardFinding[] = [...merged.values()].map((item) => {
    const evidence = [{ path: source.file.path, startLine: item.start, endLine: item.end,
      detail: "预处理条件：" + item.condition + "；在 " + item.profiles + "/" + configs.length + " 个已知构建配置中该分支不生效。" }];
    const rule = item.rule as "literal-disabled-branch" | "inactive-build-profile-branch" | "contradictory-macro-branch";
    return {
      id: idFor(rule, evidence), category: "conditional-compilation", rule,
      severity: rule === "contradictory-macro-branch" ? "medium" : "low",
      confidence: "high", status: "candidate",
      title: rule === "contradictory-macro-branch" ? "宏条件互斥的分支"
        : rule === "inactive-build-profile-branch" ? "当前收集的编译配置排除的分支" : "字面值关闭的预处理分支",
      description: rule === "contradictory-macro-branch"
        ? "嵌套宏条件在逻辑上互斥。先确认宏展开、包含顺序和构建变体；该区域可能是历史遗留代码，也可能是有意保留的防护代码。"
        : rule === "inactive-build-profile-branch"
          ? "该分支在本次 compile_commands 所代表的构建配置中未被启用。它可能在其他平台、客户或产品配置中生效，不能据此认定为全局死代码。"
          : "该分支在源文件当前写法中被字面值条件关闭；这不能证明同一逻辑没有在其他文件、生成步骤或源码版本中实现。",
      evidence,
      recommendedVerification: "使用所有受支持的 compile_commands / build profiles 重新预处理，并检查宏生成、链接、代码生成和运行时注册路径；未经确认不得删除。",
      disposition: "preserve-until-verified",
    };
  });
  for (const item of configBranches.values()) {
    const evidence = [{
      path: source.file.path, startLine: item.start, endLine: item.end,
      detail: "条件宏：" + item.condition + "；当前可用构建配置未能确定此分支是否启用。",
    }];
    findings.push({
      id: idFor("configuration-dependent-branch", evidence),
      category: "conditional-compilation", rule: "configuration-dependent-branch",
      severity: "low", confidence: "high", status: "candidate",
      title: "依赖构建宏或配置的代码分支：" + item.condition,
      description: "该区域的编译结果取决于构建宏或目标配置。没有 compile_commands 或完整配置矩阵时，不应判断它是 dead code；同一仓库可能为不同产品、客户、平台或版本启用不同分支。",
      evidence,
      recommendedVerification: "为所有受支持的平台、客户配置、产品 feature、Debug/Release 和版本组合收集 compile_commands / 预处理结果，并检查部署和运行时 feature 设置。",
      disposition: "preserve-until-verified",
    });
  }
  return { findings, blocks: (source.text.match(/^\s*#\s*(?:if|ifdef|ifndef)\b/gm) ?? []).length, configBlocks };
}
function isComment(line: string, ext: string): boolean {
  const value = line.trim();
  if (!value) return false;
  if ([".cbl", ".cob", ".cobol", ".cpy"].includes(ext)) return value.startsWith("*>") || /^\s{6}\*/.test(line);
  if ([".jcl", ".proc", ".prc"].includes(ext)) return value.startsWith("//*");
  if ([".py", ".sh", ".bash", ".ps1", ".rb", ".r", ".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf"].includes(ext)) {
    return value.startsWith("#") && !/^#\s*(if|ifdef|ifndef|elif|else|endif|define|include|pragma)\b/.test(value);
  }
  if ([".sql", ".ddl", ".dcl"].includes(ext)) return value.startsWith("--") || value.startsWith("/*") || value.startsWith("*");
  return value.startsWith("//") || value.startsWith("/*") || value.startsWith("*");
}
function references(text: string): string[] {
  const tick = String.fromCharCode(96), pattern = new RegExp(tick + "([^" + tick + "]{2,100})" + tick, "g");
  const result = new Set<string>();
  for (const m of text.matchAll(pattern)) {
    const token = (m[1] ?? "").trim();
    if (/^[A-Za-z_][A-Za-z0-9_]*(?:::|\(|$)/.test(token) || /^[A-Z][A-Z0-9_]{2,}$/.test(token) ||
        /^[a-z][A-Za-z0-9]*_[A-Za-z0-9_]+$/.test(token)) {
      result.add(token.replace(/\(.*$/, "").replace(/::.*$/, "").trim());
    }
  }
  return [...result];
}
function links(text: string): string[] {
  const result: string[] = [];
  for (const m of text.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    const raw = (m[1] ?? "").trim().split(/\s+/)[0] ?? "";
    if (raw && !/^(?:[a-z]+:|\/\/|#)/i.test(raw)) result.push(decodeURIComponent(raw.split("#")[0] ?? ""));
  }
  return result;
}
function occurrences(sources: Source[], token: string): number {
  const escaped = token.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
  const pattern = new RegExp("(^|[^A-Za-z0-9_])" + escaped + "($|[^A-Za-z0-9_])", "g");
  let count = 0;
  for (const source of sources.filter((item) => SOURCE_EXT.has(item.file.extension))) {
    const code = source.text.split(/\r?\n/).filter((line) => !isComment(line, source.file.extension)).join("\n");
    pattern.lastIndex = 0;
    count += [...code.matchAll(pattern)].length;
  }
  return count;
}

function countBy(items: string[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const item of items) result[item] = (result[item] ?? 0) + 1;
  return Object.fromEntries(Object.entries(result).sort(([a], [b]) => a.localeCompare(b)));
}
function markdown(report: LegacyHazardReport): string {
  const tick = String.fromCharCode(96), fence = tick.repeat(3);
  const items = report.findings.map((f) => [
    "### " + f.id + " — " + f.title, "",
    "- 类别：" + f.category + " / " + f.rule,
    "- 严重性：" + f.severity + "；置信度：" + f.confidence,
    "- 状态：candidate；处置：preserve-until-verified",
    "- 描述：" + f.description,
    "- 证据：" + f.evidence.map((e) => e.path + (e.startLine ? "#L" + e.startLine +
      (e.endLine && e.endLine !== e.startLine ? "-L" + e.endLine : "") : "") + "（" + e.detail + "）").join("；"),
    "- 建议验证：" + f.recommendedVerification,
  ].join("\n")).join("\n\n");
  return [
    "# 遗留系统风险审计", "",
    "**源码版本：** " + report.sourceRevision,
    "**分析指纹：** " + report.analysisFingerprint,
    "**发现数：** " + report.summary.findings, "",
    "## 覆盖情况", "", fence + "json", JSON.stringify(report.coverage, null, 2), fence, "",
    "## 发现项", "", items || "没有达到当前静态规则阈值的候选项。没有发现不代表不存在死代码、注释漂移或运行时隐藏依赖。",
    "", "## 解释边界", "", ...report.limitations.map((x) => "- " + x), "",
  ].join("\n");
}

export async function analyzeLegacyHazards(
  rootPath: string, snapshot: DiscoverySnapshot, ast: AstSnapshot, codeEvidenceGraph: CodeEvidenceGraph,
): Promise<LegacyHazardReport> {
  await assertDiscoveryFresh(rootPath, snapshot);
  const [discoveryRaw, astRaw, codeGraphRaw, preflight] = await Promise.all([
    readArtifact(rootPath, "discovery.json"), readArtifact(rootPath, "ast.json"),
    readArtifact(rootPath, "code-evidence-graph.json"), readArtifact(rootPath, "PREFLIGHT.md"),
  ]);
  if (!discoveryRaw || !astRaw || !codeGraphRaw) throw new Error("遗留风险审计需要 discovery.json、ast.json 和 code-evidence-graph.json。");
  const storedGraph = JSON.parse(codeGraphRaw) as CodeEvidenceGraph;
  if (hash(JSON.stringify(storedGraph)) !== hash(JSON.stringify(codeEvidenceGraph))) {
    throw new Error("遗留风险审计收到的统一图与工作区证据不一致；请重新执行 discover/semantic。");
  }
  const root = await realpath(resolve(rootPath));
  const { sources, digests, skipped } = await readSources(root, snapshot);
  const inputDigests = {
    discovery: hash(discoveryRaw), ast: hash(astRaw), codeEvidenceGraph: hash(codeGraphRaw),
  };
  const analysisFingerprint = hash(JSON.stringify({ inputDigests, sourceFileDigests: digests }));
  const findings: LegacyHazardFinding[] = [];
  const add = (item: LegacyHazardFinding): void => { if (findings.length < MAX_FINDINGS) findings.push(item); };
  const compile = compileProfiles(root, sources);
  let cppFilesWithConditionals = 0, conditionalBlocks = 0, configurationDependentBlocks = 0;
  let literalDisabledBlocks = 0, inactiveBuildProfileBlocks = 0, contradictoryBlocks = 0;
  for (const source of sources.filter((s) => CPP_EXT.has(s.file.extension))) {
    if (/^\s*#\s*(?:if|ifdef|ifndef)\b/m.test(source.text)) cppFilesWithConditionals += 1;
    const result = scanConditionals(source, compile.profiles);
    conditionalBlocks += result.blocks;
    literalDisabledBlocks += result.findings.filter((f) => f.rule === "literal-disabled-branch").length;
    inactiveBuildProfileBlocks += result.findings.filter((f) => f.rule === "inactive-build-profile-branch").length;
    contradictoryBlocks += result.findings.filter((f) => f.rule === "contradictory-macro-branch").length;
    configurationDependentBlocks += result.configBlocks;
    result.findings.forEach(add);
  }

  const callNames = new Set(ast.files.flatMap((f) => f.calls.map((call) => call.callee)));
  for (const parsed of ast.files) {
    const source = sources.find((s) => s.file.path === parsed.path);
    if (!source || parsed.status !== "parsed" || !CPP_EXT.has(source.file.extension)) continue;
    for (const symbol of parsed.symbols) {
      if (!["function", "method"].includes(symbol.kind)) continue;
      const prefix = source.text.split(/\r?\n/).slice(Math.max(0, symbol.startLine - 6), symbol.startLine).join("\n");
      if (!/\bstatic\b/.test(prefix) || callNames.has(symbol.name) || occurrences(sources, symbol.name) > 1) continue;
      const evidence = [{ path: parsed.path, startLine: symbol.startLine, endLine: symbol.endLine,
        detail: "Tree-sitter 提取到内部链接函数定义；扫描文本只出现定义位置，调用图未发现调用点。" }];
      add({
        id: idFor("unreferenced-internal-symbol", evidence), category: "unreferenced-symbol",
        rule: "unreferenced-internal-symbol", severity: "low", confidence: "low", status: "candidate",
        title: "未发现引用的内部 C/C++ 函数：" + symbol.qualifiedName,
        description: "这是静态候选，不是可删除结论。函数可能由宏、函数指针、汇编、链接脚本、插件注册、生成代码或外部工具调用；Tree-sitter 调用提取不等同于编译器完整引用关系。",
        evidence,
        recommendedVerification: "使用完整 compile_commands 执行 Clang AST / 引用分析，检查函数指针、宏展开、链接符号、导出表、注册表、插件和运行时覆盖；确认所有构建变体后再决定是否移除。",
        disposition: "preserve-until-verified",
      });
    }
  }

  const codeNodeById = new Map(codeEvidenceGraph.nodes.map((node) => [node.id, node]));
  const filePathByNodeId = new Map(codeEvidenceGraph.nodes
    .filter((node) => node.kind === "file")
    .map((node) => [node.id, node.source?.path ?? node.name]));
  const staticallyImportedFiles = new Set<string>();
  for (const edge of codeEvidenceGraph.edges) {
    if (edge.type !== "imports") continue;
    const targetPath = filePathByNodeId.get(edge.target);
    if (targetPath) staticallyImportedFiles.add(targetPath);
  }
  const recognizedEntryPoints = new Set(snapshot.entryPoints);
  for (const parsed of ast.files) {
    if (parsed.status !== "parsed" || parsed.symbols.length === 0) continue;
    if (staticallyImportedFiles.has(parsed.path) || recognizedEntryPoints.has(parsed.path)) continue;
    const fileName = basename(parsed.path).toLowerCase();
    if (/^(?:main|index|app|server|cli|startup|bootstrap|program|entry|launcher)\./.test(fileName)) continue;
    if (!SOURCE_EXT.has(parsed.path.slice(parsed.path.lastIndexOf(".")))) continue;
    const evidence = [{
      path: parsed.path,
      detail: "AST 中包含 " + parsed.symbols.length + " 个定义；统一图未发现入向 imports 关系，扫描器也未将其识别为入口。",
    }];
    add({
      id: idFor("unreferenced-module-candidate", evidence), category: "unreferenced-symbol",
      rule: "unreferenced-module-candidate", severity: "low", confidence: "low", status: "candidate",
      title: "未发现静态导入方的模块：" + parsed.path,
      description: "没有静态导入边不能证明模块无用。它可能由 OS 命令、作业调度器、JCL、插件/反射、动态加载、服务注册、链接脚本或其他仓库启动。只把它列为核验对象，不可据此删除。",
      evidence,
      recommendedVerification: "检查 build/package/deployment manifest、可执行入口、JCL 与外部 Scheduler、服务注册、插件目录、链接器输入、跨仓库调用和生产进程清单；确认所有受支持部署后再判断。",
      disposition: "preserve-until-verified",
    });
  }

  const pathSet = new Set(snapshot.files.map((f) => f.path.replace(/\\/g, "/")));
  const docs = sources.filter((s) => DOC_EXT.has(s.file.extension));
  const macros = new Set<string>();
  for (const source of sources.filter((s) => CPP_EXT.has(s.file.extension))) {
    for (const m of source.text.matchAll(/^\s*#\s*define\s+([A-Za-z_]\w*)/gm)) macros.add(m[1]!);
  }
  const known = new Set([...macros, ...ast.files.flatMap((f) => f.symbols.flatMap((s) => [s.name, s.qualifiedName]))]);
  const refs = new Map<string, Array<{ path: string; line: number; token: string }>>();
  let documentationLinksChecked = 0;
  for (const doc of docs) {
    const lines = doc.text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      for (const target of links(lines[i] ?? "")) {
        documentationLinksChecked += 1;
        const normalized = posix.normalize(posix.join(posix.dirname(doc.file.path), target)).replace(/^\.\//, "");
        if (!pathSet.has(normalized)) {
          const evidence = [{ path: doc.file.path, startLine: i + 1, detail: "Markdown 本地链接目标未出现在当前清单：" + target }];
          add({
            id: idFor("broken-document-link", evidence), category: "documentation-drift",
            rule: "broken-document-link", severity: "low", confidence: "medium", status: "candidate",
            title: "文档链接可能已失效：" + target,
            description: "文档引用的仓库内路径未出现在当前清单中；它可能已移动、被扫描排除，或由外部工具生成。",
            evidence, recommendedVerification: "确认目标是否被重命名、由文档站点生成、位于子模块或扫描排除目录；修复链接或标记外部来源。",
            disposition: "preserve-until-verified",
          });
        }
      }
      for (const token of references(lines[i] ?? "")) {
        const current = refs.get(token) ?? []; current.push({ path: doc.file.path, line: i + 1, token }); refs.set(token, current);
      }
    }
  }
  for (const source of sources.filter((s) => SOURCE_EXT.has(s.file.extension))) {
    const lines = source.text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? "";
      if (!isComment(line, source.file.extension)) continue;
      for (const token of references(line)) {
        const current = refs.get(token) ?? []; current.push({ path: source.file.path, line: i + 1, token }); refs.set(token, current);
      }
      const marker = line.match(/\b(TODO|FIXME|XXX|HACK|DEPRECATED|REMOVE[- ]AFTER)\b/i);
      if (marker) {
        const evidence = [{ path: source.file.path, startLine: i + 1, detail: redactSensitiveValues(line.trim().slice(0, 240)) }];
        add({
          id: idFor("maintenance-marker", evidence), category: "documentation-drift",
          rule: "maintenance-marker", severity: /FIXME|XXX/i.test(marker[1]!) ? "medium" : "low",
          confidence: "high", status: "candidate", title: "源码注释包含待处理标记：" + marker[1]!.toUpperCase(),
          description: "标记可能已经过期，也可能仍然是有效的待办或兼容性说明；不等于已确认缺陷。",
          evidence, recommendedVerification: "检查关联 Issue、代码提交和当前运行行为；如仍有效，补充负责人、条件和到期/复核日期。",
          disposition: "preserve-until-verified",
        });
      }
    }
  }
  for (const [token, found] of refs) {
    if (known.has(token) || token.includes("/") || token.includes(".") || found.length > 30 || occurrences(sources, token) > 0) continue;
    const evidence = found.slice(0, 6).map((item) => ({
      path: item.path, startLine: item.line,
      detail: "文档/注释以代码格式引用 " + item.token + "，但扫描源码文本和已解析符号中没有找到。",
    }));
    add({
      id: idFor("stale-code-reference", evidence), category: "documentation-drift",
      rule: "stale-code-reference", severity: "low", confidence: "low", status: "candidate",
      title: "文档或注释中的代码标识符可能已过期：" + token,
      description: "该标识符只在注释或文档的代码格式文本中出现。也可能是外部系统符号、生成代码、未扫描模块或解析器不支持的语言。",
      evidence, recommendedVerification: "搜索完整多仓库、生成代码、配置和链接符号；用当前源码、编译输出和业务负责人确认语义，再修订注释或文档。",
      disposition: "preserve-until-verified",
    });
  }

  const duplicateGroups = new Map<string, Source[]>();
  for (const source of sources.filter((s) => SOURCE_EXT.has(s.file.extension))) {
    const group = duplicateGroups.get(source.digest) ?? []; group.push(source); duplicateGroups.set(source.digest, group);
  }
  for (const [digest, group] of duplicateGroups) {
    if (group.length < 2) continue;
    const evidence = group.map((s) => ({ path: s.file.path, detail: "文件内容 SHA-256 完全相同：" + digest }));
    add({
      id: idFor("identical-source-files", evidence), category: "duplicate-source",
      rule: "identical-source-files", severity: "low", confidence: "high", status: "candidate",
      title: "发现内容完全相同的源码文件（" + group.length + " 份）",
      description: "它们可能是复制副本、构建变体、厂商交付副本或有意保留的兼容版本；不能仅凭内容相同就删除。",
      evidence, recommendedVerification: "检查构建清单、部署包、include 搜索路径、作业引用和版本/所有权；确认没有被不同程序或构建条件使用。",
      disposition: "preserve-until-verified",
    });
  }

  const nodeMap = codeNodeById;
  const incoming = new Map<string, Set<string>>(), outgoing = new Map<string, Set<string>>();
  for (const edge of codeEvidenceGraph.edges) {
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) continue;
    const a = incoming.get(edge.target) ?? new Set<string>(); a.add(edge.source); incoming.set(edge.target, a);
    const b = outgoing.get(edge.source) ?? new Set<string>(); b.add(edge.target); outgoing.set(edge.source, b);
  }
  const hotspots = codeEvidenceGraph.nodes
    .filter((node) => ["program", "service", "file", "symbol", "job"].includes(node.kind))
    .map((node) => ({ node, degree: (incoming.get(node.id)?.size ?? 0) + (outgoing.get(node.id)?.size ?? 0) }))
    .filter((item) => item.degree >= 12).sort((left, right) => right.degree - left.degree).slice(0, 30);
  for (const item of hotspots) {
    const sourcePath = item.node.source?.path ?? ".legacy-modernization/code-evidence-graph.json";
    const evidence = [{
      path: sourcePath,
      ...(item.node.source?.line ? { startLine: item.node.source.line } : {}),
      ...(item.node.source?.endLine ? { endLine: item.node.source.endLine } : {}),
      detail: "统一证据图中关联 " + item.degree + " 个不同邻接节点；来源和解析状态保存在关系 provenance 中，并非完整耦合度证明。",
    }];
    add({
      id: idFor("dependency-hotspot", evidence), category: "dependency-hotspot",
      rule: "high-degree-node", severity: "low", confidence: "medium", status: "candidate",
      title: "依赖图中的高连接度节点：" + item.node.name,
      description: "该节点可能是共享服务、公共数据访问层、主程序或被过度复用的模块；需要优先做影响分析，而不是直接拆分。",
      evidence, recommendedVerification: "核对统一图 provenance、编译器/LSP 调用图、运行时轨迹、批处理调度、部署依赖和调用方清单。",
      disposition: "preserve-until-verified",
    });
  }
  const tableUsers = new Map<string, Set<string>>();
  for (const edge of codeEvidenceGraph.edges) {
    if (!["reads_data", "writes_data"].includes(edge.type)) continue;
    const from = nodeMap.get(edge.source), to = nodeMap.get(edge.target);
    if (to?.kind !== "table" || !from) continue;
    const users = tableUsers.get(to.id) ?? new Set<string>(); users.add(from.id); tableUsers.set(to.id, users);
  }
  for (const [tableId, users] of tableUsers) {
    if (users.size < 2) continue;
    const table = nodeMap.get(tableId)!;
    const sourcePath = table.source?.path ?? ".legacy-modernization/code-evidence-graph.json";
    const evidence = [{
      path: sourcePath,
      ...(table.source?.line ? { startLine: table.source.line } : {}),
      ...(table.source?.endLine ? { endLine: table.source.endLine } : {}),
      detail: "至少 " + users.size + " 个不同程序/服务节点通过统一证据图读写该数据表；具体证据等级见关系 provenance。",
    }];
    add({
      id: idFor("shared-data-table", evidence), category: "shared-data-coupling",
      rule: "shared-table-access", severity: "medium", confidence: "medium", status: "candidate",
      title: "存在多个读写方的共享数据表：" + table.name,
      description: "多个程序或服务直接访问同一张表可能形成隐式数据契约、部署耦合和业务规则旁路。关系来源可能包含静态候选。",
      evidence, recommendedVerification: "从 DB catalog、授权记录、SQL/程序清单和运行时审计确认真实读写方；明确数据所有者、事务边界、约束、触发器及下游消费者。",
      disposition: "preserve-until-verified",
    });
  }

  const parsedPaths = new Set(ast.files.map((f) => f.path));
  const unparsed = snapshot.files.filter((f) => SOURCE_EXT.has(f.extension) && !parsedPaths.has(f.path)).map((f) => f.path);
  if (snapshot.truncated || ast.coverage?.status !== "complete" || unparsed.length > 0) {
    const evidence = [{ path: ".legacy-modernization/discovery.json",
      detail: "inventoryTruncated=" + snapshot.truncated + "；AST=" + (ast.coverage?.status ?? "unknown") + "；未解析源码=" + unparsed.length }];
    add({
      id: idFor("analysis-coverage-gap", evidence), category: "analysis-coverage",
      rule: "incomplete-static-coverage", severity: "high", confidence: "high", status: "candidate",
      title: "静态分析覆盖不完整",
      description: "未扫描、解析器不支持、解析失败或抽样文件仍可能包含入口、宏分支、运行时注册和业务规则。不能把缺少静态关系解释为 dead code。",
      evidence, recommendedVerification: "补充语言解析器、编译器/LSP索引、主机程序/Copybook/JCL/调度器证据，以及跨仓库/生成代码清单。",
      disposition: "preserve-until-verified",
    });
  }

  const sorted = findings.sort((a, b) => a.category.localeCompare(b.category) ||
    a.evidence[0]!.path.localeCompare(b.evidence[0]!.path) ||
    (a.evidence[0]!.startLine ?? 0) - (b.evidence[0]!.startLine ?? 0) || a.id.localeCompare(b.id));
  const report: LegacyHazardReport = {
    schemaVersion: 1, generatedAt: new Date().toISOString(),
    sourceRevision: parseSourceRevision(preflight), analysisFingerprint, inputDigests, sourceFileDigests: digests,
    coverage: {
      inventoryFiles: snapshot.totalFiles, inspectedTextFiles: sources.length, skippedFiles: skipped,
      astAnalyzedFiles: ast.analyzedFiles, astUnsupportedFiles: ast.coverage?.unsupportedFiles ?? ast.unsupportedExtensions.length,
      compileDatabaseEntries: compile.entries,
      compileProfilesBySource: Object.fromEntries([...new Set(compile.profiles.map((p) => p.sourcePath))].sort()
        .map((path) => [path, compile.profiles.filter((p) => p.sourcePath === path).length])),
      cppFilesWithConditionals, conditionalBlocks, configurationDependentBlocks,
      literalDisabledBlocks, inactiveBuildProfileBlocks, contradictoryBlocks, documentationFiles: docs.length,
      documentationLinksChecked, unparsedSourceFiles: unparsed,
    },
    summary: { findings: sorted.length, byCategory: countBy(sorted.map((f) => f.category)),
      bySeverity: countBy(sorted.map((f) => f.severity)) },
    findings: sorted,
    limitations: [
      "所有发现都是审核候选；局部确定的语法事实不等于代码已被证明为 dead code 或文档已被证明错误。",
      "当前仅读取仓库内文件和可选 compile_commands.json；外部调度器、链接脚本、宏生成器、插件注册、反射、汇编、跨仓库和生产配置可能改变可达性。",
      "compile_commands 只代表收集到的构建命令，不自动代表所有平台、客户配置、发行版本和编译选项。",
      "AST 调用提取是语法级信息；没有完整 C++ 名称解析、宏展开和链接引用信息。未发现调用不等于没有调用。",
      "自然语言注释/文档的语义一致性无法由正则或标识符匹配证明；当前主要检查失效链接、代码格式引用和 TODO/FIXME 标记。",
      "数据精度、编码、排序、时区、事务语义、重试/幂等、批处理时间窗口、恢复流程和安全配置仍需专门证据。",
      "不执行仓库代码、构建脚本、编译器或测试；编译器和运行时证据仅从已导入 artifacts 读取。",
    ],
  };
  await assertDiscoveryFresh(rootPath, snapshot);
  await writeArtifact(rootPath, "LEGACY_HAZARDS.json", JSON.stringify(report, null, 2) + "\n");
  await writeArtifact(rootPath, "LEGACY_HAZARDS.md", markdown(report));
  return report;
}

export async function verifyLegacyHazards(rootPath: string): Promise<LegacyHazardReport> {
  const root = resolve(rootPath);
  const [reportRaw, discoveryRaw, astRaw, codeGraphRaw] = await Promise.all([
    readArtifact(root, "LEGACY_HAZARDS.json"), readArtifact(root, "discovery.json"),
    readArtifact(root, "ast.json"), readArtifact(root, "code-evidence-graph.json"),
  ]);
  if (!reportRaw || !discoveryRaw || !astRaw || !codeGraphRaw) throw new Error("缺少 LEGACY_HAZARDS.json 或其输入证据；必须重新执行 business。");
  const report = JSON.parse(reportRaw) as LegacyHazardReport;
  const inputs = { discovery: hash(discoveryRaw), ast: hash(astRaw), codeEvidenceGraph: hash(codeGraphRaw) };
  if (JSON.stringify(inputs) !== JSON.stringify(report.inputDigests)) {
    throw new Error("遗留风险审计的 discovery / AST / 统一代码证据图已变化；必须重新执行 business。");
  }
  const snapshot = JSON.parse(discoveryRaw) as DiscoverySnapshot;
  await assertDiscoveryFresh(root, snapshot);
  const { digests } = await readSources(root, snapshot);
  if (JSON.stringify(digests) !== JSON.stringify(report.sourceFileDigests)) {
    throw new Error("遗留风险审计输入源码哈希已变化；必须重新执行 business 并重新审核。");
  }
  if (hash(JSON.stringify({ inputDigests: inputs, sourceFileDigests: digests })) !== report.analysisFingerprint) {
    throw new Error("遗留风险审计分析指纹无效；必须重新执行 business。");
  }
  return report;
}
