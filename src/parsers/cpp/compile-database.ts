import { readFile } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";

export interface CompilationCommand {
  index: number;
  directory: string;
  file: string;
  arguments: string[];
  compilerHint: string;
}

function tokenizeCommand(command: string): string[] {
  const args: string[] = [];
  let token = "";
  let quote: "'" | "\"" | undefined;
  let escaped = false;
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index]!;
    if (escaped) {
      token += char;
      escaped = false;
      continue;
    }
    if (char === "\\" && quote !== "'") {
      const next = command[index + 1];
      if (next === undefined) throw new Error("compile_commands.json command 以反斜杠结尾");
      if (quote || /[\s"'\\]/.test(next)) {
        escaped = true;
        continue;
      }
      token += char;
      continue;
    }
    if (quote) {
      if (char === quote) quote = undefined;
      else token += char;
      continue;
    }
    if (char === "'" || char === "\"") {
      quote = char;
      continue;
    }
    if (";|&<>".includes(char) || char === String.fromCharCode(96) || char === "$") {
      throw new Error("compile_commands.json command 含不支持的 Shell 运算符；请使用 arguments 数组");
    }
    if (/\s/.test(char)) {
      if (token) {
        args.push(token);
        token = "";
      }
      continue;
    }
    token += char;
  }
  if (escaped || quote) throw new Error("compile_commands.json command 引号或转义不完整");
  if (token) args.push(token);
  if (!args.length) throw new Error("compile_commands.json 中存在空编译命令");
  return args;
}

function dirnameOf(path: string): string {
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return index < 0 ? "." : path.slice(0, index) || "/";
}

/** 读取 Clang JSON Compilation Database；不执行数据库中的命令或 Shell。 */
export async function loadCompilationDatabase(
  projectRoot: string,
  databasePath = "compile_commands.json",
): Promise<{ path: string; commands: CompilationCommand[] }> {
  const root = resolve(projectRoot);
  const absoluteDatabasePath = resolve(root, databasePath);
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(absoluteDatabasePath, "utf8")) as unknown;
  } catch (error) {
    throw new Error("无法读取 C++ 编译数据库 " + absoluteDatabasePath + "：" +
      (error instanceof Error ? error.message : String(error)));
  }
  if (!Array.isArray(parsed)) throw new Error("compile_commands.json 顶层必须是数组");

  const commands = parsed.map((value, index): CompilationCommand => {
    if (!value || typeof value !== "object") throw new Error("编译数据库第 " + index + " 项不是对象");
    const entry = value as Record<string, unknown>;
    if (typeof entry.directory !== "string" || !entry.directory.trim()) {
      throw new Error("编译数据库第 " + index + " 项缺少 directory");
    }
    if (typeof entry.file !== "string" || !entry.file.trim()) {
      throw new Error("编译数据库第 " + index + " 项缺少 file");
    }
    const directory = resolve(dirnameOf(absoluteDatabasePath), entry.directory);
    const file = resolve(directory, entry.file);
    let args: string[];
    if (Array.isArray(entry.arguments) && entry.arguments.every((item) => typeof item === "string")) {
      args = entry.arguments as string[];
    } else if (typeof entry.command === "string") {
      args = tokenizeCommand(entry.command);
    } else {
      throw new Error("编译数据库第 " + index + " 项必须提供 arguments 或 command");
    }
    if (!args.length || !args[0]) throw new Error("编译数据库第 " + index + " 项缺少编译器命令");
    return { index, directory, file, arguments: args, compilerHint: basename(args[0]!) };
  });
  return { path: absoluteDatabasePath, commands };
}

function isInside(root: string, target: string): boolean {
  const path = relative(root, target);
  return path === "" || (!isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep));
}

export function selectCompilationCommand(
  commands: CompilationCommand[],
  projectRoot: string,
  sourcePath: string,
  commandIndex?: number,
): CompilationCommand {
  const root = resolve(projectRoot);
  const absoluteSource = resolve(root, sourcePath);
  if (!isInside(root, absoluteSource)) throw new Error("C++ 源文件必须位于仓库根目录内：" + sourcePath);
  const matches = commands.filter((command) => command.file === absoluteSource);
  if (!matches.length) {
    throw new Error("编译数据库没有该文件的编译命令：" + relative(root, absoluteSource));
  }
  if (commandIndex === undefined && matches.length > 1) {
    throw new Error("该文件在编译数据库中存在 " + matches.length +
      " 个编译变体；请用 --command-index 明确选择，避免误用宏定义或编译选项。");
  }
  const selected = commandIndex === undefined ? matches[0] : matches[commandIndex];
  if (!selected) throw new Error("编译变体索引越界：" + commandIndex + "；可选范围 0.." + (matches.length - 1));
  return selected;
}

/** 删除编译输出参数，并拒绝会加载插件或通过响应文件隐藏参数的命令。 */
export function buildClangAstArguments(command: CompilationCommand): string[] {
  const source = resolve(command.directory, command.file);
  const input = command.arguments.slice(1);
  const outputOptions = new Set(["-o", "-MF", "-MT", "-MQ", "-MJ", "--serialize-diagnostics"]);
  const noOutputOptions = new Set(["-c", "-MD", "-MMD", "-MP", "-M", "-MM", "-save-temps"]);
  const dangerousExact = new Set(["-load", "-plugin", "-add-plugin", "-fpass-plugin"]);
  const result: string[] = [];

  for (let index = 0; index < input.length; index += 1) {
    const arg = input[index]!;
    if (outputOptions.has(arg)) {
      index += 1;
      continue;
    }
    if (noOutputOptions.has(arg) || arg === "-fcolor-diagnostics" || arg.startsWith("-fdiagnostics-color=")) continue;
    if (arg === "-mllvm") {
      const next = input[index + 1];
      if (next && (next === "-load" || next.startsWith("-load=") ||
          next === "-load-pass-plugin" || next.startsWith("-load-pass-plugin="))) {
        throw new Error("编译命令通过 -mllvm 加载 LLVM 插件，语义分析拒绝执行");
      }
    }
    if (arg.startsWith("@")) {
      throw new Error("编译命令使用响应文件 " + arg + "；为避免隐藏参数执行，Clang 语义分析拒绝该命令");
    }
    if (dangerousExact.has(arg) || arg.startsWith("-fplugin") || arg.startsWith("-plugin-arg") ||
        arg.startsWith("-fpass-plugin=")) {
      throw new Error("编译命令包含 Clang 插件加载参数，语义分析拒绝执行：" + arg);
    }
    if (arg === "-Xclang") {
      const next = input[index + 1];
      if (next && (
        dangerousExact.has(next) || next.startsWith("-load") ||
        next.startsWith("-plugin") || next.startsWith("-fplugin") || next.startsWith("-fpass-plugin")
      )) {
        throw new Error("编译命令通过 -Xclang 加载插件，语义分析拒绝执行");
      }
      if (next?.startsWith("-ast-dump")) {
        index += 1;
        continue;
      }
    }
    const candidate = isAbsolute(arg) ? resolve(arg) : resolve(command.directory, arg);
    if (candidate === source) continue;
    if (arg.startsWith("-fmodule-file=")) {
      throw new Error("编译命令包含不受支持的模块文件加载参数：" + arg);
    }
    result.push(arg);
  }
  return [...result, "-fsyntax-only", "-Xclang", "-ast-dump=json", "-fno-color-diagnostics", source];
}
