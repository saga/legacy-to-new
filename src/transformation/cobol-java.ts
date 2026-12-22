import { createHash, randomUUID } from "node:crypto";
import {
  CodeChangeSetSchema, LegacyProgramIRSchema, ProgramIRSchema, TransformationSpecSchema, ValidationReportSchema,
  type CodeChangeSet, type LegacyProgramIR, type ProgramIR, type ValidationReport,
} from "../contracts/index.js";
import { prepareCobolSource } from "../parsers/cobol/source.js";

interface ParsedField {
  level: number; name: string; picture: string; usage?: string; javaType: string; sourceLine: number;
}

function toJavaClassName(value: string): string {
  const words = value.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const result = words.map((word) => word[0]!.toUpperCase() + word.slice(1)).join("");
  if (!result || /^\d/.test(result)) throw new Error("COBOL 记录名无法转换为 Java 类名：" + value);
  return result;
}

function toJavaFieldName(value: string): string {
  const words = value.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (!words.length) throw new Error("COBOL 字段名无法转换为 Java 字段名：" + value);
  const name = words[0]! + words.slice(1).map((word) => word[0]!.toUpperCase() + word.slice(1)).join("");
  const reserved = new Set(["abstract", "assert", "boolean", "break", "byte", "case", "catch", "char", "class", "const", "continue", "default", "do", "double", "else", "enum", "extends", "final", "finally", "float", "for", "goto", "if", "implements", "import", "instanceof", "int", "interface", "long", "native", "new", "package", "private", "protected", "public", "return", "short", "static", "strictfp", "super", "switch", "synchronized", "this", "throw", "throws", "transient", "try", "void", "volatile", "while", "true", "false", "null", "_"]);
  if (reserved.has(name)) throw new Error("COBOL 字段名是 Java 保留字，需人工映射：" + value);
  return name;
}

function expandPicture(picture: string): string {
  return picture.replace(/([AX9])\((\d+)\)/gi, (_all, symbol: string, countText: string) => {
    const count = Number(countText);
    if (!Number.isInteger(count) || count < 1 || count > 1_000) throw new Error("PIC 重复次数超出安全范围：" + picture);
    return symbol.repeat(count);
  });
}

function mapPicture(pictureText: string, usage: string | undefined): string {
  const picture = expandPicture(pictureText.toUpperCase());
  if (!/^[SAX9V]+$/.test(picture) || !/[AX9]/.test(picture)) throw new Error("试点转换暂不支持该 PIC 子句：" + pictureText);
  if (/[AX]/.test(picture)) {
    if (/[S9V]/.test(picture)) throw new Error("混合字符与数字 PIC 暂不支持：" + pictureText);
    return "String";
  }
  if (/COMP-1|COMP-2|COMPUTATIONAL-1|COMPUTATIONAL-2/.test((usage ?? "").toUpperCase())) {
    throw new Error("浮点 COMP-1 / COMP-2 尚未纳入试点映射：" + usage);
  }
  const totalDigits = (picture.match(/9/g) ?? []).length;
  const fractionalDigits = picture.includes("V") ? (picture.slice(picture.indexOf("V") + 1).match(/9/g) ?? []).length : 0;
  if (fractionalDigits > 0 || totalDigits > 18 || /COMP-3|PACKED-DECIMAL|COMPUTATIONAL-3/.test((usage ?? "").toUpperCase())) return "BigDecimal";
  return "long";
}

/** 将一个平面 COBOL 01 记录的有限字段子集生成为 Java 17+ record；遇到不支持语义时明确拒绝。 */
export function generateCobolJavaRecord(
  source: string, sourcePath: string,
): { ir: LegacyProgramIR; programIR: ProgramIR; spec: ReturnType<typeof TransformationSpecSchema.parse>; changes: CodeChangeSet; validation: ValidationReport } {
  if (source.split(/\r?\n/).some((line) => line.length >= 7 && /^[ 0-9]{6}-/.test(line))) {
    throw new Error("试点暂不支持 COBOL 固定格式续行；请先由人工确认并规范化记录布局。");
  }
  const prepared = prepareCobolSource(source);
  const withoutComments = prepared.replace(/\*>.*$/gm, "");
  if (/^\s*COPY\s+[A-Z0-9-]+/im.test(withoutComments)) {
    throw new Error("记录包含 COPY 语句；当前试点不会展开 Copybook，拒绝生成不完整的数据模型。");
  }
  const entries: Array<{ level: number; name: string; rest: string; line: number }> = [];
  for (const [index, raw] of prepared.split(/\r?\n/).entries()) {
    const line = raw.replace(/\*>.*$/, "").trim();
    if (!line) continue;
    const match = /^(0[1-9]|[1-4][0-9]|66|77|78|88)\s+([A-Z0-9-]+)\b(.*)$/i.exec(line);
    if (match?.[1] && match[2]) entries.push({ level: Number(match[1]), name: match[2].toUpperCase(), rest: match[3] ?? "", line: index + 1 });
    else if (/^\d{2}\s+/.test(line)) throw new Error("检测到尚未建模的数据级别或字段格式，拒绝静默忽略（第 " + (index + 1) + " 行）：" + line);
  }
  const record = entries.find((item) => item.level === 1);
  if (!record) throw new Error("未找到 01 级记录；当前试点只转换单个 01 级数据记录。");
  if (entries.filter((item) => item.level === 1).length !== 1) throw new Error("一个源文件包含多个 01 级记录；请先拆分转换范围。");
  const nested = entries.filter((item) => item !== record && item.level !== 88 && !/\bPIC(?:TURE)?\b/i.test(item.rest));
  if (nested.length) throw new Error("试点只支持平面字段；不支持嵌套组、FILLER、66/77/78/88 级或无 PIC 数据项。");
  const unsupported = entries.filter((item) => /\b(?:OCCURS|REDEFINES|DEPENDING|RENAMES|JUSTIFIED|SYNCHRONIZED|SYNC)\b/i.test(item.rest));
  if (unsupported.length) throw new Error("试点暂不支持 OCCURS / REDEFINES 等布局语义，拒绝生成可能失真的代码。");

  const fields: ParsedField[] = [];
  for (const item of entries.filter((entry) => entry !== record)) {
    if (item.level < 2 || item.level > 49) throw new Error("试点只支持 02 至 49 级普通字段：" + item.name);
    if (item.name === "FILLER") throw new Error("FILLER 字段需要显式布局决策，试点不会静默丢弃。");
    const picture = /\b(?:PIC|PICTURE)\s+(?:IS\s+)?([A-Z0-9()]+(?:V[A-Z0-9()]+)?)/i.exec(item.rest)?.[1];
    if (!picture) throw new Error("字段缺少受支持的 PIC 子句：" + item.name + "（第 " + item.line + " 行）");
    const usage = /\b(?:USAGE\s+(?:IS\s+)?)?(DISPLAY|BINARY|COMP(?:-\d)?|COMP-\d|PACKED-DECIMAL|COMPUTATIONAL(?:-\d)?)\b/i.exec(item.rest)?.[1];
    const remainingClauses = item.rest
      .replace(/\b(?:PIC|PICTURE)\s+(?:IS\s+)?[A-Z0-9()]+/i, "")
      .replace(/\b(?:USAGE\s+(?:IS\s+)?)?(?:DISPLAY|BINARY|COMP(?:-\d)?|COMP-\d|PACKED-DECIMAL|COMPUTATIONAL(?:-\d)?)\b/i, "")
      .replace(/\.\s*$/, "")
      .trim();
    if (remainingClauses) throw new Error("试点不支持其他 COBOL 数据子句，拒绝丢失其语义：" + item.name + "：" + remainingClauses);
    const javaType = mapPicture(picture, usage);
    fields.push({ level: item.level, name: item.name, picture, ...(usage ? { usage } : {}), javaType, sourceLine: item.line });
  }
  if (!fields.length) throw new Error("01 级记录没有可转换的普通字段。");

  const sourceFileName = sourcePath.split("/").at(-1)?.replace(/\.[^.]+$/, "") ?? sourcePath;
  const sourceName = toJavaClassName("SOURCE-" + sourceFileName.slice(0, 40));
  const sourcePathSuffix = createHash("sha256").update(sourcePath).digest("hex").slice(0, 6).toUpperCase();
  const className = toJavaClassName(record.name) + "From" + sourceName + sourcePathSuffix;
  const names = new Set<string>();
  const dataElements = fields.map((field) => {
    const javaName = toJavaFieldName(field.name);
    if (names.has(javaName)) throw new Error("字段转换后发生 Java 命名冲突：" + javaName);
    names.add(javaName);
    return {
      id: field.name + ":" + field.sourceLine, name: field.name, level: field.level, picture: field.picture,
      ...(field.usage ? { usage: field.usage } : {}),
      targetType: field.javaType + " " + javaName,
      source: { path: sourcePath, startLine: field.sourceLine, endLine: field.sourceLine },
    };
  });
  const ir = LegacyProgramIRSchema.parse({
    schemaVersion: 1, programName: record.name, sourceLanguage: "cobol",
    sourceFiles: [sourcePath], dataElements,
  });

  const programIR = ProgramIRSchema.parse({
    schemaVersion: 1,
    programName: record.name,
    sourceLanguage: "cobol",
    sourceFiles: [sourcePath],
    declarations: [{
      id: record.name + ":" + record.line,
      name: record.name,
      kind: "record",
      source: { path: sourcePath, startLine: record.line, endLine: fields.at(-1)!.sourceLine },
      fields: ir.dataElements.map((field) => ({
        id: field.id,
        name: field.name,
        sourceType: "PIC " + field.picture + (field.usage ? " " + field.usage : ""),
        targetType: field.targetType.split(" ", 1)[0]!,
        visibility: "public",
        source: field.source,
      })),
    }],
  });

  const needsBigDecimal = fields.some((field) => field.javaType === "BigDecimal");
  const javaSource = [
    ...(needsBigDecimal ? ["import java.math.BigDecimal;", ""] : []),
    "/** 由遗留系统现代化试点生成；请对照源字段布局完成审阅。 */",
    "public record " + className + "(",
    ir.dataElements.map((field) => "    " + field.targetType).join(",\n"),
    ") {}",
    "",
  ].join("\n");
  const outputPath = "output/java/src/main/java/" + className + ".java";
  const generatedAt = new Date().toISOString();
  const spec = TransformationSpecSchema.parse({
    id: "cobol-java-record-" + randomUUID(), sourceLanguage: "cobol", targetLanguage: "java",
    strategy: "flat-cobol-01-record-to-java-record", targetRuntime: "Java 17+", sourcePaths: [sourcePath],
  });
  const changes = CodeChangeSetSchema.parse({
    schemaVersion: 1, generatedAt, generator: "cobol-java-record-pilot",
    sourceLanguage: "cobol", targetLanguage: "java", specId: spec.id,
    files: [{
      path: outputPath, action: "create", content: javaSource,
      sha256: createHash("sha256").update(javaSource).digest("hex"),
    }],
  });
  const validation = ValidationReportSchema.parse({
    schemaVersion: 1, status: "partial",
    checks: [
      { name: "单一 01 级记录", status: "passed", detail: record.name },
      { name: "PIC 类型映射", status: "passed", detail: fields.length + " 个普通字段已完成确定性映射。" },
      { name: "Java 编译", status: "not-run", detail: "转换阶段不会自动执行目标仓库构建或编译。" },
      { name: "行为等价", status: "not-run", detail: "尚无源系统基线和新旧程序差分测试。" },
    ],
    limitations: [
      "当前只支持一个平面 01 级记录及 02 至 49 级普通字段。",
      "不支持嵌套组、OCCURS、REDEFINES、FILLER、66/77/78/88 级、浮点 COMP-1/COMP-2、条件名和业务过程逻辑。",
      "数值类型映射只用于生成初始数据模型，不代表已证明 COBOL 与 Java 的存储、舍入和溢出行为等价。",
      "生成文件仅写入 .legacy-modernization/output/java，不修改源仓库文件。",
    ],
    requiredHumanReview: true,
  });
  return { ir, programIR, spec, changes, validation };
}
