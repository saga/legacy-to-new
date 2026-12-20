import { createHash, randomUUID } from "node:crypto";
import {
  CodeChangeSetSchema, ProgramIRSchema, TransformationSpecSchema, ValidationReportSchema,
  type CodeChangeSet, type ProgramIR, type TransformationSpec, type ValidationReport,
} from "../contracts/index.js";

export type CppTargetLanguage = "java" | "python";

export interface CppTargetOptions {
  packageName?: string | undefined;
  moduleName?: string | undefined;
  typeMappings?: Record<string, string> | undefined;
}

interface ParsedCppField {
  name: string;
  sourceType: string;
  visibility: "public" | "protected" | "private";
  startLine: number;
  endLine: number;
}

interface ParsedCppRecord {
  kind: "class" | "struct";
  name: string;
  startLine: number;
  endLine: number;
  fields: ParsedCppField[];
}

interface MappedType {
  target: string;
  imports: string[];
}

const SUPPORTED_HEADERS = new Set(["string", "vector", "optional"]);
const JAVA_RESERVED = new Set([
  "abstract", "assert", "boolean", "break", "byte", "case", "catch", "char", "class",
  "const", "continue", "default", "do", "double", "else", "enum", "extends", "final",
  "finally", "float", "for", "goto", "if", "implements", "import", "instanceof", "int",
  "interface", "long", "native", "new", "package", "private", "protected", "public",
  "return", "short", "static", "strictfp", "super", "switch", "synchronized", "this",
  "throw", "throws", "transient", "try", "void", "volatile", "while", "true", "false",
  "null", "_",
]);
const PYTHON_RESERVED = new Set([
  "False", "None", "True", "and", "as", "assert", "async", "await", "break", "class",
  "continue", "def", "del", "elif", "else", "except", "finally", "for", "from",
  "global", "if", "import", "in", "is", "lambda", "nonlocal", "not", "or", "pass",
  "raise", "return", "try", "while", "with", "yield",
]);

function stripComments(source: string): string {
  let result = "";
  let state: "code" | "line" | "block" | "single" | "double" = "code";
  for (let index = 0; index < source.length; index += 1) {
    const current = source[index]!;
    const next = source[index + 1];
    if (state === "code") {
      if (current === "/" && next === "/") {
        result += "  ";
        index += 1;
        state = "line";
      } else if (current === "/" && next === "*") {
        result += "  ";
        index += 1;
        state = "block";
      } else {
        result += current;
        if (current === "'") state = "single";
        else if (current === '"') state = "double";
      }
    } else if (state === "line") {
      if (current === "\n") {
        result += "\n";
        state = "code";
      } else result += " ";
    } else if (state === "block") {
      if (current === "*" && next === "/") {
        result += "  ";
        index += 1;
        state = "code";
      } else result += current === "\n" ? "\n" : " ";
    } else {
      result += current;
      if (current === "\\") {
        if (next !== undefined) {
          result += next;
          index += 1;
        }
      } else if ((state === "single" && current === "'") || (state === "double" && current === '"')) {
        state = "code";
      }
    }
  }
  if (state === "block") throw new Error("C++ 源码包含未闭合的块注释。");
  return result;
}

function lineAt(source: string, offset: number): number {
  return source.slice(0, offset).split("\n").length;
}

function parseCppRecord(source: string): ParsedCppRecord {
  let cleaned = stripComments(source);
  const lines = cleaned.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const trimmed = line.trim();
    if (!trimmed.startsWith("#")) continue;
    const include = trimmed.match(/^#\s*include\s*[<"]([^>"]+)[>"]\s*$/);
    if (!include || !SUPPORTED_HEADERS.has(include[1]!)) {
      throw new Error("暂不支持该预处理指令；只接受 <string>、<vector>、<optional> 头文件。");
    }
    lines[index] = " ".repeat(line.length);
  }
  cleaned = lines.join("\n").replace(/using\s+namespace\s+std\s*;/g, (value) => " ".repeat(value.length));

  const declaration = cleaned.match(/^\s*(struct|class)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:final\s*)?\{([\s\S]*)\}\s*;\s*$/);
  if (!declaration || declaration.index === undefined) {
    throw new Error("只支持单文件、单个 class/struct 数据声明；命名空间、继承、模板和多声明文件暂不支持。");
  }
  const kind = declaration[1] as "class" | "struct";
  const name = declaration[2]!;
  const body = declaration[3]!;
  const opening = declaration[0].indexOf("{");
  const bodyOffset = declaration.index + opening + 1;
  const defaultVisibility = kind === "struct" ? "public" : "private";
  let visibility: "public" | "protected" | "private" = defaultVisibility;
  const fields: ParsedCppField[] = [];
  let consumed = 0;

  for (const chunk of body.split(";")) {
    const rawChunk = chunk;
    let statement = chunk.trim();
    const chunkOffset = body.indexOf(rawChunk, consumed);
    consumed = chunkOffset + rawChunk.length + 1;
    while (true) {
      const access = statement.match(/^(public|protected|private)\s*:\s*/);
      if (!access) break;
      visibility = access[1] as "public" | "protected" | "private";
      statement = statement.slice(access[0].length).trim();
    }
    if (!statement) continue;
    if (/(?:public|protected|private)\s*:/.test(statement)) {
      throw new Error("C++ 访问区段位置不合法，无法可靠确定成员可见性。");
    }
    if (/[(){}=*&#\[\]=]/.test(statement)) {
      throw new Error("只支持没有初始化表达式的普通数据成员；函数、构造器、指针、引用、数组和默认值暂不支持：" + statement);
    }
    const member = statement.match(/^(.+?)\s+([A-Za-z_][A-Za-z0-9_]*)$/);
    if (!member) throw new Error("无法识别 C++ 数据成员声明：" + statement);
    const sourceType = member[1]!.replace(/\s+/g, " ").trim();
    const memberName = member[2]!;
    if (/\b(static|constexpr|const|volatile|mutable|friend|typedef|using)\b/.test(sourceType)) {
      throw new Error("暂不支持带有存储或类型限定语义的成员：" + statement);
    }
    if (fields.some((field) => field.name === memberName)) {
      throw new Error("C++ 数据成员重名，无法安全转换：" + memberName);
    }
    const statementOffset = chunkOffset + rawChunk.indexOf(statement);
    const startLine = lineAt(cleaned, bodyOffset + Math.max(0, statementOffset));
    fields.push({ name: memberName, sourceType, visibility, startLine, endLine: startLine });
  }

  if (fields.length === 0) throw new Error("C++ class/struct 没有可转换的数据成员。");
  const declarationStart = declaration.index + declaration[0].search(/\S/);
  const declarationEnd = declaration.index + declaration[0].length;
  return {
    kind,
    name,
    startLine: lineAt(cleaned, declarationStart),
    endLine: lineAt(cleaned, declarationEnd),
    fields,
  };
}

function mapType(
  sourceType: string,
  target: CppTargetLanguage,
  overrides: Record<string, string>,
): MappedType {
  const normalized = sourceType.replace(/\s+/g, " ").trim();
  const custom = overrides[normalized];
  if (custom) {
    if (target === "java" && custom.includes(".")) {
      return { target: custom.split(".").at(-1)!, imports: [custom] };
    }
    if (target === "python" && custom.includes(".")) {
      return { target: custom, imports: ["import " + custom.split(".")[0]!] };
    }
    return { target: custom, imports: [] };
  }

  const vector = normalized.match(/^(?:std::)?vector\s*<\s*(.+)\s*>$/);
  if (vector) {
    const element = mapType(vector[1]!, target, overrides);
    if (target === "java") {
      const boxed = new Map([
        ["boolean", "Boolean"], ["byte", "Byte"], ["short", "Short"], ["int", "Integer"],
        ["long", "Long"], ["float", "Float"], ["double", "Double"], ["char", "Character"],
      ]).get(element.target) ?? element.target;
      return { target: "List<" + boxed + ">", imports: [...element.imports, "java.util.List"] };
    }
    return { target: "list[" + element.target + "]", imports: element.imports };
  }

  const optional = normalized.match(/^(?:std::)?optional\s*<\s*(.+)\s*>$/);
  if (optional) {
    const inner = mapType(optional[1]!, target, overrides);
    if (target === "java") {
      const boxed = new Map([
        ["boolean", "Boolean"], ["byte", "Byte"], ["short", "Short"], ["int", "Integer"],
        ["long", "Long"], ["float", "Float"], ["double", "Double"], ["char", "Character"],
      ]).get(inner.target) ?? inner.target;
      return { target: "Optional<" + boxed + ">", imports: [...inner.imports, "java.util.Optional"] };
    }
    return { target: inner.target + " | None", imports: inner.imports };
  }

  const javaTypes: Record<string, string> = {
    bool: "boolean", char: "byte", "signed char": "byte", "unsigned char": "short",
    short: "short", "short int": "short", "unsigned short": "int",
    int: "int", "signed int": "int", "unsigned int": "long",
    long: "long", "long int": "long", "long long": "long", "long long int": "long",
    "unsigned long": "BigInteger", "unsigned long long": "BigInteger",
    float: "float", double: "double",
    string: "String", "std::string": "String",
  };
  const pythonTypes: Record<string, string> = {
    bool: "bool", char: "str", "signed char": "int", "unsigned char": "int",
    short: "int", "short int": "int", "unsigned short": "int",
    int: "int", "signed int": "int", "unsigned int": "int",
    long: "int", "long int": "int", "long long": "int", "long long int": "int",
    "unsigned long": "int", "unsigned long long": "int",
    float: "float", double: "float",
    string: "str", "std::string": "str",
  };
  const mapped = (target === "java" ? javaTypes : pythonTypes)[normalized];
  if (!mapped) throw new Error("C++ 类型尚无内置映射，请在 transformation.json 的类型映射中显式配置：" + normalized);
  return {
    target: mapped,
    imports: target === "java" && mapped === "BigInteger" ? ["java.math.BigInteger"] : [],
  };
}

function validateIdentifier(name: string, target: CppTargetLanguage): void {
  const reserved = target === "java" ? JAVA_RESERVED : PYTHON_RESERVED;
  if (reserved.has(name)) throw new Error("成员名是目标语言保留字，需在源代码中重命名后再转换：" + name);
}

/** 将受限的 C++ class/struct 数据声明转换为 Java 或 Python 数据类。 */
export function generateCppDataModel(
  source: string,
  sourcePath: string,
  target: CppTargetLanguage,
  options: CppTargetOptions = {},
): { ir: ProgramIR; programIR: ProgramIR; spec: TransformationSpec; changes: CodeChangeSet; validation: ValidationReport } {
  const parsed = parseCppRecord(source);
  validateIdentifier(parsed.name, target);
  const fields = parsed.fields.map((field) => {
    validateIdentifier(field.name, target);
    const mapped = mapType(field.sourceType, target, options.typeMappings ?? {});
    return { ...field, targetType: mapped.target, imports: mapped.imports };
  });
  const sourceLocation = {
    path: sourcePath,
    startLine: parsed.startLine,
    endLine: parsed.endLine,
  };
  const ir = ProgramIRSchema.parse({
    schemaVersion: 1,
    programName: parsed.name,
    sourceLanguage: "cpp",
    sourceFiles: [sourcePath],
    declarations: [{
      id: randomUUID(),
      name: parsed.name,
      kind: parsed.kind,
      source: sourceLocation,
      fields: fields.map((field) => ({
        id: randomUUID(),
        name: field.name,
        sourceType: field.sourceType,
        targetType: field.targetType,
        visibility: field.visibility,
        source: { path: sourcePath, startLine: field.startLine, endLine: field.endLine },
      })),
    }],
  });

  const imports = [...new Set(fields.flatMap((field) => field.imports))].sort();
  let outputPath: string;
  let content: string;
  if (target === "java") {
    const packageName = options.packageName;
    if (packageName && !/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(packageName)) {
      throw new Error("Java packageName 必须是点分隔的合法包名。");
    }
    const packageLine = packageName ? ["package " + packageName + ";", ""] : [];
    const importLines = imports.map((name) => "import " + name + ";");
    const memberLines = fields.map((field) =>
      "    " + field.visibility + " " + field.targetType + " " + field.name + ";");
    content = [
      ...packageLine,
      ...importLines,
      ...(importLines.length ? [""] : []),
      "/** 由 legacy-to-new 生成；仅表示受支持的数据成员，不代表 C++ 行为等价。 */",
      "public class " + parsed.name + " {",
      ...memberLines,
      "}",
      "",
    ].join("\n");
    const packagePath = packageName ? packageName.replace(/\./g, "/") + "/" : "";
    outputPath = "output/java/" + packagePath + parsed.name + ".java";
  } else {
    const moduleName = options.moduleName ?? parsed.name.toLowerCase();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(moduleName)) {
      throw new Error("Python moduleName 必须是合法的模块名。");
    }
    const pythonImports = imports.map((name) => name.startsWith("import ") ? name : "import " + name);
    const args = fields.map((field) => field.name + ": " + field.targetType);
    const assignments = fields.map((field) => "        self." + field.name + " = " + field.name);
    content = [
      '"""由 legacy-to-new 生成；仅表示受支持的数据成员，不代表 C++ 行为等价。"""',
      ...pythonImports,
      ...(pythonImports.length ? [""] : []),
      "class " + parsed.name + ":",
      "    def __init__(self" + (args.length ? ", " + args.join(", ") : "") + ") -> None:",
      ...assignments,
      "",
    ].join("\n");
    outputPath = "output/python/" + moduleName + ".py";
  }

  const spec = TransformationSpecSchema.parse({
    id: "cpp-data-model-" + randomUUID(),
    sourceLanguage: "cpp",
    targetLanguage: target,
    strategy: "single-cpp-class-struct-data-members-to-target-model",
    targetRuntime: target === "java" ? "Java 17+" : "Python 3.10+",
    sourcePaths: [sourcePath],
  });
  const validation = ValidationReportSchema.parse({
    schemaVersion: 1,
    status: "partial",
    checks: [
      { name: "受限 C++ 数据声明解析", status: "passed", detail: "识别一个 class/struct 及其普通数据成员，并保留源行号和访问级别。" },
      { name: "目标类型映射", status: "passed", detail: "所有成员类型均有内置映射或显式配置映射。" },
      { name: "目标语言编译或语法检查", status: "not-run", detail: "尚未执行 javac 或 Python 编译器检查。" },
      { name: "业务行为等价", status: "not-run", detail: "字段模型转换不包含方法、控制流、内存布局和 ABI 等价证明。" },
    ],
    limitations: [
      "只支持一个 C++ class/struct 的普通数据成员。",
      "不支持方法、构造器、析构器、继承、模板、命名空间、宏、指针、引用、数组、联合体、位域和成员默认值。",
      "仅接受 <string>、<vector>、<optional> 头文件；不执行预处理，也不展开其他头文件。",
      "C++ 访问级别在 Python 中无法强制执行；目标语言类型映射不证明内存布局或运行时行为等价。",
    ],
    requiredHumanReview: true,
  });

  const changes = CodeChangeSetSchema.parse({
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    generator: "cpp-data-model-to-" + target,
    sourceLanguage: "cpp",
    targetLanguage: target,
    specId: spec.id,
    files: [{
      path: outputPath,
      action: "create",
      content,
      sha256: createHash("sha256").update(content).digest("hex"),
    }],
  });

  return { ir, programIR: ir, spec, changes, validation };
}
