import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";

const grammarDirectory = resolve("src/parsers/cobol");
const grammarFile = resolve(grammarDirectory, "grammar.js");
const metadataFile = resolve(grammarDirectory, "tree-sitter.json");
const generatedParser = resolve(grammarDirectory, "src/parser.c");
const wasmFile = resolve(grammarDirectory, "tree-sitter-cobol.wasm");
const npxCommand = process.platform === "win32" ? "npx.cmd" : "npx";

function runTreeSitter(args) {
  const result = spawnSync(npxCommand, [
    "--yes",
    "--package=tree-sitter-cli@0.27.3",
    "tree-sitter",
    ...args,
  ], { cwd: grammarDirectory, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error("Tree-sitter 命令执行失败：" + args.join(" "));
  }
}

const needsBuild = !existsSync(generatedParser) || !existsSync(wasmFile) ||
  statSync(grammarFile).mtimeMs > statSync(wasmFile).mtimeMs ||
  statSync(metadataFile).mtimeMs > statSync(wasmFile).mtimeMs;

runTreeSitter(["generate"]);
runTreeSitter(["test"]);
if (needsBuild) runTreeSitter(["build", "--wasm"]);
if (!existsSync(wasmFile)) throw new Error("未生成 COBOL WASM 语法文件。");
