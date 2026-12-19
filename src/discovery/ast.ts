import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { basename, extname, resolve } from "node:path";
import {
  createProgram, ScriptTarget, JsxEmit, flattenDiagnosticMessageText,
  isClassDeclaration, isEnumDeclaration, isFunctionDeclaration, isInterfaceDeclaration,
  isMethodDeclaration, isTypeAliasDeclaration, isVariableDeclaration, isCallExpression,
  isImportDeclaration, isExportDeclaration, forEachChild, type Node, type Program,
} from "typescript";
import type { DiscoverySnapshot, ScannedFile } from "./scanner.js";

const execFileAsync = promisify(execFile);
const PYTHON_AST = "import ast, json, sys\npath = sys.argv[1]\nwith open(path, \"r\", encoding=\"utf-8-sig\") as f:\n    tree = ast.parse(f.read(), filename=path, type_comments=True)\nsymbols, imports, calls, owners = [], [], [], []\nclass Visitor(ast.NodeVisitor):\n    def _function(self, node, kind):\n        symbols.append({\"name\": node.name, \"kind\": kind, \"qualifiedName\": \".\".join(owners + [node.name]), \"startLine\": node.lineno, \"endLine\": getattr(node, \"end_lineno\", node.lineno)})\n        owners.append(node.name); self.generic_visit(node); owners.pop()\n    def visit_FunctionDef(self, node): self._function(node, \"function\")\n    def visit_AsyncFunctionDef(self, node): self._function(node, \"async_function\")\n    def visit_ClassDef(self, node):\n        symbols.append({\"name\": node.name, \"kind\": \"class\", \"qualifiedName\": \".\".join(owners + [node.name]), \"startLine\": node.lineno, \"endLine\": getattr(node, \"end_lineno\", node.lineno)})\n        owners.append(node.name); self.generic_visit(node); owners.pop()\n    def visit_Import(self, node):\n        for item in node.names: imports.append({\"specifier\": item.name, \"kind\": \"import\", \"line\": node.lineno})\n    def visit_ImportFrom(self, node):\n        imports.append({\"specifier\": \".\" * node.level + (node.module or \"\"), \"kind\": \"from\", \"line\": node.lineno})\n    def visit_Call(self, node):\n        try: callee = ast.unparse(node.func)\n        except Exception: callee = type(node.func).__name__\n        calls.append({\"callee\": callee[:256], \"owner\": \".\".join(owners) if owners else None, \"line\": node.lineno})\n        self.generic_visit(node)\nVisitor().visit(tree)\nprint(json.dumps({\"symbols\": symbols, \"imports\": imports, \"calls\": calls}, ensure_ascii=False))";
export interface AstSymbol { name: string; kind: string; qualifiedName: string; startLine: number; endLine: number; }
export interface AstImport { specifier: string; kind: string; line: number; }
export interface AstCall { callee: string; owner?: string; line: number; }
export interface AstFileResult {
  path: string; parser: "typescript" | "python"; status: "parsed" | "syntax_error" | "parser_error";
  symbols: AstSymbol[]; imports: AstImport[]; calls: AstCall[]; diagnostics: string[];
}
export interface AstSnapshot {
  schemaVersion: 1; generatedAt: string; generator: "typescript-compiler-api+python-stdlib-ast";
  candidateFiles: number; analyzedFiles: number; parsedFiles: number; truncated: boolean;
  parserCounts: Record<string, number>; unsupportedExtensions: string[]; files: AstFileResult[];
}
const TS_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
const PY_EXTENSIONS = new Set([".py", ".pyi"]);
const SOURCE_EXTENSIONS = new Set([
  ".java", ".kt", ".kts", ".groovy", ".scala", ".go", ".rs", ".c", ".h", ".cc", ".cpp",
  ".hpp", ".cs", ".fs", ".vb", ".php", ".rb", ".r", ".m", ".mm", ".swift", ".dart",
  ".sql", ".proto", ".graphql", ".gql", ".tf",
]);
const MAX_AST_FILES = 2_000;
const MAX_AST_SYMBOLS_PER_FILE = 5_000;
const PYTHON_AST_MAX_BUFFER = 8 * 1024 * 1024;

function nodeName(node: Node & { name?: Node }): string | undefined {
  const name = node.name;
  if (!name) return undefined;
  if ("text" in name && typeof name.text === "string") return name.text;
  return name.getText().replace(/^["']|["']$/g, "");
}
function parserError(file: ScannedFile, parser: "typescript" | "python", error: unknown): AstFileResult {
  const detail = error instanceof Error ? error.message : String(error);
  return { path: file.path, parser, status: "parser_error", symbols: [], imports: [], calls: [], diagnostics: [detail.slice(0, 1_000)] };
}
function parseTypeScript(program: Program, root: string, file: ScannedFile): AstFileResult {
  const absolute = resolve(root, file.path);
  const source = program.getSourceFile(absolute);
  if (!source) throw new Error("TypeScript compiler did not load source file: " + file.path);
  const symbols: AstSymbol[] = [], imports: AstImport[] = [], calls: AstCall[] = [];
  const visit = (node: Node, owner?: string): void => {
    let currentOwner = owner;
    const declarationKind =
      isClassDeclaration(node) ? "class" : isFunctionDeclaration(node) ? "function"
        : isInterfaceDeclaration(node) ? "interface" : isTypeAliasDeclaration(node) ? "type"
          : isEnumDeclaration(node) ? "enum" : isMethodDeclaration(node) ? "method"
            : isVariableDeclaration(node) ? "variable" : undefined;
    if (declarationKind) {
      const name = nodeName(node as Node & { name?: Node });
      if (name) {
        const startLine = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        const endLine = source.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
        const qualifiedName = owner ? owner + "." + name : name;
        if (symbols.length < MAX_AST_SYMBOLS_PER_FILE) symbols.push({ name, kind: declarationKind, qualifiedName, startLine, endLine });
        currentOwner = qualifiedName;
      }
    }
    if (isImportDeclaration(node) || isExportDeclaration(node)) {
      const specifier = node.moduleSpecifier;
      if (specifier && "text" in specifier && typeof specifier.text === "string") {
        imports.push({ specifier: specifier.text, kind: isImportDeclaration(node) ? "import" : "re-export",
          line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 });
      }
    }
    if (isCallExpression(node)) {
      calls.push({ callee: node.expression.getText(source).slice(0, 256),
        ...(currentOwner ? { owner: currentOwner } : {}),
        line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 });
    }
    forEachChild(node, (child) => visit(child, currentOwner));
  };
  visit(source);
  const diagnostics = program.getSyntacticDiagnostics(source).map((diagnostic) => {
    const detail = flattenDiagnosticMessageText(diagnostic.messageText, "\n");
    const line = diagnostic.file && diagnostic.start !== undefined
      ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line + 1 : undefined;
    return (line ? "line " + line + ": " : "") + detail;
  });
  return { path: file.path, parser: "typescript", status: diagnostics.length ? "syntax_error" : "parsed",
    symbols, imports, calls, diagnostics };
}
async function parsePython(root: string, file: ScannedFile): Promise<AstFileResult> {
  const absolute = resolve(root, file.path);
  try {
    const command = process.env.PYTHON || "python3";
    const { stdout } = await execFileAsync(command, ["-c", PYTHON_AST, absolute],
      { timeout: 15_000, maxBuffer: PYTHON_AST_MAX_BUFFER, windowsHide: true });
    const parsed = JSON.parse(stdout) as { symbols: AstSymbol[]; imports: AstImport[]; calls: AstCall[]; };
    return { path: file.path, parser: "python", status: "parsed",
      symbols: parsed.symbols.slice(0, MAX_AST_SYMBOLS_PER_FILE), imports: parsed.imports, calls: parsed.calls, diagnostics: [] };
  } catch (error) {
    const detail = error && typeof error === "object" && "stderr" in error && typeof error.stderr === "string"
      ? error.stderr : error instanceof Error ? error.message : String(error);
    const isSyntaxError = /SyntaxError|invalid syntax|IndentationError/i.test(detail);
    return { path: file.path, parser: "python", status: isSyntaxError ? "syntax_error" : "parser_error",
      symbols: [], imports: [], calls: [], diagnostics: [detail.slice(0, 1_000)] };
  }
}
/** Parse supported source files locally. No provider, network, project script, or model is invoked. */
export async function analyzeRepositoryAst(rootPath: string, snapshot: DiscoverySnapshot): Promise<AstSnapshot> {
  const root = resolve(rootPath);
  const sourceFiles = snapshot.files.filter((file) =>
    TS_EXTENSIONS.has(file.extension) || PY_EXTENSIONS.has(file.extension) || SOURCE_EXTENSIONS.has(file.extension));
  const parseCandidates = sourceFiles.filter((file) => TS_EXTENSIONS.has(file.extension) || PY_EXTENSIONS.has(file.extension));
  const typescriptFiles = parseCandidates.filter((file) => TS_EXTENSIONS.has(file.extension));
  const typescriptProgram = typescriptFiles.length ? createProgram(
    typescriptFiles.map((file) => resolve(root, file.path)),
    {
      allowJs: true, checkJs: false, noEmit: true, noLib: true, noResolve: true,
      skipLibCheck: true, target: ScriptTarget.Latest, jsx: JsxEmit.Preserve,
    },
  ) : undefined;
  const limited = parseCandidates.slice(0, MAX_AST_FILES);
  const results: AstFileResult[] = [], parserCounts: Record<string, number> = {};
  for (let offset = 0; offset < limited.length; offset += 8) {
    const batch = limited.slice(offset, offset + 8);
    const parsed = await Promise.all(batch.map(async (file) => {
      try {
        if (PY_EXTENSIONS.has(file.extension)) return await parsePython(root, file);
        if (!typescriptProgram) throw new Error("TypeScript compiler program was not initialized");
        return parseTypeScript(typescriptProgram, root, file);
      } catch (error) {
        return parserError(file, PY_EXTENSIONS.has(file.extension) ? "python" : "typescript", error);
      }
    }));
    results.push(...parsed);
  }
  for (const result of results) parserCounts[result.parser] = (parserCounts[result.parser] ?? 0) + 1;
  const unsupportedExtensions = [...new Set(sourceFiles
    .filter((file) => !TS_EXTENSIONS.has(file.extension) && !PY_EXTENSIONS.has(file.extension))
    .map((file) => file.extension || basename(file.path)))].sort();
  return { schemaVersion: 1, generatedAt: new Date().toISOString(),
    generator: "typescript-compiler-api+python-stdlib-ast",
    candidateFiles: sourceFiles.length, analyzedFiles: results.length,
    parsedFiles: results.filter((file) => file.status === "parsed").length,
    truncated: parseCandidates.length > MAX_AST_FILES, parserCounts, unsupportedExtensions, files: results };
}
