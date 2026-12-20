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

export function renderExpression(expression: ProgramExpressionIR, language: "java" | "python"): string {
  if (expression.kind === "unsupported") {
    throw new Error("目标语言不支持 C++ 表达式节点：" + (expression.value ?? "unknown"));
  }
  if (expression.kind === "identifier") {
    if (expression.value === "this") return language === "java" ? "this" : "self";
    return expression.value ?? "";
  }
  if (expression.kind === "literal") {
    if (expression.value === "true") return language === "java" ? "true" : "True";
    if (expression.value === "false") return language === "java" ? "false" : "False";
    if (expression.value === "null") return language === "java" ? "null" : "None";
    return expression.value ?? "";
  }
  if (expression.kind === "parenthesized") {
    return "(" + renderExpression(expression.children[0]!, language) + ")";
  }
  if (expression.kind === "member") {
    return renderExpression(expression.children[0]!, language) + "." + (expression.value ?? "");
  }
  if (expression.kind === "unary") {
    const operator = expression.operator === "!" && language === "python" ? "not " : expression.operator ?? "";
    return operator + renderExpression(expression.children[0]!, language);
  }
  if (expression.kind === "binary") {
    const operators: Record<string, string> = language === "python"
      ? { "&&": "and", "||": "or", "and": "and", "or": "or", "!=": "!=", "==": "==" }
      : { "and": "&&", "or": "||", "not_eq": "!=" };
    const operator = operators[expression.operator ?? ""] ?? expression.operator ?? "";
    return "(" + renderExpression(expression.children[0]!, language) + " " + operator + " " +
      renderExpression(expression.children[1]!, language) + ")";
  }
  if (expression.kind === "call") {
    const callee = renderExpression(expression.children[0]!, language);
    const args = expression.children.slice(1).map((child) => renderExpression(child, language));
    return callee + "(" + args.join(", ") + ")";
  }
  throw new Error("无法生成表达式：" + expression.kind);
}
