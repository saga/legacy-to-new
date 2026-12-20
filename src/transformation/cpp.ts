import { createHash, randomUUID } from "node:crypto";
import { posix } from "node:path";
import {
  CodeChangeSetSchema,
  ProgramIRSchema,
  TransformationSpecSchema,
  ValidationReportSchema,
  type ProgramDeclarationIR,
  type ProgramExpressionIR,
  type ProgramIR,
  type ProgramMethodIR,
  type ProgramStatementIR,
  type TransformationSpec,
  type CodeChangeSet,
  type ValidationReport,
} from "../contracts/index.js";
import type { TreeSitterNode } from "../discovery/ast.js";
import { withCppSyntaxTree } from "../discovery/ast.js";
import { getTargetAdapter } from "./targets/registry.js";
import type { TargetDeclaration, TargetRenderOptions } from "./targets/types.js";

export type CppTargetLanguage = "java" | "python";

export interface CppTargetOptions extends TargetRenderOptions {
  typeMappings?: Record<string, string> | undefined;
}

export interface CppSourceUnit {
  path: string;
  source: string;
}

interface RawField {
  id: string;
  name: string;
  sourceType: string;
  visibility: "public" | "protected" | "private";
  source: { path: string; startLine: number; endLine: number };
}

interface RawMethod {
  id: string;
  name: string;
  sourceReturnType: string;
  visibility: "public" | "protected" | "private";
  parameters: Array<{ name: string; sourceType: string }>;
  hasBody: boolean;
  bodySupported: boolean;
  body: ProgramStatementIR[];
  calls: string[];
  controlFlow: string[];
  source: { path: string; startLine: number; endLine: number };
}

interface RawDeclaration {
  id: string;
  name: string;
  kind: "class" | "struct";
  source: { path: string; startLine: number; endLine: number };
  fields: RawField[];
  methods: RawMethod[];
}

interface RawDependency {
  specifier: string;
  kind: "system" | "local";
  targetPath?: string;
  source: { path: string; startLine: number; endLine: number };
}

interface ParsedCppFile {
  declarations: RawDeclaration[];
  dependencies: RawDependency[];
}

const CONTROL_FLOW_TYPES = new Set([
  "if_statement", "for_statement", "while_statement", "do_statement", "switch_statement",
  "return_statement", "throw_statement", "break_statement", "continue_statement",
]);
const EXPRESSION_TYPES = new Set([
  "identifier", "field_identifier", "this", "number_literal", "string_literal", "char_literal",
  "true", "false", "null", "binary_expression", "unary_expression", "field_expression",
  "call_expression", "parenthesized_expression",
]);

function sourceLocation(path: string, node: TreeSitterNode) {
  return {
    path,
    startLine: node.startPosition.row + 1,
    endLine: node.endPosition.row + 1,
  };
}

function findDescendant(node: TreeSitterNode, type: string): TreeSitterNode | undefined {
  if (node.type === type) return node;
  for (const child of node.namedChildren) {
    const found = findDescendant(child, type);
    if (found) return found;
  }
  return undefined;
}

function descendants(node: TreeSitterNode, predicate: (node: TreeSitterNode) => boolean): TreeSitterNode[] {
  const result: TreeSitterNode[] = [];
  const pending = [node];
  while (pending.length) {
    const current = pending.pop()!;
    if (predicate(current)) result.push(current);
    for (const child of current.namedChildren) pending.push(child);
  }
  return result;
}

function findIdentifier(node: TreeSitterNode): string | undefined {
  if (["identifier", "field_identifier"].includes(node.type)) return node.text;
  for (const child of node.namedChildren) {
    const name = findIdentifier(child);
    if (name) return name;
  }
  return undefined;
}

function toExpression(node: TreeSitterNode): ProgramExpressionIR {
  if (["identifier", "field_identifier", "this"].includes(node.type)) {
    return { kind: "identifier", value: node.text, children: [] };
  }
  if (["number_literal", "string_literal", "char_literal", "true", "false", "null"].includes(node.type)) {
    return { kind: "literal", value: node.text, children: [] };
  }
  if (node.type === "parenthesized_expression") {
    const child = node.namedChildren.find((item) => item.type !== "compound_statement");
    return { kind: "parenthesized", children: child ? [toExpression(child)] : [] };
  }
  if (node.type === "binary_expression" || node.type === "unary_expression") {
    const operator = node.childForFieldName("operator")?.text;
    const names = node.type === "binary_expression" ? ["left", "right"] : ["argument"];
    const children = names.map((name) => node.childForFieldName(name)).filter((item): item is TreeSitterNode => item !== null)
      .map(toExpression);
    return { kind: node.type === "binary_expression" ? "binary" : "unary", operator, children };
  }
  if (node.type === "field_expression") {
    const object = node.childForFieldName("argument");
    const member = node.childForFieldName("field");
    return {
      kind: "member",
      value: member?.text,
      operator: node.childForFieldName("operator")?.text,
      children: object ? [toExpression(object)] : [],
    };
  }
  if (node.type === "call_expression") {
    const callee = node.childForFieldName("function");
    const args = node.childForFieldName("arguments");
    return {
      kind: "call",
      children: [
        ...(callee ? [toExpression(callee)] : []),
        ...(args?.namedChildren.map(toExpression) ?? []),
      ],
    };
  }
  return { kind: "unsupported", value: node.type, children: [] };
}

function parseIncludeNodes(root: TreeSitterNode, path: string): RawDependency[] {
  const includes = descendants(root, (node) => node.type === "preproc_include");
  return includes.map((node) => {
    const angle = node.text.match(/#\s*include\s*<([^>]+)>/);
    const quoted = node.text.match(/#\s*include\s*"([^"]+)"/);
    const specifier = angle?.[1] ?? quoted?.[1];
    if (!specifier) throw new Error("无法识别 C++ include 指令：" + node.text);
    const dependency: RawDependency = {
      specifier,
      kind: angle ? "system" : "local",
      source: sourceLocation(path, node),
    };
    if (quoted) dependency.targetPath = posix.normalize(posix.join(posix.dirname(path), specifier));
    return dependency;
  });
}

function parseMethod(
  node: TreeSitterNode,
  path: string,
  visibility: RawField["visibility"],
  className: string,
): RawMethod {
  const declarator = findDescendant(node, "function_declarator");
  if (!declarator) throw new Error("无法从 C++ AST 中读取方法声明：" + node.text.slice(0, 200));
  const methodName = findIdentifier(declarator.childForFieldName("declarator") ?? declarator);
  if (!methodName) throw new Error("C++ 方法名称无法识别：" + node.text.slice(0, 200));
  if (methodName === className || methodName.startsWith("~")) {
    throw new Error("构造器和析构器暂不进入自动转换；需要单独设计对象生命周期映射：" + methodName);
  }
  if (descendants(node, (child) =>
    child.type === "storage_class_specifier" && child.text === "static" ||
    child.type === "virtual_specifier" || child.type === "pure_virtual_clause").length) {
    throw new Error("static、virtual、override 等 C++ 方法分派语义暂不支持：" + methodName);
  }
  const returnNode = node.childForFieldName("type");
  const sourceReturnType = returnNode?.text ?? "void";
  const parameterList = declarator.childForFieldName("parameters");
  const parameterNodes = parameterList?.namedChildren ?? [];
  if (parameterNodes.some((child) => child.type !== "parameter_declaration")) {
    throw new Error("C++ 可变参数、默认参数和显式对象参数尚不支持：" + methodName);
  }
  const parameters = parameterNodes.map((parameter) => {
      if (parameter.childForFieldName("default_value")) {
        throw new Error("C++ 默认参数暂不支持：" + parameter.text);
      }
      const type = parameter.childForFieldName("type");
      const parameterDeclarator = parameter.childForFieldName("declarator");
      if (!type || !parameterDeclarator || !["identifier", "field_identifier"].includes(parameterDeclarator.type)) {
        throw new Error("只支持具有名称的普通值参数，指针、引用和数组参数暂不支持：" + parameter.text);
      }
      return { name: parameterDeclarator.text, sourceType: type.text };
    });
  const body = node.childForFieldName("body");
  const bodyNodes = body?.namedChildren ?? [];
  const statements: ProgramStatementIR[] = bodyNodes.map((statement) => {
    const kind = statement.type === "return_statement" ? "return"
      : statement.type === "expression_statement" ? "expression"
      : statement.type === "if_statement" ? "if"
      : statement.type === "for_statement" ? "for"
      : statement.type === "while_statement" || statement.type === "do_statement" ? "while"
      : statement.type === "switch_statement" ? "switch"
      : statement.type === "throw_statement" ? "throw"
      : statement.type === "break_statement" ? "break"
      : statement.type === "continue_statement" ? "continue" : "other";
    const expressionNode = statement.type === "return_statement"
      ? statement.namedChildren[0]
      : statement.type === "expression_statement" ? statement.namedChildren[0] : undefined;
    return {
      kind,
      ...(expressionNode ? { expression: toExpression(expressionNode) } : {}),
      source: sourceLocation(path, statement),
    };
  });
  const bodySupported = Boolean(body) && (
    bodyNodes.length === 0 && sourceReturnType === "void" ||
    bodyNodes.length === 1 && bodyNodes[0]?.type === "return_statement" &&
      (sourceReturnType === "void" && bodyNodes[0].namedChildren.length === 0 ||
       sourceReturnType !== "void" && bodyNodes[0].namedChildren.length === 1 &&
        toExpression(bodyNodes[0].namedChildren[0]!).kind !== "unsupported")
  );
  const calls = body ? descendants(body, (child) => child.type === "call_expression")
    .map((call) => call.childForFieldName("function")?.text ?? call.text).filter(Boolean) : [];
  const controlFlow = body ? descendants(body, (child) => CONTROL_FLOW_TYPES.has(child.type))
    .map((item) => item.type) : [];
  return {
    id: randomUUID(),
    name: methodName,
    sourceReturnType,
    visibility,
    parameters,
    hasBody: Boolean(body),
    bodySupported,
    body: statements,
    calls: [...new Set(calls)],
    controlFlow,
    source: sourceLocation(path, node),
  };
}

async function parseCppFile(unit: CppSourceUnit): Promise<ParsedCppFile> {
  return withCppSyntaxTree(unit.source, (root) => {
    for (const topLevel of root.namedChildren) {
      if (topLevel.type === "comment" || topLevel.type === "preproc_include" ||
        topLevel.type === "class_specifier" || topLevel.type === "struct_specifier") continue;
      if (topLevel.type === "using_declaration" && /^using\s+namespace\s+std\s*;?$/.test(topLevel.text.trim())) continue;
      if (topLevel.type === "declaration" &&
        (findDescendant(topLevel, "class_specifier") || findDescendant(topLevel, "struct_specifier"))) continue;
      throw new Error("C++ 文件包含尚未进入项目 IR 的顶层语义，拒绝静默遗漏：" +
        topLevel.type + "：" + topLevel.text.slice(0, 160));
    }
    const classes = descendants(root, (node) => node.type === "class_specifier" || node.type === "struct_specifier");
    const declarations: RawDeclaration[] = [];
    for (const classNode of classes) {
      const name = classNode.childForFieldName("name")?.text;
      const body = classNode.childForFieldName("body");
      if (!name || !body) continue;
      if (classNode.namedChildren.some((child) => child.type === "base_class_clause")) {
        throw new Error("C++ 继承关系尚未进入目标语言映射：" + name);
      }
      const kind = classNode.type === "struct_specifier" ? "struct" : "class";
      let visibility: RawField["visibility"] = kind === "struct" ? "public" : "private";
      const fields: RawField[] = [];
      const methods: RawMethod[] = [];
      for (const member of body.namedChildren) {
        if (member.type === "access_specifier") {
          visibility = member.text.replace(":", "").trim() as RawField["visibility"];
          continue;
        }
        if (member.type === "function_definition" || member.type === "declaration" &&
          findDescendant(member, "function_declarator")) {
          methods.push(parseMethod(member, unit.path, visibility, name));
          continue;
        }
        if (member.type === "field_declaration") {
          if (findDescendant(member, "function_declarator")) {
            methods.push(parseMethod(member, unit.path, visibility, name));
            continue;
          }
          const typeNode = member.childForFieldName("type");
          const declarator = member.childForFieldName("declarator");
          if (!typeNode || !declarator) throw new Error("C++ 字段 AST 缺少类型或声明符：" + member.text);
          const declarators = member.namedChildren.filter((child) =>
            !(child.type === typeNode.type &&
              child.startPosition.row === typeNode.startPosition.row &&
              child.startPosition.column === typeNode.startPosition.column &&
              child.endPosition.row === typeNode.endPosition.row &&
              child.endPosition.column === typeNode.endPosition.column) &&
            child.type !== "attribute_specifier" && child.type !== "attribute_declaration");
          if (declarators.length !== 1) {
            throw new Error("C++ 一个字段声明中出现多个声明符或额外布局语义，当前拒绝自动拆分：" + member.text);
          }
          if (!["identifier", "field_identifier"].includes(declarator.type)) {
            throw new Error("C++ 指针、引用、数组和复杂声明符暂不支持：" + member.text);
          }
          if (member.childForFieldName("default_value") ||
            descendants(member, (child) => ["bitfield_clause", "storage_class_specifier", "type_qualifier"].includes(child.type)).length) {
            throw new Error("C++ 位域、初始化字段、static 和 const/volatile 字段暂不支持：" + member.text);
          }
          if (fields.some((field) => field.name === declarator.text)) {
            throw new Error("同一 C++ 类中字段重名：" + declarator.text);
          }
          fields.push({
            id: randomUUID(),
            name: declarator.text,
            sourceType: typeNode.text,
            visibility,
            source: sourceLocation(unit.path, member),
          });
          continue;
        }
        throw new Error("C++ 类中出现尚未建模的声明类型，拒绝静默忽略：" + member.type + "：" + member.text.slice(0, 160));
      }
      declarations.push({
        id: randomUUID(),
        name,
        kind,
        source: sourceLocation(unit.path, classNode),
        fields,
        methods,
      });
    }
    if (!declarations.length) throw new Error("C++ 源码没有可转换的 class/struct 定义：" + unit.path);
    return { declarations, dependencies: parseIncludeNodes(root, unit.path) };
  });
}

function mapType(
  sourceType: string,
  target: CppTargetLanguage,
  overrides: Record<string, string>,
  knownTypes: Set<string>,
  options: CppTargetOptions,
): { target: string; imports: string[] } {
  const normalized = sourceType.replace(/\s+/g, " ").trim();
  const custom = overrides[normalized];
  if (custom) {
    if (target === "java" && custom.includes(".")) return { target: custom.split(".").at(-1)!, imports: [custom] };
    if (target === "python" && custom.includes(".")) return { target: custom, imports: ["import " + custom.split(".")[0]!] };
    return { target: custom, imports: [] };
  }
  if (normalized === "void") return { target: target === "java" ? "void" : "None", imports: [] };
  const vector = normalized.match(/^(?:std::)?vector\s*<\s*(.+)\s*>$/);
  if (vector) {
    const element = mapType(vector[1]!, target, overrides, knownTypes, options);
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
    const inner = mapType(optional[1]!, target, overrides, knownTypes, options);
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
    short: "short", "short int": "short", "unsigned short": "int", int: "int",
    "signed int": "int", "unsigned int": "long", long: "long", "long int": "long",
    "long long": "long", "long long int": "long", "unsigned long": "BigInteger",
    "unsigned long long": "BigInteger", float: "float", double: "double",
    string: "String", "std::string": "String",
  };
  const pythonTypes: Record<string, string> = {
    bool: "bool", char: "str", "signed char": "int", "unsigned char": "int",
    short: "int", "short int": "int", "unsigned short": "int", int: "int",
    "signed int": "int", "unsigned int": "int", long: "int", "long int": "int",
    "long long": "int", "long long int": "int", "unsigned long": "int",
    "unsigned long long": "int", float: "float", double: "float",
    string: "str", "std::string": "str",
  };
  const mapped = (target === "java" ? javaTypes : pythonTypes)[normalized];
  if (mapped) return {
    target: mapped,
    imports: target === "java" && mapped === "BigInteger" ? ["java.math.BigInteger"] : [],
  };
  if (knownTypes.has(normalized)) {
    if (target === "java") return { target: normalized, imports: [] };
    const prefix = options.moduleName ? options.moduleName + "." : "";
    return { target: normalized, imports: ["from " + prefix + normalized + " import " + normalized] };
  }
  throw new Error("C++ 类型尚无内置映射或项目内声明，请在 transformation.json 中配置：" + normalized);
}

function validateIdentifier(name: string, target: CppTargetLanguage): void {
  const reserved = target === "java"
    ? new Set(["abstract", "assert", "boolean", "break", "byte", "case", "catch", "char", "class", "const", "continue", "default", "do", "double", "else", "enum", "extends", "final", "finally", "float", "for", "goto", "if", "implements", "import", "instanceof", "int", "interface", "long", "native", "new", "package", "private", "protected", "public", "return", "short", "static", "strictfp", "super", "switch", "synchronized", "this", "throw", "throws", "transient", "try", "void", "volatile", "while", "true", "false", "null", "_"])
    : new Set(["False", "None", "True", "and", "as", "assert", "async", "await", "break", "class", "continue", "def", "del", "elif", "else", "except", "finally", "for", "from", "global", "if", "import", "in", "is", "lambda", "nonlocal", "not", "or", "pass", "raise", "return", "try", "while", "with", "yield"]);
  if (reserved.has(name)) throw new Error("标识符是目标语言保留字，需人工映射：" + name);
}

export async function generateCppProject(
  sources: CppSourceUnit[],
  target: CppTargetLanguage,
  options: CppTargetOptions = {},
): Promise<{ ir: ProgramIR; programIR: ProgramIR; spec: TransformationSpec; changes: CodeChangeSet; validation: ValidationReport }> {
  if (!sources.length) throw new Error("至少需要一个 C++ 源文件。");
  const uniquePaths = new Set<string>();
  for (const source of sources) {
    if (uniquePaths.has(source.path)) throw new Error("C++ 转换源文件路径重复：" + source.path);
    uniquePaths.add(source.path);
  }
  const parsedFiles: ParsedCppFile[] = [];
  for (const source of sources) parsedFiles.push(await parseCppFile(source));

  const dependencies = parsedFiles.flatMap((file) => file.dependencies);
  const missingIncludes = dependencies.filter((dependency) =>
    dependency.kind === "local" && dependency.targetPath && !uniquePaths.has(dependency.targetPath));
  if (missingIncludes.length) {
    throw new Error("检测到未纳入本次转换的本地头文件，请同时传入这些依赖文件：" +
      [...new Set(missingIncludes.map((item) => item.targetPath!))].join("、"));
  }

  const rawDeclarations = parsedFiles.flatMap((file) => file.declarations);
  const names = new Set<string>();
  for (const declaration of rawDeclarations) {
    if (names.has(declaration.name)) throw new Error("本次转换中存在同名 C++ 类，当前不支持命名空间重名：" + declaration.name);
    names.add(declaration.name);
    validateIdentifier(declaration.name, target);
  }
  const targetDeclarations: TargetDeclaration[] = [];
  const declarations: ProgramDeclarationIR[] = [];
  for (const declaration of rawDeclarations) {
    const fields = declaration.fields.map((field) => {
      validateIdentifier(field.name, target);
      const mapped = mapType(field.sourceType, target, options.typeMappings ?? {}, names, options);
      return {
        id: field.id, name: field.name, sourceType: field.sourceType, targetType: mapped.target,
        visibility: field.visibility, source: field.source,
      };
    });
    const methods: ProgramMethodIR[] = [];
    const targetMethods: TargetDeclaration["methods"] = [];
    if (target === "python") {
      const methodNames = declaration.methods.map((method) => method.name);
      if (new Set(methodNames).size !== methodNames.length) {
        throw new Error("Python 不支持同一个类中的同名方法重载：" + declaration.name);
      }
    }
    for (const method of declaration.methods) {
      validateIdentifier(method.name, target);
      if (!method.bodySupported) {
        throw new Error("方法包含未支持的控制流或语句，已从 AST 中识别但不会生成错误代码：" +
          declaration.name + "." + method.name + "（" + method.controlFlow.join("、") + "）");
      }
      const returnType = mapType(method.sourceReturnType, target, options.typeMappings ?? {}, names, options).target;
      const parameters = method.parameters.map((parameter) => ({
        name: parameter.name,
        sourceType: parameter.sourceType,
        targetType: mapType(parameter.sourceType, target, options.typeMappings ?? {}, names, options).target,
      }));
      const methodIr: ProgramMethodIR = {
        id: method.id,
        name: method.name,
        sourceReturnType: method.sourceReturnType,
        targetReturnType: returnType,
        visibility: method.visibility,
        parameters,
        hasBody: method.hasBody,
        bodySupported: method.bodySupported,
        body: method.body,
        calls: method.calls,
        controlFlow: method.controlFlow,
        source: method.source,
      };
      methods.push(methodIr);
      targetMethods.push({
        name: method.name,
        returnType,
        visibility: method.visibility,
        parameters: parameters.map((parameter) => ({ name: parameter.name, type: parameter.targetType })),
        body: method.body,
      });
    }
    const programDeclaration: ProgramDeclarationIR = {
      id: declaration.id,
      name: declaration.name,
      kind: declaration.kind,
      source: declaration.source,
      fields,
      methods,
    };
    declarations.push(programDeclaration);
    const imports = fields.flatMap((field) => {
      const source = declaration.fields.find((item) => item.name === field.name)!;
      return mapType(source.sourceType, target, options.typeMappings ?? {}, names, options).imports;
    });
    for (const method of declaration.methods) {
      imports.push(...mapType(method.sourceReturnType, target, options.typeMappings ?? {}, names, options).imports);
      for (const parameter of method.parameters) {
        imports.push(...mapType(parameter.sourceType, target, options.typeMappings ?? {}, names, options).imports);
      }
    }
    targetDeclarations.push({
      declaration: programDeclaration,
      methods: targetMethods,
      imports,
    });
  }

  const ir = ProgramIRSchema.parse({
    schemaVersion: 1,
    programName: declarations.map((item) => item.name).join(", "),
    sourceLanguage: "cpp",
    sourceFiles: sources.map((item) => item.path),
    dependencies,
    declarations,
  });
  const adapter = getTargetAdapter(target);
  const renderOptions = {
    ...(options.packageName ? { packageName: options.packageName } : {}),
    ...(options.moduleName ? { moduleName: options.moduleName } : {}),
  };
  const files = targetDeclarations.map((declaration) => adapter.render(declaration, renderOptions));
  const spec = TransformationSpecSchema.parse({
    id: "cpp-project-" + randomUUID(),
    sourceLanguage: "cpp",
    targetLanguage: target,
    strategy: "tree-sitter-cpp-ast-to-shared-ir-to-target-adapter",
    targetRuntime: target === "java" ? "Java 17+" : "Python 3.10+",
    sourcePaths: sources.map((item) => item.path),
  });
  const changes = CodeChangeSetSchema.parse({
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    generator: "cpp-tree-sitter-project-to-" + target,
    sourceLanguage: "cpp",
    targetLanguage: target,
    specId: spec.id,
    files: files.map((file) => ({
      path: file.path,
      action: "create",
      content: file.content,
      sha256: createHash("sha256").update(file.content).digest("hex"),
    })),
  });
  const validation = ValidationReportSchema.parse({
    schemaVersion: 1,
    status: "partial",
    checks: [
      { name: "C++ Tree-sitter AST 解析", status: "passed", detail: sources.length + " 个源码文件，" + declarations.length + " 个类/结构体已进入共享 IR。" },
      { name: "字段、方法和调用关系提取", status: "passed", detail: declarations.reduce((sum, item) => sum + item.fields.length, 0) +
        " 个字段、" + declarations.reduce((sum, item) => sum + item.methods.length, 0) + " 个方法已保留来源位置、参数、调用和控制流节点。" },
      { name: "本地头文件依赖", status: "passed", detail: dependencies.filter((item) => item.kind === "local").length +
        " 个本地 include 均已显式纳入本次转换。" },
      { name: "目标语言编译或语法检查", status: "not-run", detail: "由工作区转换流程在临时目录执行目标语言检查。" },
      { name: "业务行为等价", status: "not-run", detail: "仅支持空方法和单 return 表达式；尚无新旧运行行为差分。" },
    ],
    limitations: [
      "当前支持单个或多个 class/struct，允许同一次转换处理显式提供的本地头文件依赖。",
      "字段支持简单值类型和已配置自定义类型；不支持指针、引用、数组、位域、初始化字段和继承。",
      "方法仅支持空 void 方法或单 return 表达式；if、循环、switch、异常、赋值语句等已进入 IR 诊断范围，但不会生成目标代码。",
      "不执行 C++ 预处理，不展开宏、模板实例化或条件编译；本地 include 必须显式传入。",
      "Python 无法强制执行 C++ public/protected/private 访问控制；不证明对象布局、ABI、并发或生命周期等价。",
    ],
    requiredHumanReview: true,
  });
  return { ir, programIR: ir, spec, changes, validation };
}

/** 兼容单文件调用；内部仍通过 Tree-sitter AST 和统一目标适配器执行。 */
export async function generateCppDataModel(
  source: string,
  sourcePath: string,
  target: CppTargetLanguage,
  options: CppTargetOptions = {},
) {
  return generateCppProject([{ path: sourcePath, source }], target, options);
}
