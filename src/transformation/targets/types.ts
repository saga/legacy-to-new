import type {
  ProgramDeclarationIR,
  ProgramExpressionIR,
  ProgramMethodIR,
  ProgramStatementIR,
} from "../../contracts/index.js";

export interface TargetParameter {
  name: string;
  type: string;
}

export interface TargetMethod {
  name: string;
  returnType: string;
  visibility: "public" | "protected" | "private";
  parameters: TargetParameter[];
  body: ProgramStatementIR[];
}

export interface TargetDeclaration {
  declaration: ProgramDeclarationIR;
  methods: TargetMethod[];
  imports: string[];
  baseTypes: string[];
}

export interface TargetRenderOptions {
  packageName?: string | undefined;
  moduleName?: string | undefined;
}

export interface RenderedTargetFile {
  path: string;
  content: string;
}

export interface TargetLanguageAdapter {
  readonly language: "java" | "python";
  render(input: TargetDeclaration, options: TargetRenderOptions): RenderedTargetFile;
}

export function renderExpression(
  expression: ProgramExpressionIR,
  language: "java" | "python",
  memberNames: ReadonlySet<string> = new Set<string>(),
  shadowedNames: ReadonlySet<string> = new Set<string>(),
): string {
  if (expression.kind === "unsupported") {
    throw new Error("目标语言不支持表达式节点：" + (expression.value ?? "unknown"));
  }
  if (expression.kind === "identifier") {
    if (expression.value === "this") return language === "java" ? "this" : "self";
    const name = expression.value ?? "";
    return memberNames.has(name) && !shadowedNames.has(name)
      ? (language === "java" ? "this." : "self.") + name
      : name;
  }
  if (expression.kind === "literal") {
    if (expression.value === "true") return language === "java" ? "true" : "True";
    if (expression.value === "false") return language === "java" ? "false" : "False";
    if (expression.value === "null" || expression.value === "nullptr") return language === "java" ? "null" : "None";
    return expression.value ?? "";
  }
  if (expression.kind === "parenthesized") {
    const child = expression.children[0];
    if (!child) throw new Error("括号表达式缺少子节点");
    return "(" + renderExpression(child, language, memberNames, shadowedNames) + ")";
  }
  if (expression.kind === "member") {
    const child = expression.children[0];
    if (!child) throw new Error("成员访问表达式缺少对象节点");
    return renderExpression(child, language, memberNames, shadowedNames) + "." + (expression.value ?? "");
  }
  if (expression.kind === "subscript") {
    const [object, index] = expression.children;
    if (!object || !index) throw new Error("下标表达式缺少对象或索引");
    return renderExpression(object, language, memberNames, shadowedNames) + "[" +
      renderExpression(index, language, memberNames, shadowedNames) + "]";
  }
  if (expression.kind === "unary" || expression.kind === "update") {
    const child = expression.children[0];
    if (!child) throw new Error("一元表达式缺少操作数");
    const operator = expression.operator ?? "";
    if (language === "python" && operator === "!") return "not " + renderExpression(child, language, memberNames, shadowedNames);
    if (expression.kind === "update" && language === "python") {
      throw new Error("Python 不支持将自增/自减表达式作为普通表达式生成");
    }
    return (expression.value === "postfix" ? "" : operator) +
      renderExpression(child, language, memberNames, shadowedNames) +
      (expression.value === "postfix" ? operator : "");
  }
  if (expression.kind === "binary" || expression.kind === "assignment") {
    const [left, right] = expression.children;
    if (!left || !right) throw new Error("二元表达式缺少操作数");
    const operators: Record<string, string> = language === "python"
      ? { "&&": "and", "||": "or", "and": "and", "or": "or" }
      : { "and": "&&", "or": "||", "not_eq": "!=" };
    const operator = operators[expression.operator ?? ""] ?? expression.operator ?? "";
    return expression.kind === "assignment"
      ? renderExpression(left, language, memberNames, shadowedNames) + " " + operator + " " +
        renderExpression(right, language, memberNames, shadowedNames)
      : "(" + renderExpression(left, language, memberNames, shadowedNames) + " " + operator + " " +
        renderExpression(right, language, memberNames, shadowedNames) + ")";
  }
  if (expression.kind === "conditional") {
    const [condition, consequence, alternative] = expression.children;
    if (!condition || !consequence || !alternative) throw new Error("条件表达式缺少分支");
    const renderedCondition = renderExpression(condition, language, memberNames, shadowedNames);
    const renderedConsequence = renderExpression(consequence, language, memberNames, shadowedNames);
    const renderedAlternative = renderExpression(alternative, language, memberNames, shadowedNames);
    return language === "java"
      ? "(" + renderedCondition + " ? " + renderedConsequence + " : " + renderedAlternative + ")"
      : "(" + renderedConsequence + " if " + renderedCondition + " else " + renderedAlternative + ")";
  }
  if (expression.kind === "call") {
    const callee = expression.children[0];
    if (!callee) throw new Error("函数调用缺少被调用对象");
    const args = expression.children.slice(1).map((child) => renderExpression(child, language, memberNames, shadowedNames));
    return renderExpression(callee, language, memberNames, shadowedNames) + "(" + args.join(", ") + ")";
  }
  throw new Error("无法生成表达式：" + expression.kind);
}

export function collectLocalNames(statements: ProgramStatementIR[]): Set<string> {
  const names = new Set<string>();
  const visit = (items: ProgramStatementIR[]): void => {
    for (const statement of items) {
      if (statement.kind === "variable" && statement.name) names.add(statement.name);
      visit(statement.body);
      visit(statement.alternateBody);
      for (const clause of statement.catchClauses) if (clause.name) names.add(clause.name);
      for (const clause of statement.catchClauses) visit(clause.body);
      if (statement.initializer) visit([statement.initializer]);
    }
  };
  visit(statements);
  return names;
}

export function renderUpdateExpression(
  expression: ProgramExpressionIR,
  language: "java" | "python",
  memberNames: ReadonlySet<string>,
  shadowedNames: ReadonlySet<string>,
): string {
  if (expression.kind !== "update") return renderExpression(expression, language, memberNames, shadowedNames);
  const operand = expression.children[0];
  if (!operand || operand.kind !== "identifier") throw new Error("只支持对简单变量自增或自减");
  const name = renderExpression(operand, language, memberNames, shadowedNames);
  const operator = expression.operator ?? "";
  if (language === "python") return name + (operator === "++" ? " += 1" : " -= 1");
  return expression.value === "postfix" ? name + operator : operator + name;
}
