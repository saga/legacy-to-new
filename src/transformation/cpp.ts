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
  type ProgramTypeRefIR,
  type ProgramTypeRelationshipIR,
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

type Visibility = "public" | "protected" | "private";
interface RawField {
  id: string;
  name: string;
  sourceType: string;
  visibility: Visibility;
  source: { path: string; startLine: number; endLine: number };
}
interface RawMethod {
  id: string;
  name: string;
  sourceReturnType: string;
  visibility: Visibility;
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
  typeParameters: string[];
  baseTypes: string[];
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
  "return_statement", "throw_statement", "break_statement", "continue_statement", "try_statement",
]);
const SUPPORTED_STATEMENTS = new Set([
  "block", "return", "expression", "variable", "if", "for", "while", "do", "try", "throw", "break", "continue",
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
  if (["identifier", "field_identifier", "type_identifier"].includes(node.type)) return node.text;
  for (const child of node.namedChildren) {
    const name = findIdentifier(child);
    if (name) return name;
  }
  return undefined;
}

function firstNamed(node: TreeSitterNode | null | undefined): TreeSitterNode | undefined {
  return node?.namedChildren.find((child) => child.type !== "comment");
}

function unwrapExpression(node: TreeSitterNode | null | undefined): TreeSitterNode | undefined {
  if (!node) return undefined;
  if (["condition_clause", "condition"].includes(node.type)) return firstNamed(node);
  return node;
}

function toExpression(node: TreeSitterNode): ProgramExpressionIR {
  if (["identifier", "field_identifier", "type_identifier", "namespace_identifier", "qualified_identifier", "this"].includes(node.type)) {
    return { kind: "identifier", value: node.text, children: [] };
  }
  if (["number_literal", "string_literal", "char_literal", "true", "false", "null", "nullptr"].includes(node.type)) {
    return { kind: "literal", value: node.text, children: [] };
  }
  if (node.type === "parenthesized_expression") {
    const child = firstNamed(node);
    return { kind: "parenthesized", children: child ? [toExpression(child)] : [] };
  }
  if (["binary_expression", "assignment_expression"].includes(node.type)) {
    const left = node.childForFieldName("left");
    const right = node.childForFieldName("right");
    const operator = node.childForFieldName("operator")?.text;
    return {
      kind: node.type === "assignment_expression" ? "assignment" : "binary",
      operator,
      children: [left, right].filter((item): item is TreeSitterNode => item !== null).map(toExpression),
    };
  }
  if (node.type === "conditional_expression") {
    const parts = ["condition", "consequence", "alternative"].map((name) => node.childForFieldName(name));
    return { kind: "conditional", children: parts.filter((item): item is TreeSitterNode => item !== null).map(toExpression) };
  }
  if (node.type === "unary_expression" || node.type === "update_expression") {
    const argument = node.childForFieldName("argument") ?? node.childForFieldName("operand") ?? firstNamed(node);
    const operator = node.childForFieldName("operator")?.text ??
      (node.text.includes("++") ? "++" : node.text.includes("--") ? "--" : undefined);
    const postfix = node.type === "update_expression" &&
      new RegExp("[A-Za-z0-9_)\\]]\\s*" + (operator === "++" ? "\\+\\+" : "--") + "$").test(node.text.trim());
    return {
      kind: node.type === "update_expression" ? "update" : "unary",
      operator,
      ...(node.type === "update_expression" ? { value: postfix ? "postfix" : "prefix" } : {}),
      children: argument ? [toExpression(argument)] : [],
    };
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
  if (node.type === "subscript_expression") {
    const object = node.childForFieldName("argument");
    const index = node.childForFieldName("index");
    return { kind: "subscript", children: [object, index].filter((item): item is TreeSitterNode => item !== null).map(toExpression) };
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

function expressionNode(node: TreeSitterNode): TreeSitterNode | undefined {
  return firstNamed(node);
}

function parseLocalVariable(node: TreeSitterNode, path: string): ProgramStatementIR {
  const typeNode = node.childForFieldName("type");
  const outerDeclarator = node.childForFieldName("declarator");
  if (!typeNode || !outerDeclarator) {
    return { kind: "other", body: [], alternateBody: [], catchClauses: [], source: sourceLocation(path, node) };
  }
  let nameNode = outerDeclarator;
  let initializer: TreeSitterNode | null = null;
  if (outerDeclarator.type === "init_declarator") {
    nameNode = outerDeclarator.childForFieldName("declarator") ?? outerDeclarator;
    initializer = outerDeclarator.childForFieldName("value");
  }
  if (!["identifier", "field_identifier"].includes(nameNode.type)) {
    return { kind: "other", body: [], alternateBody: [], catchClauses: [], source: sourceLocation(path, node) };
  }
  return {
    kind: "variable",
    name: nameNode.text,
    sourceType: typeNode.text,
    ...(initializer ? { expression: toExpression(initializer) } : {}),
    body: [],
    alternateBody: [],
    catchClauses: [],
    source: sourceLocation(path, node),
  };
}

function parseStatement(node: TreeSitterNode, path: string): ProgramStatementIR {
  const source = sourceLocation(path, node);
  const empty = {
    body: [] as ProgramStatementIR[],
    alternateBody: [] as ProgramStatementIR[],
    catchClauses: [] as ProgramStatementIR[],
    source,
  };
  if (node.type === "compound_statement") {
    return { kind: "block", ...empty, body: node.namedChildren.filter((child) => child.type !== "comment").map((child) => parseStatement(child, path)) };
  }
  if (node.type === "return_statement") {
    const value = expressionNode(node);
    return { kind: "return", ...empty, ...(value ? { expression: toExpression(value) } : {}) };
  }
  if (node.type === "expression_statement") {
    const value = expressionNode(node);
    return { kind: "expression", ...empty, ...(value ? { expression: toExpression(value) } : {}) };
  }
  if (node.type === "declaration") return parseLocalVariable(node, path);
  if (node.type === "if_statement") {
    const condition = unwrapExpression(node.childForFieldName("condition"));
    const consequence = node.childForFieldName("consequence") ?? node.namedChildren.find((child) =>
      child.type === "compound_statement" || child.type.endsWith("_statement"));
    const alternative = node.childForFieldName("alternative") ?? node.namedChildren.find((child) => child.type === "else_clause");
    const alternativeBodyNode = alternative?.type === "else_clause" ? firstNamed(alternative) : alternative;
    return {
      kind: "if",
      ...empty,
      ...(condition ? { condition: toExpression(condition) } : {}),
      body: consequence ? (consequence.type === "compound_statement"
        ? consequence.namedChildren.filter((child) => child.type !== "comment").map((child) => parseStatement(child, path))
        : [parseStatement(consequence, path)]) : [],
      alternateBody: alternativeBodyNode ? (alternativeBodyNode.type === "compound_statement"
        ? alternativeBodyNode.namedChildren.filter((child) => child.type !== "comment").map((child) => parseStatement(child, path))
        : [parseStatement(alternativeBodyNode, path)]) : [],
    };
  }
  if (node.type === "while_statement" || node.type === "do_statement") {
    const condition = unwrapExpression(node.childForFieldName("condition"));
    const bodyNode = node.childForFieldName("body") ?? node.namedChildren.find((child) => child.type === "compound_statement");
    return {
      kind: node.type === "do_statement" ? "do" : "while",
      ...empty,
      ...(condition ? { condition: toExpression(condition) } : {}),
      body: bodyNode ? (bodyNode.type === "compound_statement"
        ? bodyNode.namedChildren.filter((child) => child.type !== "comment").map((child) => parseStatement(child, path))
        : [parseStatement(bodyNode, path)]) : [],
    };
  }
  if (node.type === "for_statement") {
    const initializerNode = node.childForFieldName("initializer") ?? node.namedChildren.find((child) =>
      child.type === "declaration" || child.type === "expression_statement");
    const condition = unwrapExpression(node.childForFieldName("condition"));
    const updateNode = node.childForFieldName("update");
    const bodyNode = node.childForFieldName("body");
    let initializer: ProgramStatementIR | undefined;
    if (initializerNode) {
      initializer = initializerNode.type === "declaration" ? parseLocalVariable(initializerNode, path)
        : initializerNode.type === "expression_statement" ? parseStatement(initializerNode, path)
        : { kind: "expression", ...empty, ...(expressionNode(initializerNode) ? { expression: toExpression(expressionNode(initializerNode)!) } : {}) };
    }
    return {
      kind: "for",
      ...empty,
      ...(initializer ? { initializer } : {}),
      ...(condition ? { condition: toExpression(condition) } : {}),
      ...(updateNode ? { update: toExpression(updateNode) } : {}),
      body: bodyNode ? (bodyNode.type === "compound_statement"
        ? bodyNode.namedChildren.filter((child) => child.type !== "comment").map((child) => parseStatement(child, path))
        : [parseStatement(bodyNode, path)]) : [],
    };
  }
  if (node.type === "try_statement") {
    const bodyNode = node.childForFieldName("body") ?? node.namedChildren.find((child) => child.type === "compound_statement");
    const catches = node.namedChildren.filter((child) => child.type === "catch_clause").map((clause) => {
      const parameters = clause.childForFieldName("parameters");
      const parameter = parameters?.type === "parameter_declaration"
        ? parameters : findDescendant(parameters ?? clause, "parameter_declaration");
      const type = parameter?.childForFieldName("type")?.text;
      const declarator = parameter?.childForFieldName("declarator");
      const name = declarator ? findIdentifier(declarator) : undefined;
      const catchBody = clause.childForFieldName("body") ?? clause.namedChildren.find((child) => child.type === "compound_statement");
      return {
        ...(type ? { type } : {}),
        ...(name ? { name } : {}),
        body: catchBody ? catchBody.namedChildren.filter((child) => child.type !== "comment").map((child) => parseStatement(child, path)) : [],
      };
    });
    return {
      kind: "try",
      ...empty,
      body: bodyNode ? bodyNode.namedChildren.filter((child) => child.type !== "comment").map((child) => parseStatement(child, path)) : [],
      catchClauses: catches,
    };
  }
  if (node.type === "throw_statement") {
    const value = expressionNode(node);
    return { kind: "throw", ...empty, ...(value ? { expression: toExpression(value) } : {}) };
  }
  if (node.type === "break_statement") return { kind: "break", ...empty };
  if (node.type === "continue_statement") return { kind: "continue", ...empty };
  return { kind: "other", ...empty };
}

function statementIsSupported(statement: ProgramStatementIR): boolean {
  if (!SUPPORTED_STATEMENTS.has(statement.kind)) return false;
  const expressions = [statement.expression, statement.condition, statement.update].filter(
    (item): item is ProgramExpressionIR => item !== undefined,
  );
  if (statement.initializer && !statementIsSupported(statement.initializer)) return false;
  if (expressions.some((item) => !expressionIsSupported(item))) return false;
  if (!statement.body.every(statementIsSupported) || !statement.alternateBody.every(statementIsSupported)) return false;
  return statement.catchClauses.every((clause) => clause.body.every(statementIsSupported));
}

function expressionIsSupported(expression: ProgramExpressionIR): boolean {
  return expression.kind !== "unsupported" && expression.children.every(expressionIsSupported);
}

function collectControlFlow(statements: ProgramStatementIR[]): string[] {
  const result: string[] = [];
  const visit = (items: ProgramStatementIR[]): void => {
    for (const item of items) {
      if (item.kind !== "expression" && item.kind !== "variable" && item.kind !== "block") result.push(item.kind);
      if (item.initializer) visit([item.initializer]);
      visit(item.body);
      visit(item.alternateBody);
      for (const clause of item.catchClauses) visit(clause.body);
    }
  };
  visit(statements);
  return [...new Set(result)];
}

function collectCalls(node: TreeSitterNode): string[] {
  return [...new Set(descendants(node, (child) => child.type === "call_expression")
    .map((call) => call.childForFieldName("function")?.text ?? call.text).filter(Boolean))];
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

function parseMethod(node: TreeSitterNode, path: string, visibility: Visibility, className: string): RawMethod {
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
  const sourceReturnType = node.childForFieldName("type")?.text ?? "void";
  const parameterList = declarator.childForFieldName("parameters");
  const parameterNodes = parameterList?.namedChildren ?? [];
  if (parameterNodes.some((child) => child.type !== "parameter_declaration")) {
    throw new Error("C++ 可变参数、默认参数和显式对象参数尚不支持：" + methodName);
  }
  const parameters = parameterNodes.map((parameter) => {
    if (parameter.childForFieldName("default_value")) throw new Error("C++ 默认参数暂不支持：" + parameter.text);
    const type = parameter.childForFieldName("type");
    const parameterDeclarator = parameter.childForFieldName("declarator");
    if (!type || !parameterDeclarator || !["identifier", "field_identifier"].includes(parameterDeclarator.type)) {
      throw new Error("只支持具有名称的普通值参数，指针、引用和数组参数暂不支持：" + parameter.text);
    }
    return { name: parameterDeclarator.text, sourceType: type.text };
  });
  const bodyNode = node.childForFieldName("body");
  const body = bodyNode?.namedChildren.filter((child) => child.type !== "comment").map((statement) => parseStatement(statement, path)) ?? [];
  const bodySupported = Boolean(bodyNode) && body.every(statementIsSupported);
  return {
    id: randomUUID(),
    name: methodName,
    sourceReturnType,
    visibility,
    parameters,
    hasBody: Boolean(bodyNode),
    bodySupported,
    body,
    calls: bodyNode ? collectCalls(bodyNode) : [],
    controlFlow: collectControlFlow(body),
    source: sourceLocation(path, node),
  };
}

function parseTemplateParameters(node: TreeSitterNode): string[] {
  const list = findDescendant(node, "template_parameter_list");
  if (!list) return [];
  return list.namedChildren.map((parameter) => {
    if (parameter.type !== "type_parameter_declaration" && parameter.type !== "optional_type_parameter_declaration") {
      throw new Error("当前仅支持类型参数形式的 C++ class template：" + parameter.text);
    }
    const name = parameter.childForFieldName("name")?.text ?? findIdentifier(parameter);
    if (!name) throw new Error("C++ 模板类型参数缺少名称：" + parameter.text);
    return name;
  });
}

function parseBaseTypes(node: TreeSitterNode, declarationKind: "class" | "struct", name: string): string[] {
  const clause = findDescendant(node, "base_class_clause");
  if (!clause) return [];
  const defaultAccess = declarationKind === "struct" ? "public" : "private";
  let access: string = defaultAccess;
  let virtualBase = false;
  const result: string[] = [];
  for (const child of clause.children) {
    if (child.type === "access_specifier") {
      access = child.text.trim();
      continue;
    }
    if (child.text === ",") {
      access = defaultAccess;
      virtualBase = false;
      continue;
    }
    if (!child.isNamed && child.text === "virtual") {
      virtualBase = true;
      continue;
    }
    if (!child.isNamed || !["type_identifier", "qualified_identifier", "template_type"].includes(child.type)) continue;
    const type = child.text.trim();
    if (virtualBase) throw new Error("C++ 虚继承暂不支持：" + name + " : " + type);
    if (access !== "public") {
      throw new Error("当前仅支持 public C++ 继承，避免改变 protected/private 继承语义：" + name + " : " + type);
    }
    if (!/^[A-Za-z_][A-Za-z0-9_:]*(?:\\s*<.*>)?$/.test(type)) {
      throw new Error("C++ 基类包含尚未建模的复杂类型：" + name + " : " + type);
    }
    result.push(type);
    virtualBase = false;
  }
  if (!result.length && clause.text.trim()) {
    throw new Error("无法从 C++ 基类语法节点中解析类型：" + name + " : " + clause.text);
  }
  return result;
}
async function parseCppFile(unit: CppSourceUnit): Promise<ParsedCppFile> {
  return withCppSyntaxTree(unit.source, (root) => {
    for (const topLevel of root.namedChildren) {
      if (topLevel.type === "comment" || topLevel.type === "preproc_include" ||
        topLevel.type === "class_specifier" || topLevel.type === "struct_specifier") continue;
      if (topLevel.type === "template_declaration" &&
        (findDescendant(topLevel, "class_specifier") || findDescendant(topLevel, "struct_specifier"))) continue;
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
      const kind = classNode.type === "struct_specifier" ? "struct" : "class";
      const templateParent = classNode.parent?.type === "template_declaration" ? classNode.parent : undefined;
      const typeParameters = templateParent ? parseTemplateParameters(templateParent) : [];
      const baseTypes = parseBaseTypes(classNode, kind, name);
      if (kind === "class" && baseTypes.length && classNode.namedChildren.some((child) =>
        child.type === "base_class_clause" && child.namedChildren.some((base) => !/^public\b/.test(base.text.trim())))) {
        throw new Error("C++ class 的默认私有继承暂不支持：" + name);
      }
      let visibility: Visibility = kind === "struct" ? "public" : "private";
      const fields: RawField[] = [];
      const methods: RawMethod[] = [];
      for (const member of body.namedChildren) {
        if (member.type === "access_specifier") {
          visibility = member.text.replace(":", "").trim() as Visibility;
          continue;
        }
        if (member.type === "function_definition" || member.type === "declaration" &&
          findDescendant(member, "function_declarator")) {
          methods.push(parseMethod(member, unit.path, visibility, name));
          continue;
        }
        if (member.type === "template_declaration") {
          throw new Error("类成员模板方法暂不支持：" + name + "：" + member.text.slice(0, 160));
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
          if (declarators.length !== 1) throw new Error("C++ 一个字段声明中出现多个声明符或额外布局语义，当前拒绝自动拆分：" + member.text);
          if (!["identifier", "field_identifier"].includes(declarator.type)) {
            throw new Error("C++ 指针、引用、数组和复杂声明符暂不支持：" + member.text);
          }
          if (member.childForFieldName("default_value") ||
            descendants(member, (child) => ["bitfield_clause", "storage_class_specifier", "type_qualifier"].includes(child.type)).length) {
            throw new Error("C++ 位域、初始化字段、static 和 const/volatile 字段暂不支持：" + member.text);
          }
          if (fields.some((field) => field.name === declarator.text)) throw new Error("同一 C++ 类中字段重名：" + declarator.text);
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
        typeParameters,
        baseTypes,
        source: sourceLocation(unit.path, classNode),
        fields,
        methods,
      });
    }
    if (!declarations.length) throw new Error("C++ 源码没有可转换的 class/struct 定义：" + unit.path);
    return { declarations, dependencies: parseIncludeNodes(root, unit.path) };
  });
}

function splitTemplateArguments(value: string): string[] {
  const result: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (character === "<") depth += 1;
    else if (character === ">") depth -= 1;
    else if (character === "," && depth === 0) {
      result.push(value.slice(start, index).trim());
      start = index + 1;
    }
  }
  result.push(value.slice(start).trim());
  return result.filter(Boolean);
}

function toTypeRef(sourceType: string): ProgramTypeRefIR {
  let normalized = sourceType.trim();
  const qualifiers = ["const", "volatile", "typename", "class", "struct"].filter((item) => {
    const found = new RegExp("\\b" + item + "\\b").test(normalized);
    normalized = normalized.replace(new RegExp("\\b" + item + "\\b", "g"), "").trim();
    return found;
  });
  if (normalized.endsWith("*")) return { kind: "pointer", name: normalized.replace(/\*+$/, "").trim(), arguments: [], qualifiers };
  if (normalized.endsWith("&")) return { kind: "reference", name: normalized.replace(/&+$/, "").trim(), arguments: [], qualifiers };
  if (normalized.endsWith("]")) return { kind: "array", name: normalized, arguments: [], qualifiers };
  const generic = normalized.match(/^([^<>]+)<(.+)>$/);
  if (generic) {
    const base = generic[1]!.replace(/^std::/, "");
    const kind = base === "optional" ? "optional" : "generic";
    return { kind, name: base, arguments: splitTemplateArguments(generic[2]!).map(toTypeRef), qualifiers };
  }
  const builtin = new Set(["void", "bool", "char", "signed char", "unsigned char", "short", "short int",
    "unsigned short", "int", "signed int", "unsigned int", "long", "long int", "long long",
    "long long int", "unsigned long", "unsigned long long", "float", "double", "std::string", "string"]);
  return { kind: builtin.has(normalized) ? "builtin" : "named", name: normalized, arguments: [], qualifiers };
}

function mapType(
  sourceType: string,
  target: CppTargetLanguage,
  overrides: Record<string, string>,
  knownTypes: Set<string>,
  options: CppTargetOptions,
  templateParameters: ReadonlySet<string> = new Set<string>(),
): { target: string; imports: string[] } {
  const normalized = sourceType.replace(/\s+/g, " ").trim();
  if (templateParameters.has(normalized)) return { target: normalized, imports: [] };
  const custom = overrides[normalized];
  if (custom) {
    if (target === "java" && custom.includes(".")) return { target: custom.split(".").at(-1)!, imports: [custom] };
    if (target === "python" && custom.includes(".")) return { target: custom, imports: ["import " + custom.split(".")[0]!] };
    return { target: custom, imports: [] };
  }
  if (normalized === "void") return { target: target === "java" ? "void" : "None", imports: [] };
  const vector = normalized.match(/^(?:std::)?vector\s*<\s*(.+)\s*>$/);
  if (vector) {
    const element = mapType(vector[1]!, target, overrides, knownTypes, options, templateParameters);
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
    const inner = mapType(optional[1]!, target, overrides, knownTypes, options, templateParameters);
    if (target === "java") {
      const boxed = new Map([
        ["boolean", "Boolean"], ["byte", "Byte"], ["short", "Short"], ["int", "Integer"],
        ["long", "Long"], ["float", "Float"], ["double", "Double"], ["char", "Character"],
      ]).get(inner.target) ?? inner.target;
      return { target: "Optional<" + boxed + ">", imports: [...inner.imports, "java.util.Optional"] };
    }
    return { target: inner.target + " | None", imports: inner.imports };
  }
  const generic = normalized.match(/^([A-Za-z_][A-Za-z0-9_:]*)\s*<\s*(.+)\s*>$/);
  if (generic) {
    const base = generic[1]!.replace(/^.*::/, "");
    if (knownTypes.has(base)) {
      const mappedBase = mapType(base, target, overrides, knownTypes, options, templateParameters);
      const mappedArguments = splitTemplateArguments(generic[2]!).map((item) =>
        mapType(item, target, overrides, knownTypes, options, templateParameters));
      return {
        target: mappedBase.target + (target === "java" ? "<" : "[") + mappedArguments.map((item) => item.target).join(", ") +
          (target === "java" ? ">" : "]"),
        imports: [...mappedBase.imports, ...mappedArguments.flatMap((item) => item.imports)],
      };
    }
  }
  const javaTypes: Record<string, string> = {
    bool: "boolean", char: "byte", "signed char": "byte", "unsigned char": "short",
    short: "short", "short int": "short", "unsigned short": "int", int: "int",
    "signed int": "int", "unsigned int": "long", long: "long", "long int": "long",
    "long long": "long", "long long int": "long", "unsigned long": "BigInteger",
    "unsigned long long": "BigInteger", float: "float", double: "double",
    string: "String", "std::string": "String", "std::exception": "RuntimeException",
  };
  const pythonTypes: Record<string, string> = {
    bool: "bool", char: "str", "signed char": "int", "unsigned char": "int",
    short: "int", "short int": "int", "unsigned short": "int", int: "int",
    "signed int": "int", "unsigned int": "int", long: "int", "long int": "int",
    "long long": "int", "long long int": "int", "unsigned long": "int",
    "unsigned long long": "int", float: "float", double: "float",
    string: "str", "std::string": "str", "std::exception": "Exception",
  };
  const mapped = (target === "java" ? javaTypes : pythonTypes)[normalized];
  if (mapped) return {
    target: mapped,
    imports: target === "java" && mapped === "BigInteger" ? ["java.math.BigInteger"] : [],
  };
  const normalizedName = normalized.replace(/^.*::/, "");
  if (knownTypes.has(normalizedName)) {
    if (target === "java") return { target: normalizedName, imports: [] };
    const prefix = options.moduleName ? options.moduleName + "." : "";
    const selfType = options.moduleName ? [...knownTypes].includes(normalizedName) : false;
    return { target: normalizedName, imports: selfType ? ["from " + prefix + normalizedName + " import " + normalizedName] : [] };
  }
  throw new Error("C++ 类型尚无内置映射或项目内声明，请在 transformation.json 中配置：" + normalized);
}

function validateIdentifier(name: string, target: CppTargetLanguage): void {
  const reserved = target === "java"
    ? new Set(["abstract", "assert", "boolean", "break", "byte", "case", "catch", "char", "class", "const", "continue", "default", "do", "double", "else", "enum", "extends", "final", "finally", "float", "for", "goto", "if", "implements", "import", "instanceof", "int", "interface", "long", "native", "new", "package", "private", "protected", "public", "return", "short", "static", "strictfp", "super", "switch", "synchronized", "this", "throw", "throws", "transient", "try", "void", "volatile", "while", "true", "false", "null", "_"])
    : new Set(["False", "None", "True", "and", "as", "assert", "async", "await", "break", "class", "continue", "def", "del", "elif", "else", "except", "finally", "for", "from", "global", "if", "import", "in", "is", "lambda", "nonlocal", "not", "or", "pass", "raise", "return", "try", "while", "with", "yield"]);
  if (reserved.has(name)) throw new Error("标识符是目标语言保留字，需人工映射：" + name);
}

function mapStatementTypes(
  statement: ProgramStatementIR,
  target: CppTargetLanguage,
  overrides: Record<string, string>,
  knownTypes: Set<string>,
  options: CppTargetOptions,
  templateParameters: ReadonlySet<string>,
): { statement: ProgramStatementIR; imports: string[] } {
  const imports: string[] = [];
  let initializer: ProgramStatementIR | undefined;
  if (statement.initializer) {
    const mapped = mapStatementTypes(statement.initializer, target, overrides, knownTypes, options, templateParameters);
    initializer = mapped.statement;
    imports.push(...mapped.imports);
  }
  const body = statement.body.map((item) => {
    const mapped = mapStatementTypes(item, target, overrides, knownTypes, options, templateParameters);
    imports.push(...mapped.imports);
    return mapped.statement;
  });
  const alternateBody = statement.alternateBody.map((item) => {
    const mapped = mapStatementTypes(item, target, overrides, knownTypes, options, templateParameters);
    imports.push(...mapped.imports);
    return mapped.statement;
  });
  const catchClauses = statement.catchClauses.map((clause) => {
    let targetType: string | undefined;
    if (clause.type) {
      const mapped = mapType(clause.type, target, overrides, knownTypes, options, templateParameters);
      targetType = mapped.target;
      imports.push(...mapped.imports);
    }
    const catchBody = clause.body.map((item) => {
      const mapped = mapStatementTypes(item, target, overrides, knownTypes, options, templateParameters);
      imports.push(...mapped.imports);
      return mapped.statement;
    });
    return { ...clause, ...(targetType ? { targetType } : {}), body: catchBody };
  });
  let targetType: string | undefined;
  if (statement.kind === "variable" && statement.sourceType) {
    const mapped = mapType(statement.sourceType, target, overrides, knownTypes, options, templateParameters);
    targetType = mapped.target;
    imports.push(...mapped.imports);
  }
  return {
    statement: {
      ...statement,
      ...(initializer ? { initializer } : {}),
      body,
      alternateBody,
      catchClauses,
      ...(targetType ? { targetType } : {}),
    },
    imports,
  };
}

function referencedTypeName(sourceType: string, knownTypes: Set<string>): string | undefined {
  const normalized = sourceType.replace(/<.*>/, "").replace(/^.*::/, "").trim();
  return knownTypes.has(normalized) ? normalized : undefined;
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
  const templateParameters = new Set(rawDeclarations.flatMap((item) => item.typeParameters));
  for (const declaration of rawDeclarations) {
    if (names.has(declaration.name)) throw new Error("本次转换中存在同名 C++ 类，当前不支持命名空间重名：" + declaration.name);
    names.add(declaration.name);
    declaration.typeParameters.forEach((parameter) => names.add(parameter));
    validateIdentifier(declaration.name, target);
  }
  const rawTypeNames = new Set(rawDeclarations.map((item) => item.name));
  const declarations: ProgramDeclarationIR[] = [];
  const targetDeclarations: TargetDeclaration[] = [];
  const relationships: ProgramTypeRelationshipIR[] = [];
  for (const declaration of rawDeclarations) {
    const fields = declaration.fields.map((field) => {
      validateIdentifier(field.name, target);
      const mapped = mapType(field.sourceType, target, options.typeMappings ?? {}, names, options, templateParameters);
      const referenced = referencedTypeName(field.sourceType, rawTypeNames);
      if (referenced) relationships.push({
        fromDeclaration: declaration.name, targetType: referenced, kind: "field", source: field.source,
      });
      return {
        id: field.id, name: field.name, sourceType: field.sourceType, targetType: mapped.target,
        typeRef: toTypeRef(field.sourceType), visibility: field.visibility, source: field.source,
      };
    });
    const methods: ProgramMethodIR[] = [];
    const targetMethods: TargetDeclaration["methods"] = [];
    if (target === "python") {
      const methodNames = declaration.methods.map((method) => method.name);
      if (new Set(methodNames).size !== methodNames.length) throw new Error("Python 不支持同一个类中的同名方法重载：" + declaration.name);
    }
    for (const method of declaration.methods) {
      validateIdentifier(method.name, target);
      if (!method.hasBody || !method.bodySupported) {
        throw new Error("方法体存在未建模语句或仅有声明而无定义；为避免生成空方法或丢失语义，已拒绝转换：" +
          declaration.name + "." + method.name + "（" + method.controlFlow.join("、") + "）");
      }
      const returnType = mapType(method.sourceReturnType, target, options.typeMappings ?? {}, names, options, templateParameters);
      const parameters = method.parameters.map((parameter) => {
        const mapped = mapType(parameter.sourceType, target, options.typeMappings ?? {}, names, options, templateParameters);
        const referenced = referencedTypeName(parameter.sourceType, rawTypeNames);
        if (referenced) relationships.push({
          fromDeclaration: declaration.name, targetType: referenced, kind: "parameter", source: method.source,
        });
        return {
          name: parameter.name,
          sourceType: parameter.sourceType,
          targetType: mapped.target,
          typeRef: toTypeRef(parameter.sourceType),
        };
      });
      const body = method.body.map((statement) => {
        const mapped = mapStatementTypes(statement, target, options.typeMappings ?? {}, names, options, templateParameters);
        return mapped.statement;
      });
      const methodIr: ProgramMethodIR = {
        id: method.id,
        name: method.name,
        sourceReturnType: method.sourceReturnType,
        targetReturnType: returnType.target,
        returnTypeRef: toTypeRef(method.sourceReturnType),
        visibility: method.visibility,
        parameters,
        hasBody: method.hasBody,
        bodySupported: method.bodySupported,
        body,
        calls: method.calls,
        controlFlow: method.controlFlow,
        source: method.source,
      };
      methods.push(methodIr);
      const targetBody = body;
      targetMethods.push({
        name: method.name,
        returnType: returnType.target,
        visibility: method.visibility,
        parameters: parameters.map((parameter) => ({ name: parameter.name, type: parameter.targetType })),
        body: targetBody,
      });
      const returnReference = referencedTypeName(method.sourceReturnType, rawTypeNames);
      if (returnReference) relationships.push({
        fromDeclaration: declaration.name, targetType: returnReference, kind: "return", source: method.source,
      });
    }
    const baseTypes = declaration.baseTypes.map((baseType) => {
      const mapped = mapType(baseType, target, options.typeMappings ?? {}, names, options);
      relationships.push({
        fromDeclaration: declaration.name,
        targetType: baseType,
        kind: "extends",
        source: declaration.source,
      });
      return mapped.target;
    });
    const programDeclaration: ProgramDeclarationIR = {
      id: declaration.id,
      name: declaration.name,
      kind: declaration.kind,
      typeParameters: declaration.typeParameters,
      baseTypes: declaration.baseTypes,
      source: declaration.source,
      fields,
      methods,
    };
    declarations.push(programDeclaration);
    const imports = fields.flatMap((field) => {
      const original = declaration.fields.find((item) => item.name === field.name)!;
      return mapType(original.sourceType, target, options.typeMappings ?? {}, names, options, templateParameters).imports;
    });
    for (const method of declaration.methods) {
      imports.push(...mapType(method.sourceReturnType, target, options.typeMappings ?? {}, names, options).imports);
      for (const parameter of method.parameters) imports.push(...mapType(parameter.sourceType, target, options.typeMappings ?? {}, names, options).imports);
      for (const statement of methods.find((item) => item.name === method.name)!.body) {
        const collectImports = (item: ProgramStatementIR): void => {
          if (item.sourceType) imports.push(...mapType(item.sourceType, target, options.typeMappings ?? {}, names, options, templateParameters).imports);
          item.body.forEach(collectImports);
          item.alternateBody.forEach(collectImports);
          if (item.initializer) collectImports(item.initializer);
          item.catchClauses.forEach((clause) => {
            if (clause.type) imports.push(...mapType(clause.type, target, options.typeMappings ?? {}, names, options, templateParameters).imports);
            clause.body.forEach(collectImports);
          });
        };
        collectImports(statement);
      }
    }
    for (const base of declaration.baseTypes) imports.push(...mapType(base, target, options.typeMappings ?? {}, names, options, templateParameters).imports);
    targetDeclarations.push({
      declaration: programDeclaration,
      methods: targetMethods,
      imports,
      baseTypes,
    });
  }

  const ir = ProgramIRSchema.parse({
    schemaVersion: 1,
    programName: declarations.map((item) => item.name).join(", "),
    sourceLanguage: "cpp",
    sourceFiles: sources.map((item) => item.path),
    dependencies,
    typeRelationships: relationships,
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
    strategy: "tree-sitter-cpp-ast-to-language-neutral-ir-to-target-adapter",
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
  const statementCount = declarations.reduce((sum, item) =>
    sum + item.methods.reduce((methodSum, method) => methodSum + method.body.length, 0), 0);
  const validation = ValidationReportSchema.parse({
    schemaVersion: 1,
    status: "partial",
    checks: [
      { name: "C++ Tree-sitter AST 解析", status: "passed", detail: sources.length + " 个源码文件，" + declarations.length + " 个类/结构体已进入共享 IR。" },
      { name: "递归语句、表达式和类型关系提取", status: "passed", detail: statementCount +
        " 个顶层语句节点、" + relationships.length + " 条类型关系已写入统一 IR。" },
      { name: "本地头文件依赖", status: "passed", detail: dependencies.filter((item) => item.kind === "local").length +
        " 个本地 include 均已显式纳入本次转换。" },
      { name: "目标语言编译或语法检查", status: "not-run", detail: "由工作区转换流程在临时目录执行目标语言检查。" },
      { name: "业务行为等价", status: "not-run", detail: "仍需独立的新旧运行行为差分，语法生成通过不构成等价证明。" },
    ],
    limitations: [
      "统一 IR 已覆盖递归语句体、条件分支、C 风格 for/while/do 循环、赋值/条件/调用/下标表达式、异常处理与类型关系。",
      "C++ 前端支持 public 单继承与简单类型模板；暂不支持模板特化、非类型模板参数、成员模板、虚继承、多重继承到 Java、命名空间、宏展开和条件编译。",
      "Python for 循环仅生成可证明的简单计数循环；复杂 iterator/range-based for 或具有不同步长语义的循环会拒绝生成。",
      "字段和参数暂不支持指针、引用、数组、位域、字段初始化、const/volatile 和复杂声明符；构造器、析构器、static/virtual 分派仍拒绝生成。",
      "本地 include 必须显式传入；不执行 C++ 预处理。Python 不能强制等价执行 C++ 访问控制。",
      "不证明对象布局、ABI、并发、异常层次、整数溢出或业务行为等价。",
    ],
    requiredHumanReview: true,
  });
  return { ir, programIR: ir, spec, changes, validation };
}

/** 单文件兼容入口；内部仍使用 Tree-sitter AST、统一 IR 和目标适配器。 */
export async function generateCppDataModel(
  source: string,
  sourcePath: string,
  target: CppTargetLanguage,
  options: CppTargetOptions = {},
) {
  return generateCppProject([{ path: sourcePath, source }], target, options);
}
