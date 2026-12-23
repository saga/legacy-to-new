import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { getAvailableQueries, getWasmPath } from "tree-sitter-wasm";
import { Language, Parser, Query, type Node as SyntaxNode } from "web-tree-sitter";
import { getLanguageAdapter, languageAdapterRegistry } from "../languages/registry.js";
import type { DiscoverySnapshot, ScannedFile } from "./scanner.js";

export interface AstSymbol {
  name: string;
  kind: string;
  qualifiedName: string;
  startLine: number;
  endLine: number;
}
export type AstModuleBindingKind = "named" | "default" | "namespace" | "star";

export interface AstModuleBinding {
  kind: AstModuleBindingKind;
  importedName: string;
  localName: string;
  exportedName?: string;
}

export interface AstImport {
  specifier: string;
  kind: string;
  line: number;
  /** JavaScript / TypeScript / Python 的模块绑定；空数组表示副作用导入。 */
  bindings?: AstModuleBinding[];
  /** Python 导入语句是否直接位于模块顶层；函数体和条件块中的导入不参与模块导出。 */
  topLevel?: boolean;
}

export interface AstExportBinding {
  localName: string;
  exportedName: string;
  kind: "named" | "default";
  line: number;
}
export interface AstCall {
  callee: string;
  owner?: string;
  line: number;
}
export interface AstFileResult {
  path: string;
  parser: "tree-sitter";
  language: string;
  status: "parsed" | "syntax_error" | "parser_error";
  symbols: AstSymbol[];
  imports: AstImport[];
  exports?: AstExportBinding[];
  calls: AstCall[];
  diagnostics: string[];
}
export interface AstCoverage {
  status: "complete" | "partial";
  discoveredSourceFiles: number;
  supportedSourceFiles: number;
  analyzedFiles: number;
  parsedFiles: number;
  unsupportedFiles: number;
  unsupportedByExtension: Record<string, number>;
  syntaxErrorFiles: number;
  parserErrorFiles: number;
  truncatedFiles: number;
}
export interface AstSnapshot {
  schemaVersion: 1;
  generatedAt: string;
  generator: "tree-sitter-wasm";
  candidateFiles: number;
  analyzedFiles: number;
  parsedFiles: number;
  truncated: boolean;
  parserCounts: Record<string, number>;
  unsupportedExtensions: string[];
  coverage?: AstCoverage;
  files: AstFileResult[];
}

const SOURCE_EXTENSIONS = new Set(languageAdapterRegistry.extensions());
// JCL、BMS、CSD、IMS 控制文件等尚无独立语法；COBOL 仅在自有 WASM 语法资产缺失时回退到未解析清单。
// 清点阶段仍会记录这些文本，避免把 0 分片误判为没有源码。
const UNPARSED_SOURCE_EXTENSIONS = new Set([
  ".cbl", ".cob", ".cobol", ".cpy", ".jcl", ".proc", ".prc",
  ".bms", ".csd", ".ddl", ".dcl", ".psb", ".dbd", ".ctl",
  ".asm", ".mac", ".ca7", ".controlm", ".awk",
  ".cc", ".cpp", ".cxx", ".hpp", ".hh", ".hxx", ".ipp", ".tpp", ".inl", ".cppm", ".ixx",
]);

const COBOL_WASM_PATH = resolve(import.meta.dirname, "../../src/parsers/cobol/tree-sitter-cobol.wasm");
const COBOL_TAGS_PATH = resolve(import.meta.dirname, "../../src/parsers/cobol/queries/tags.scm");
const CPP_WASM_PATH = resolve(import.meta.dirname, "../../src/parsers/cpp/tree-sitter-cpp.wasm");
const CPP_TAGS_PATH = resolve(import.meta.dirname, "../../src/parsers/cpp/queries/tags.scm");

export function isAstSourceFile(file: ScannedFile): boolean {
  const adapter = getLanguageAdapter(file.extension);
  if (!adapter || !SOURCE_EXTENSIONS.has(file.extension)) return false;
  if (adapter.requiresLocalGrammarAsset && !existsSync(COBOL_WASM_PATH)) return false;
  return hasGrammar(adapter.treeSitterGrammar);
}

export interface UnparsedSourceSummary {
  files: number;
  byExtension: Record<string, number>;
  byLanguage: Record<string, number>;
}

/** 汇总已清点但当前 AST 流水线无法解析的源码文件，供 CLI 告警与评估上下文使用。 */
export function summarizeUnparsedSourceFiles(snapshot: DiscoverySnapshot): UnparsedSourceSummary {
  const byExtension: Record<string, number> = {};
  const byLanguage: Record<string, number> = {};
  let files = 0;
  for (const file of snapshot.files) {
    if (isAstSourceFile(file) || !UNPARSED_SOURCE_EXTENSIONS.has(file.extension)) continue;
    files += 1;
    byExtension[file.extension] = (byExtension[file.extension] ?? 0) + 1;
    byLanguage[file.language] = (byLanguage[file.language] ?? 0) + 1;
  }
  const sortCounts = (counts: Record<string, number>): Record<string, number> =>
    Object.fromEntries(Object.entries(counts).sort(([left], [right]) => left.localeCompare(right)));
  return { files, byExtension: sortCounts(byExtension), byLanguage: sortCounts(byLanguage) };
}
const IMPORT_NODE_TYPES: Record<string, Set<string>> = {
  cobol: new Set(["copy_statement"]),
  javascript: new Set(["import_statement", "export_statement"]),
  typescript: new Set(["import_statement", "export_statement"]),
  tsx: new Set(["import_statement", "export_statement"]),
  python: new Set(["import_statement", "import_from_statement"]),
  java: new Set(["import_declaration"]),
  go: new Set(["import_declaration", "import_spec"]),
  rust: new Set(["use_declaration"]),
  c: new Set(["preproc_include"]),
  cpp: new Set(["preproc_include"]),
  c_sharp: new Set(["using_directive"]),
  kotlin: new Set(["import_header"]),
  groovy: new Set(["import_declaration"]),
  scala: new Set(["import_declaration"]),
  swift: new Set(["import_declaration"]),
  php: new Set(["namespace_use_declaration"]),
  ruby: new Set(["call"]),
  dart: new Set(["import_or_export"]),
};
const SCOPE_NODE_TYPES = new Set([
  "class", "class_declaration", "class_definition", "abstract_class_declaration",
  "class_specifier", "struct_item", "enum_item", "interface_declaration",
  "function_definition", "function_declaration", "function_item", "function_expression",
  "generator_function", "generator_function_declaration", "method_definition",
  "method_declaration", "trait_item", "module", "module_definition", "impl_item",
  "type_definition", "type_alias_declaration", "enum_declaration", "namespace_declaration",
  "file_scoped_namespace_declaration", "record_declaration",
]);
const TYPESCRIPT_EXTRA_TAGS = [
  "(function_declaration name: (_) @name) @definition.function",
  "(class_declaration name: (_) @name) @definition.class",
  "(method_definition name: (_) @name) @definition.method",
  "(interface_declaration name: (_) @name) @definition.interface",
  "(type_alias_declaration name: (_) @name) @definition.type",
  "(enum_declaration name: (_) @name) @definition.enum",
  "(call_expression function: (_) @name) @reference.call",
].join("\n");

const MAX_AST_FILES = 2_000;
const MAX_AST_SYMBOLS_PER_FILE = 5_000;
const MAX_AST_CALLS_PER_FILE = 10_000;
const MAX_DIAGNOSTICS_PER_FILE = 100;

interface ParserBundle {
  parser: Parser;
  language: Language;
  query?: Query;
  queryWarning?: string;
}
const parserBundles = new Map<string, Promise<ParserBundle>>();
let parserInitialization: Promise<void> | undefined;

function parserError(file: ScannedFile, language: string, error: unknown): AstFileResult {
  const detail = error instanceof Error ? error.message : String(error);
  return {
    path: file.path,
    parser: "tree-sitter",
    language,
    status: "parser_error",
    symbols: [],
    imports: [],
    calls: [],
    diagnostics: [detail.slice(0, 1_000)],
  };
}

function hasGrammar(language: string): boolean {
  if (language === "cobol") return existsSync(COBOL_WASM_PATH);
  if (language === "cpp") return existsSync(CPP_WASM_PATH);
  try {
    const wasmPath = getWasmPath(language as Parameters<typeof getWasmPath>[0]);
    return existsSync(wasmPath);
  } catch {
    return false;
  }
}

async function getParserBundle(grammar: string): Promise<ParserBundle> {
  const existing = parserBundles.get(grammar);
  if (existing) return existing;

  const pending = (async (): Promise<ParserBundle> => {
    parserInitialization ??= Parser.init();
    await parserInitialization;

    const languagePath = grammar === "cobol"
      ? COBOL_WASM_PATH
      : grammar === "cpp"
        ? CPP_WASM_PATH
        : getWasmPath(grammar as Parameters<typeof getWasmPath>[0]);
    const language = await Language.load(languagePath);
    const parser = new Parser();
    parser.setLanguage(language);

    const availableQueries = grammar === "cobol"
      ? { tags: COBOL_TAGS_PATH }
      : grammar === "cpp"
        ? { tags: CPP_TAGS_PATH }
        : getAvailableQueries(grammar as Parameters<typeof getWasmPath>[0]) as Record<string, string>;
    let querySource = "";
    let queryWarning: string | undefined;
    if (availableQueries.tags) {
      querySource = await readFile(availableQueries.tags, "utf8");
    } else if (grammar !== "typescript" && grammar !== "tsx") {
      queryWarning = "The grammar does not ship tags.scm; the syntax tree is available, but symbol extraction is limited.";
    }
    if (grammar === "typescript" || grammar === "tsx") {
      querySource = [querySource, TYPESCRIPT_EXTRA_TAGS].filter(Boolean).join("\n");
    }

    let query: Query | undefined;
    if (querySource.trim()) {
      try {
        query = new Query(language, querySource);
      } catch (error) {
        queryWarning = "Tree-sitter tags query could not be compiled: " +
          (error instanceof Error ? error.message : String(error));
      }
    }
    return { parser, language, ...(query ? { query } : {}), ...(queryWarning ? { queryWarning } : {}) };
  })();

  parserBundles.set(grammar, pending);
  try {
    return await pending;
  } catch (error) {
    parserBundles.delete(grammar);
    throw error;
  }
}


/** 在已有 C++ Tree-sitter WASM 语法上执行一次 AST 访问，调用方不得在回调外保留节点。 */
export type TreeSitterNode = SyntaxNode;

export async function withCppSyntaxTree<T>(
  source: string,
  visitor: (root: SyntaxNode) => T,
): Promise<T> {
  const bundle = await getParserBundle("cpp");
  const tree = bundle.parser.parse(source);
  if (!tree) throw new Error("C++ Tree-sitter 未返回语法树。");
  try {
    const root = tree.rootNode;
    if (root.hasError) {
      const detail = syntaxDiagnostics(root).slice(0, 12).join("；");
      throw new Error("C++ 源码存在语法错误，停止转换：" + detail);
    }
    return visitor(root);
  } finally {
    tree.delete();
  }
}

function enclosingOwner(node: SyntaxNode, definitionNode: SyntaxNode, includeSelf: boolean): string | undefined {
  const names: string[] = [];
  let current: SyntaxNode | null = includeSelf ? node : definitionNode.parent;
  while (current) {
    if (SCOPE_NODE_TYPES.has(current.type)) {
      const declaredName = current.childForFieldName("name");
      if (declaredName?.text) names.unshift(declaredName.text);
    }
    current = current.parent;
  }
  return names.length ? names.join(".") : undefined;
}

function extractImportSpecifiers(text: string, grammar: string, nodeType: string): string[] {
  const source = text.trim();
  if (!source) return [];

  if (grammar === "cobol") {
    const copy = source.match(/^\s*COPY\s+([A-Za-z0-9-]+)/i);
    return copy?.[1] ? [copy[1]] : [];
  }
  if (grammar === "python") {
    const fromImport = source.match(/^\s*from\s+([.\w]+)\s+import\b/m);
    if (fromImport?.[1]) return [fromImport[1]];
    const plainImport = source.match(/^\s*import\s+([^;\n]+)/m);
    if (!plainImport?.[1]) return [];
    return plainImport[1].split(",").map((item) => item.trim().split(/\s+as\s+/)[0] ?? "")
      .filter(Boolean);
  }
  if (grammar === "rust") {
    const useDeclaration = source.match(/^\s*use\s+([^;]+);?/m);
    return useDeclaration?.[1] ? [useDeclaration[1].trim()] : [];
  }
  if (grammar === "c" || grammar === "cpp") {
    const include = source.match(/^\s*#\s*include\s*[<"]([^>"]+)[>"]/m);
    return include?.[1] ? [include[1]] : [];
  }
  if (grammar === "ruby") {
    if (!/\b(require|require_relative|load)\b/.test(source)) return [];
    const quoted = [...source.matchAll(/["']([^"']+)["']/g)].map((match) => match[1] ?? "").filter((value) => value.length > 0);
    return quoted;
  }
  if (grammar === "javascript" || grammar === "typescript" || grammar === "tsx") {
    const moduleSpecifier = source.match(/\bfrom\s*["']([^"']+)["']|^\s*import\s*["']([^"']+)["']/m);
    const specifier = moduleSpecifier?.[1] ?? moduleSpecifier?.[2];
    return specifier ? [specifier] : [];
  }

  const quoted = [...source.matchAll(/["']([^"']+)["']/g)].map((match) => match[1] ?? "").filter((value) => value.length > 0);
  if (quoted.length) return [...new Set(quoted)];

  const keywordImport = source.match(/^\s*(?:import|using)\s+(?:static\s+)?([^;\n]+)\s*;?/m);
  if (keywordImport?.[1]) return [keywordImport[1].trim()];
  if (nodeType === "import_declaration") {
    const javaLike = source.match(/^\s*import\s+(?:static\s+)?([^;\n]+)/m);
    if (javaLike?.[1]) return [javaLike[1].trim()];
  }
  return [];
}


function namedBindingEntries(
  body: string,
  reExport: boolean,
): AstModuleBinding[] {
  return body.split(",").flatMap((raw) => {
    const entry = raw.trim().replace(/^type\s+/, "");
    if (!entry) return [];
    const parts = entry.split(/\s+as\s+/);
    const importedName = (parts[0] ?? "").trim();
    const localOrExportedName = (parts[1] ?? parts[0] ?? "").trim();
    if (!/^[A-Za-z_$][\w$]*$/.test(importedName) ||
        !/^[A-Za-z_$][\w$]*$/.test(localOrExportedName)) return [];
    return [{
      kind: importedName === "default" ? "default" as const : "named" as const,
      importedName,
      localName: reExport ? importedName : localOrExportedName,
      ...(reExport ? { exportedName: localOrExportedName } : {}),
    }];
  });
}

function parseModuleBindings(source: string, nodeType: string): AstModuleBinding[] | undefined {
  if (nodeType !== "import_statement" && nodeType !== "export_statement") return undefined;
  const modulePattern = /\bfrom\s*["']([^"']+)["']\s*;?\s*$/;
  if (nodeType === "import_statement") {
    const match = /^\s*import\s+(?:type\s+)?([\s\S]*?)\s+from\s*["'][^"']+["']\s*;?\s*$/.exec(source);
    if (!match) return modulePattern.test(source) || /^\s*import\s*["']/.test(source) ? [] : undefined;
    const clause = (match[1] ?? "").trim();
    const bindings: AstModuleBinding[] = [];
    const braceStart = clause.indexOf("{");
    const braceEnd = clause.lastIndexOf("}");
    const namespace = /^\*\s+as\s+([A-Za-z_$][\w$]*)$/.exec(clause);
    if (namespace?.[1]) {
      bindings.push({ kind: "namespace", importedName: "*", localName: namespace[1] });
      return bindings;
    }
    const defaultPrefix = braceStart >= 0 ? clause.slice(0, braceStart).replace(/,$/, "").trim()
      : clause.includes("*") ? clause.slice(0, clause.indexOf("*")).replace(/,$/, "").trim() : clause;
    if (defaultPrefix && /^[A-Za-z_$][\w$]*$/.test(defaultPrefix)) {
      bindings.push({ kind: "default", importedName: "default", localName: defaultPrefix });
    }
    if (braceStart >= 0 && braceEnd > braceStart) {
      bindings.push(...namedBindingEntries(clause.slice(braceStart + 1, braceEnd), false));
    } else {
      const namespaceTail = clause.slice(clause.indexOf("*"));
      const namespaceMatch = /^\*\s+as\s+([A-Za-z_$][\w$]*)$/.exec(namespaceTail);
      if (namespaceMatch?.[1] && !bindings.length) {
        bindings.push({ kind: "namespace", importedName: "*", localName: namespaceMatch[1] });
      }
    }
    return bindings;
  }

  const match = /^\s*export\s+(?:type\s+)?([\s\S]*?)\s+from\s*["'][^"']+["']\s*;?\s*$/.exec(source);
  if (!match) return undefined;
  const clause = (match[1] ?? "").trim();
  const namespace = /^\*\s+as\s+([A-Za-z_$][\w$]*)$/.exec(clause);
  if (namespace?.[1]) {
    return [{ kind: "namespace", importedName: "*", localName: "*", exportedName: namespace[1] }];
  }
  if (clause === "*") {
    return [{ kind: "star", importedName: "*", localName: "*" }];
  }
  const braceStart = clause.indexOf("{");
  const braceEnd = clause.lastIndexOf("}");
  if (braceStart >= 0 && braceEnd > braceStart) {
    return namedBindingEntries(clause.slice(braceStart + 1, braceEnd), true);
  }
  return [];
}

function parseExports(
  root: SyntaxNode,
  grammar: string,
  source: string,
  symbols: AstSymbol[],
  imports: AstImport[] = [],
): AstExportBinding[] {
  if (grammar === "python") {
    const hasAll = /^\s*__all__\s*=/m.test(source);
    const allMatch = /^\s*__all__\s*=\s*(\[[\s\S]*?\]|\([\s\S]*?\))/m.exec(source);
    const topLevelImports = imports.filter((item) => item.topLevel);
    const importedNames = topLevelImports.flatMap((item) => item.bindings ?? [])
      .filter((binding) => binding.kind === "named" && !binding.localName.startsWith("_"))
      .map((binding) => binding.localName);
    const exportedNames = hasAll
      ? [...(allMatch?.[1] ?? "").matchAll(/["']([A-Za-z_]\w*)["']/g)].map((match) => match[1]!)
      : [
          ...symbols.filter((symbol) =>
            symbol.qualifiedName === symbol.name && !symbol.name.startsWith("_"))
            .map((symbol) => symbol.name),
          ...importedNames,
        ];
    const allLine = hasAll
      ? Math.max(1, source.slice(0, source.indexOf("__all__")).split(/\r?\n/).length)
      : 1;
    return [...new Set(exportedNames)].map((name) => {
      const symbol = symbols.find((item) =>
        item.qualifiedName === item.name && item.name === name);
      const imported = topLevelImports.find((item) =>
        item.bindings?.some((binding) => binding.kind === "named" && binding.localName === name));
      return {
        localName: name,
        exportedName: name,
        kind: "named" as const,
        line: symbol?.startLine ?? imported?.line ?? allLine,
      };
    }).sort((left, right) => left.line - right.line || left.exportedName.localeCompare(right.exportedName));
  }
  if (grammar !== "javascript" && grammar !== "typescript" && grammar !== "tsx") return [];
  const exports: AstExportBinding[] = [];
  const seen = new Set<string>();
  const pending: SyntaxNode[] = [root];
  while (pending.length) {
    const node = pending.pop()!;
    if (node.type === "export_statement") {
      const source = node.text.trim();
      const line = node.startPosition.row + 1;
      const hasReExportSource = /\bfrom\s*["'][^"']+["']/.test(source);
      if (!hasReExportSource) {
        const named = /^\s*export\s*\{([\s\S]*?)\}\s*;?\s*$/.exec(source);
        if (named?.[1]) {
          for (const binding of namedBindingEntries(named[1], true)) {
            const value: AstExportBinding = {
              localName: binding.importedName,
              exportedName: binding.exportedName ?? binding.importedName,
              kind: binding.exportedName === "default" ? "default" : "named",
              line,
            };
            const key = [value.localName, value.exportedName, line].join(":");
            if (!seen.has(key)) { seen.add(key); exports.push(value); }
          }
        } else {
          const declaration = /^\s*export\s+(?:(default)\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function|class|interface|type|enum|const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(source);
          if (declaration?.[2]) {
            const isDefault = declaration[1] === "default";
            const value: AstExportBinding = {
              localName: declaration[2],
              exportedName: isDefault ? "default" : declaration[2],
              kind: isDefault ? "default" : "named",
              line,
            };
            const key = [value.localName, value.exportedName, line].join(":");
            if (!seen.has(key)) { seen.add(key); exports.push(value); }
          } else {
            const defaultIdentifier = /^\s*export\s+default\s+([A-Za-z_$][\w$]*)\s*;?\s*$/.exec(source);
            if (defaultIdentifier?.[1]) {
              const value: AstExportBinding = {
                localName: defaultIdentifier[1], exportedName: "default", kind: "default", line,
              };
              const key = [value.localName, value.exportedName, line].join(":");
              if (!seen.has(key)) { seen.add(key); exports.push(value); }
            }
          }
        }
      }
    }
    for (const child of node.children) pending.push(child);
  }
  return exports.sort((left, right) => left.line - right.line ||
    left.exportedName.localeCompare(right.exportedName) || left.localName.localeCompare(right.localName));
}

function addExportedVariableSymbols(
  root: SyntaxNode,
  symbols: AstSymbol[],
  exports: AstExportBinding[],
): AstSymbol[] {
  if (!exports.length) return symbols;
  const exportedNames = new Set(exports.map((item) => item.localName));
  const known = new Set(symbols.map((item) => item.qualifiedName));
  const pending: SyntaxNode[] = [root];
  const result = symbols.map((item) => ({ ...item }));
  while (pending.length) {
    const node = pending.pop()!;
    if (node.type === "variable_declarator") {
      const name = node.childForFieldName("name");
      if (name && exportedNames.has(name.text) && !known.has(name.text) &&
          !enclosingOwner(name, node, false)) {
        known.add(name.text);
        result.push({
          name: name.text,
          kind: "variable",
          qualifiedName: name.text,
          startLine: node.startPosition.row + 1,
          endLine: node.endPosition.row + 1,
        });
      }
    }
    for (const child of node.children) pending.push(child);
  }
  return result.sort((left, right) =>
    left.startLine - right.startLine || left.qualifiedName.localeCompare(right.qualifiedName));
}

function syntaxDiagnostics(root: SyntaxNode): string[] {
  const diagnostics: string[] = [];
  const pending: SyntaxNode[] = [root];
  while (pending.length && diagnostics.length < MAX_DIAGNOSTICS_PER_FILE) {
    const node = pending.pop()!;
    if (node.isError || node.isMissing) {
      diagnostics.push(
        "line " + (node.startPosition.row + 1) + ": " +
        (node.isMissing ? "missing " : "unexpected ") + node.type +
        (node.text ? " (" + node.text.slice(0, 160).replace(/\s+/g, " ") + ")" : ""),
      );
    }
    for (const child of node.children) pending.push(child);
  }
  return diagnostics;
}

function parseTags(
  root: SyntaxNode,
  query: Query | undefined,
): { symbols: AstSymbol[]; calls: AstCall[]; diagnostics: string[] } {
  const symbols: AstSymbol[] = [];
  const calls: AstCall[] = [];
  const diagnostics: string[] = [];
  if (!query) return { symbols, calls, diagnostics };

  try {
    const symbolKeys = new Set<string>();
    const callKeys = new Set<string>();
    for (const match of query.matches(root)) {
      const nameCapture = match.captures.find((capture) => capture.name === "name");
      if (!nameCapture) continue;

      const definitionCapture = match.captures.find((capture) => capture.name.startsWith("definition."));
      if (definitionCapture && symbols.length < MAX_AST_SYMBOLS_PER_FILE) {
        const kind = definitionCapture.name.slice("definition.".length);
        const name = nameCapture.node.text;
        const qualifiedName = [enclosingOwner(nameCapture.node, definitionCapture.node, false), name]
          .filter(Boolean).join(".");
        const startLine = definitionCapture.node.startPosition.row + 1;
        const endLine = definitionCapture.node.endPosition.row + 1;
        const key = [qualifiedName, kind, startLine, endLine].join(":");
        if (name && !symbolKeys.has(key)) {
          symbolKeys.add(key);
          symbols.push({ name, kind, qualifiedName, startLine, endLine });
        }
      }

      const callCapture = match.captures.find((capture) => capture.name === "reference.call");
      if (callCapture && calls.length < MAX_AST_CALLS_PER_FILE) {
        const callee = nameCapture.node.text.slice(0, 256);
        const line = callCapture.node.startPosition.row + 1;
        const owner = enclosingOwner(callCapture.node, callCapture.node, true);
        const key = [callee, owner ?? "", line].join(":");
        if (callee && !callKeys.has(key)) {
          callKeys.add(key);
          calls.push({ callee, ...(owner ? { owner } : {}), line });
        }
      }
    }
  } catch (error) {
    diagnostics.push("Tree-sitter tags query failed: " +
      (error instanceof Error ? error.message : String(error)));
  }

  symbols.sort((left, right) => left.startLine - right.startLine || left.qualifiedName.localeCompare(right.qualifiedName));
  calls.sort((left, right) => left.line - right.line || left.callee.localeCompare(right.callee));
  return { symbols, calls, diagnostics };
}

function parsePythonModuleBindings(source: string, specifier: string): AstModuleBinding[] {
  const fromImport = /^\s*from\s+([.\w]+)\s+import\s+([\s\S]+?)\s*$/m.exec(source);
  if (fromImport?.[1] === specifier) {
    const clause = (fromImport[2] ?? "").replace(/^\(|\)$/g, "").replace(/\)\s*$/, "");
    return clause.split(",").flatMap((raw): AstModuleBinding[] => {
      const entry = raw.trim().replace(/^type\s+/, "");
      if (!entry) return [];
      if (entry === "*") return [{ kind: "star" as const, importedName: "*", localName: "*" }];
      const parts = entry.split(/\s+as\s+/);
      const importedName = (parts[0] ?? "").trim();
      const localName = (parts[1] ?? parts[0] ?? "").trim();
      if (!/^[A-Za-z_]\w*$/.test(importedName) || !/^[A-Za-z_]\w*$/.test(localName)) return [];
      return [{ kind: "named" as const, importedName, localName }];
    });
  }

  const plainImport = /^\s*import\s+([^;\n]+)/m.exec(source);
  if (!plainImport?.[1]) return [];
  return plainImport[1].split(",").flatMap((raw): AstModuleBinding[] => {
    const match = /^\s*([.\w]+)(?:\s+as\s+([A-Za-z_]\w*))?\s*$/.exec(raw);
    if (match?.[1] !== specifier) return [];
    const moduleName = match[1]!;
    const localName = match[2] ?? moduleName.split(".")[0] ?? moduleName;
    return /^[A-Za-z_]\w*$/.test(localName)
      ? [{ kind: "namespace" as const, importedName: "*", localName }]
      : [];
  });
}

function parseImports(root: SyntaxNode, grammar: string): AstImport[] {
  const nodeTypes = IMPORT_NODE_TYPES[grammar];
  if (!nodeTypes) return [];
  const imports: AstImport[] = [];
  const seen = new Set<string>();
  const pending: SyntaxNode[] = [root];
  while (pending.length) {
    const node = pending.pop()!;
    if (nodeTypes.has(node.type)) {
      const specifiers = extractImportSpecifiers(node.text, grammar, node.type);
      for (const specifier of specifiers) {
        const line = node.startPosition.row + 1;
        const kind = node.type === "export_statement" ? "re-export"
          : grammar === "c" || grammar === "cpp"
            ? (/^\s*#\s*include\s*"/.test(node.text) ? "quoted-include" : "system-include")
            : grammar === "cobol" ? "copy" : "import";
        const key = [specifier, kind, line].join(":");
        if (!seen.has(key)) {
          seen.add(key);
          imports.push({
            specifier, kind, line,
            ...(grammar === "javascript" || grammar === "typescript" || grammar === "tsx"
              ? { bindings: parseModuleBindings(node.text, node.type) ?? [] }
              : grammar === "python" ? {
                  bindings: parsePythonModuleBindings(node.text, specifier),
                  topLevel: node.parent?.type === "module",
                } : {}),
          });
        }
      }
    }
    for (const child of node.children) pending.push(child);
  }
  imports.sort((left, right) => left.line - right.line || left.specifier.localeCompare(right.specifier));
  return imports;
}

/** 为 COBOL SECTION 和 paragraph 计算独立的源码范围。 */
function extendCobolSymbolRanges(symbols: AstSymbol[], source: string): AstSymbol[] {
  const totalLines = source.split(/\r?\n/).length;
  const result = symbols.map((symbol) => ({ ...symbol }));
  const sections = symbols.map((symbol, index) => ({ symbol, index }))
    .filter((item) => item.symbol.kind === "section")
    .sort((left, right) => left.symbol.startLine - right.symbol.startLine);
  const paragraphs = symbols.map((symbol, index) => ({ symbol, index }))
    .filter((item) => item.symbol.kind === "function")
    .sort((left, right) => left.symbol.startLine - right.symbol.startLine);
  for (let index = 0; index < sections.length; index += 1) {
    const current = result[sections[index]!.index]!;
    const nextStart = sections[index + 1]?.symbol.startLine ?? totalLines + 1;
    current.endLine = Math.max(current.startLine, nextStart - 1);
  }
  for (let index = 0; index < paragraphs.length; index += 1) {
    const current = result[paragraphs[index]!.index]!;
    const nextParagraphStart = paragraphs[index + 1]?.symbol.startLine ?? totalLines + 1;
    const nextSectionStart = sections.find((item) => item.symbol.startLine > current.startLine)?.symbol.startLine ??
      totalLines + 1;
    current.endLine = Math.max(current.startLine, Math.min(nextParagraphStart, nextSectionStart) - 1);
  }
  return result;
}

function parseFile(filePath: string, grammar: string, source: string, bundle: ParserBundle): AstFileResult {
  const tree = bundle.parser.parse(source);
  if (!tree) {
    return {
      path: filePath,
      parser: "tree-sitter",
      language: grammar,
      status: "parser_error",
      symbols: [],
      imports: [],
      calls: [],
      diagnostics: ["Tree-sitter parser returned no syntax tree."],
    };
  }

  try {
    const root = tree.rootNode;
    const syntaxErrors = root.hasError ? syntaxDiagnostics(root) : [];
    const tags = parseTags(root, bundle.query);
    const diagnostics = [
      ...syntaxErrors,
      ...(bundle.queryWarning ? [bundle.queryWarning] : []),
      ...tags.diagnostics,
    ].slice(0, MAX_DIAGNOSTICS_PER_FILE);
    const imports = parseImports(root, grammar);
    const exports = parseExports(root, grammar, source, tags.symbols, imports);
    const moduleSymbols = grammar === "javascript" || grammar === "typescript" || grammar === "tsx"
      ? addExportedVariableSymbols(root, tags.symbols, exports) : tags.symbols;
    const symbols = grammar === "cobol" ? extendCobolSymbolRanges(moduleSymbols, source) : moduleSymbols;
    return {
      path: filePath,
      parser: "tree-sitter",
      language: grammar,
      status: root.hasError ? "syntax_error" : "parsed",
      symbols,
      imports,
      exports,
      calls: tags.calls,
      diagnostics,
    };
  } finally {
    tree.delete();
  }
}

/** 使用预编译 Tree-sitter WASM 语法包在本地解析受支持的源码文件。 */
export async function analyzeRepositoryAst(rootPath: string, snapshot: DiscoverySnapshot): Promise<AstSnapshot> {
  const root = resolve(rootPath);
  const sourceFiles = snapshot.files.filter(isAstSourceFile);
  const unparsedSummary = summarizeUnparsedSourceFiles(snapshot);
  const grammarByFile = new Map<string, string>();
  const unsupportedExtensions = new Set<string>(Object.keys(unparsedSummary.byExtension));

  for (const file of sourceFiles) {
    const adapter = getLanguageAdapter(file.extension);
    const grammar = adapter?.treeSitterGrammar;
    if (!adapter || !grammar || !hasGrammar(grammar)) {
      unsupportedExtensions.add(file.extension || file.path);
      continue;
    }
    grammarByFile.set(file.path, grammar);
  }

  const candidates = sourceFiles.filter((file) => grammarByFile.has(file.path));
  const limited = candidates.slice(0, MAX_AST_FILES);
  const results: AstFileResult[] = [];

  for (const file of limited) {
    const grammar = grammarByFile.get(file.path)!;
    try {
      const absolutePath = resolve(root, file.path);
      const relativePath = relative(root, absolutePath);
      if (isAbsolute(relativePath) || relativePath === ".." || relativePath.startsWith(".." + sep)) {
        throw new Error("Source path escaped the repository root: " + file.path);
      }
      const source = await readFile(absolutePath, "utf8");
      const bundle = await getParserBundle(grammar);
      // 语言预处理由对应 Adapter 负责；行数和列位置必须保持不变。
      const adapter = getLanguageAdapter(file.extension);
      const parserSource = adapter?.prepareSource ? adapter.prepareSource(source) : source;
      results.push(parseFile(file.path, grammar, parserSource, bundle));
    } catch (error) {
      results.push(parserError(file, grammar, error));
    }
  }

  const parserCounts: Record<string, number> = {};
  for (const result of results) {
    parserCounts[result.parser] = (parserCounts[result.parser] ?? 0) + 1;
  }
  const syntaxErrorFiles = results.filter((file) => file.status === "syntax_error").length;
  const parserErrorFiles = results.filter((file) => file.status === "parser_error").length;
  const unsupportedByExtension: Record<string, number> = { ...unparsedSummary.byExtension };
  for (const file of sourceFiles) {
    if (!grammarByFile.has(file.path)) unsupportedByExtension[file.extension || file.path] =
      (unsupportedByExtension[file.extension || file.path] ?? 0) + 1;
  }
  const unsupportedFiles = Object.values(unsupportedByExtension).reduce((sum, count) => sum + count, 0);
  const truncatedFiles = Math.max(0, candidates.length - limited.length);
  const discoveredSourceFiles = snapshot.files.filter((file) =>
    SOURCE_EXTENSIONS.has(file.extension) || UNPARSED_SOURCE_EXTENSIONS.has(file.extension)).length;
  const coverage: AstCoverage = {
    status: unsupportedFiles === 0 && syntaxErrorFiles === 0 && parserErrorFiles === 0 && truncatedFiles === 0
      ? "complete" : "partial",
    discoveredSourceFiles, supportedSourceFiles: candidates.length,
    analyzedFiles: results.length, parsedFiles: results.filter((file) => file.status === "parsed").length,
    unsupportedFiles, unsupportedByExtension, syntaxErrorFiles, parserErrorFiles, truncatedFiles,
  };

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    generator: "tree-sitter-wasm",
    candidateFiles: sourceFiles.length,
    analyzedFiles: results.length,
    parsedFiles: results.filter((file) => file.status === "parsed").length,
    truncated: candidates.length > MAX_AST_FILES,
    parserCounts,
    unsupportedExtensions: [...unsupportedExtensions].sort(),
    coverage,
    files: results,
  };
}
