import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { ValidationReportSchema, type CodeChangeSet, type ValidationReport } from "../contracts/index.js";

interface CommandResult {
  status: "passed" | "failed" | "not-run";
  detail: string;
}

function runCommand(command: string, args: string[], cwd: string): CommandResult {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    timeout: 30_000,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
    shell: false,
  });
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") return { status: "not-run", detail: command + " 不在 PATH 中，已跳过外部编译器检查。" };
  if (result.error) return { status: "failed", detail: result.error.message };
  if (result.status !== 0) {
    const output = [result.stderr, result.stdout].filter(Boolean).join("\n").trim();
    return { status: "failed", detail: (output || command + " 返回退出码 " + result.status).slice(0, 4_000) };
  }
  return { status: "passed", detail: command + " 检查通过。" };
}

/** 在临时目录中对生成代码执行目标语言语法或编译检查，不触碰用户仓库。 */
export async function validateGeneratedCode(
  changes: CodeChangeSet,
  report: ValidationReport,
): Promise<ValidationReport> {
  const target = changes.targetLanguage.toLowerCase();
  if (target !== "java" && target !== "python") return report;

  const temporaryRoot = await mkdtemp(join(tmpdir(), "legacy-to-new-validation-"));
  try {
    const sourceFiles: string[] = [];
    for (const file of changes.files) {
      const fileName = basename(file.path);
      if (!fileName || fileName === "." || fileName === "..") {
        throw new Error("生成文件名无效，无法执行目标语言检查：" + file.path);
      }
      const destination = resolve(temporaryRoot, fileName);
      if (dirname(destination) !== temporaryRoot) throw new Error("生成文件路径超出临时验证目录。");
      await writeFile(destination, file.content, "utf8");
      sourceFiles.push(destination);
    }
    if (sourceFiles.length === 0) {
      return ValidationReportSchema.parse({
        ...report,
        checks: [...report.checks, {
          name: "目标语言编译或语法检查", status: "failed", detail: "CodeChangeSet 不包含生成文件。",
        }],
        status: "blocked",
      });
    }

    let result: CommandResult;
    if (target === "java") {
      const outputDirectory = join(temporaryRoot, "classes");
      await mkdir(outputDirectory, { recursive: true });
      result = runCommand("javac", ["-d", outputDirectory, ...sourceFiles], temporaryRoot);
    } else {
      const script = "import ast, pathlib, sys; [ast.parse(pathlib.Path(p).read_text(encoding='utf-8'), filename=p) for p in sys.argv[1:]]";
      result = runCommand("python3", ["-c", script, ...sourceFiles], temporaryRoot);
      if (result.status === "not-run") {
        result = runCommand("python", ["-c", script, ...sourceFiles], temporaryRoot);
      }
    }

    const checks = report.checks.filter((check) =>
      !["Java 编译", "目标语言编译或语法检查"].includes(check.name));
    checks.push({
      name: "目标语言编译或语法检查",
      status: result.status,
      detail: result.detail,
    });
    const status = result.status === "failed" ? "blocked" : "partial";
    return ValidationReportSchema.parse({ ...report, status, checks });
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}
