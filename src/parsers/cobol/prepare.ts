import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { ScriptTarget } from "typescript/ast";
import { API, ModuleKind } from "typescript/sync";

const grammarDirectory = resolve("src/parsers/cobol");
const grammarSource = resolve(grammarDirectory, "grammar.ts");
const grammarFile = resolve(grammarDirectory, "grammar.js");
// 临时标记为 CommonJS，供 tree-sitter CLI 以 require 加载 grammar.js；构建结束即删除，
// 避免 tsc 在 NodeNext 下把该目录内的 source.ts 等文件误编译为 CommonJS。
const grammarPackageFile = resolve(grammarDirectory, "package.json");
const metadataFile = resolve(grammarDirectory, "tree-sitter.json");
const generatedParser = resolve(grammarDirectory, "src/parser.c");
const wasmFile = resolve(grammarDirectory, "tree-sitter-cobol.wasm");
const cppCacheDirectory = resolve(".tmp/tree-sitter-cpp");
const cppPackageDirectory = resolve(cppCacheDirectory, "node_modules/tree-sitter-cpp");
const cppVersionFile = resolve("src/parsers/cpp/grammar-version.txt");
const cppAssetDirectory = resolve("src/parsers/cpp");
const cppWasmFile = resolve(cppAssetDirectory, "tree-sitter-cpp.wasm");
const cppTagsSource = resolve(cppPackageDirectory, "queries/tags.scm");
const cppTagsFile = resolve(cppAssetDirectory, "queries/tags.scm");
const npxCommand = process.platform === "win32" ? "npx.cmd" : "npx";
const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";

function runTreeSitter(args: string[], cwd = grammarDirectory): void {
  const result = spawnSync(npxCommand, [
    "--yes", "--package=tree-sitter-cli@0.27.3", "tree-sitter", ...args,
  ], { cwd, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error("Tree-sitter 命令执行失败：" + args.join(" "));
}

async function buildCppGrammar(): Promise<void> {
  const versionInfo = await stat(cppVersionFile);
  const wasmInfo = existsSync(cppWasmFile) ? await stat(cppWasmFile) : undefined;
  const tagsExist = existsSync(cppTagsFile);
  if (wasmInfo && tagsExist && versionInfo.mtimeMs <= wasmInfo.mtimeMs) return;

  await mkdir(cppCacheDirectory, { recursive: true });
  await mkdir(join(cppAssetDirectory, "queries"), { recursive: true });
  const install = spawnSync(npmCommand, [
    "install", "--ignore-scripts", "--no-audit", "--no-fund", "--no-save",
    "--prefix", cppCacheDirectory, "tree-sitter-cpp@0.23.4",
  ], { cwd: process.cwd(), stdio: "inherit", shell: false });
  if (install.error) throw install.error;
  if (install.status !== 0) throw new Error("下载固定版本的 Tree-sitter C++ grammar 失败。");

  if (!existsSync(cppTagsSource)) throw new Error("上游 C++ grammar 缺少 tags.scm 查询文件。");
  await copyFile(cppTagsSource, cppTagsFile);
  runTreeSitter(["generate"], cppPackageDirectory);
  runTreeSitter(["build", "--wasm", "--output", cppWasmFile], cppPackageDirectory);
  if (!existsSync(cppWasmFile)) throw new Error("未生成 C++ WASM 语法文件。");
}

async function buildCobolGrammar(): Promise<void> {
  const [grammarInfo, metadataInfo, wasmInfo] = await Promise.all([
    stat(grammarSource), stat(metadataFile), existsSync(wasmFile) ? stat(wasmFile) : Promise.resolve(undefined),
  ]);
  const needsBuild = !existsSync(generatedParser) || !wasmInfo ||
    grammarInfo.mtimeMs > wasmInfo.mtimeMs || metadataInfo.mtimeMs > wasmInfo.mtimeMs;
  if (!needsBuild) return;
  const source = await readFile(grammarSource, "utf8");
  using api = new API();
  const transpiled = api.transpileModule(source, {
    compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 },
    reportDiagnostics: true,
  });
  const diagnostics = transpiled.diagnostics ?? [];
  if (diagnostics.length) throw new Error("COBOL 语法 TypeScript 转译失败：" + JSON.stringify(diagnostics));
  await writeFile(grammarFile, transpiled.outputText, "utf8");
  await writeFile(grammarPackageFile, JSON.stringify({ private: true, type: "commonjs" }, null, 2) + "\n", "utf8");
  try {
    runTreeSitter(["generate"]);
    runTreeSitter(["test"]);
    runTreeSitter(["build", "--wasm"]);
    if (!existsSync(wasmFile)) throw new Error("未生成 COBOL WASM 语法文件。");
  } finally {
    await unlink(grammarFile).catch(() => undefined);
    await unlink(grammarPackageFile).catch(() => undefined);
  }
}

async function main(): Promise<void> {
  await buildCobolGrammar();
  await buildCppGrammar();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
