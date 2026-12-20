import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, stat, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { ScriptTarget } from "typescript/ast";
import { API, ModuleKind } from "typescript/sync";

const grammarDirectory = resolve("src/parsers/cobol");
const grammarSource = resolve(grammarDirectory, "grammar.ts");
const grammarFile = resolve(grammarDirectory, "grammar.js");
const metadataFile = resolve(grammarDirectory, "tree-sitter.json");
const generatedParser = resolve(grammarDirectory, "src/parser.c");
const wasmFile = resolve(grammarDirectory, "tree-sitter-cobol.wasm");
const npxCommand = process.platform === "win32" ? "npx.cmd" : "npx";

function runTreeSitter(args: string[]): void {
  const result = spawnSync(npxCommand, [
    "--yes", "--package=tree-sitter-cli@0.27.3", "tree-sitter", ...args,
  ], { cwd: grammarDirectory, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error("Tree-sitter 命令执行失败：" + args.join(" "));
}

async function main(): Promise<void> {
  const source = await readFile(grammarSource, "utf8");
  using api = new API();
  const transpiled = api.transpileModule(source, {
    compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 },
    reportDiagnostics: true,
  });
  const diagnostics = transpiled.diagnostics ?? [];
  if (diagnostics.length) throw new Error("COBOL 语法 TypeScript 转译失败：" + diagnostics.map((item) => String(item.messageText)).join("\n"));
  await writeFile(grammarFile, transpiled.outputText, "utf8");
  try {
    const [grammarInfo, metadataInfo, wasmInfo] = await Promise.all([
      stat(grammarSource), stat(metadataFile), existsSync(wasmFile) ? stat(wasmFile) : Promise.resolve(undefined),
    ]);
    const needsBuild = !existsSync(generatedParser) || !wasmInfo ||
      grammarInfo.mtimeMs > wasmInfo.mtimeMs || metadataInfo.mtimeMs > wasmInfo.mtimeMs;
    runTreeSitter(["generate"]);
    runTreeSitter(["test"]);
    if (needsBuild) runTreeSitter(["build", "--wasm"]);
    if (!existsSync(wasmFile)) throw new Error("未生成 COBOL WASM 语法文件。");
  } finally {
    await unlink(grammarFile).catch(() => undefined);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
