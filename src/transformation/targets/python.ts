import type { ProgramExpressionIR, ProgramStatementIR } from "../../contracts/index.js";
import type { TargetDeclaration, TargetLanguageAdapter, TargetRenderOptions, RenderedTargetFile } from "./types.js";
import { collectLocalNames, renderExpression, renderUpdateExpression } from "./types.js";

function renderPythonStatements(
  statements: ProgramStatementIR[],
  indent: string,
  memberNames: ReadonlySet<string>,
  shadowedNames: ReadonlySet<string>,
  catchName?: string,
): string[] {
  const lines: string[] = [];
  for (const statement of statements) {
    const expression = (value: ProgramExpressionIR): string =>
      renderExpression(value, "python", memberNames, shadowedNames);
    switch (statement.kind) {
      case "block":
        lines.push(...renderPythonStatements(statement.body, indent, memberNames, shadowedNames, catchName));
        break;
      case "return":
        lines.push(indent + "return" + (statement.expression ? " " + expression(statement.expression) : ""));
        break;
      case "expression":
        if (!statement.expression) throw new Error("表达式语句缺少表达式");
        lines.push(indent + (statement.expression.kind === "update"
          ? renderUpdateExpression(statement.expression, "python", memberNames, shadowedNames)
          : expression(statement.expression)));
        break;
      case "variable":
        if (!statement.name) throw new Error("局部变量缺少名称");
        if (!statement.expression) throw new Error("Python 目标适配器拒绝猜测未初始化 C++ 局部变量的默认值：" + statement.name);
        lines.push(indent + statement.name + (statement.targetType ? ": " + statement.targetType : "") +
          " = " + expression(statement.expression));
        break;
      case "if":
        if (!statement.condition) throw new Error("if 语句缺少条件");
        lines.push(indent + "if " + expression(statement.condition) + ":");
        const thenLines = renderPythonStatements(statement.body, indent + "    ", memberNames, shadowedNames, catchName);
        lines.push(...(thenLines.length ? thenLines : [indent + "    pass"]));
        if (statement.alternateBody.length) {
          lines.push(indent + "else:");
          const elseLines = renderPythonStatements(statement.alternateBody, indent + "    ", memberNames, shadowedNames, catchName);
          lines.push(...(elseLines.length ? elseLines : [indent + "    pass"]));
        }
        break;
      case "while":
        if (!statement.condition) throw new Error("while 语句缺少条件");
        lines.push(indent + "while " + expression(statement.condition) + ":");
        const whileLines = renderPythonStatements(statement.body, indent + "    ", memberNames, shadowedNames, catchName);
        lines.push(...(whileLines.length ? whileLines : [indent + "    pass"]));
        break;
      case "do":
        if (!statement.condition) throw new Error("do-while 语句缺少条件");
        lines.push(indent + "while True:");
        const doLines = renderPythonStatements(statement.body, indent + "    ", memberNames, shadowedNames, catchName);
        lines.push(...(doLines.length ? doLines : [indent + "    pass"]));
        lines.push(indent + "    if not (" + expression(statement.condition) + "):");
        lines.push(indent + "        break");
        break;
      case "for": {
        const initializer = statement.initializer;
        const condition = statement.condition;
        const update = statement.update;
        if (!initializer || initializer.kind !== "variable" || !initializer.name || !initializer.expression ||
          !condition || condition.kind !== "binary" || condition.children[0]?.kind !== "identifier" ||
          condition.children[0].value !== initializer.name || !condition.children[1] || !update ||
          update.kind !== "update" || update.children[0]?.kind !== "identifier" ||
          update.children[0].value !== initializer.name || !["++", "--"].includes(update.operator ?? "")) {
          throw new Error("Python 仅支持可证明等价的简单计数 for 循环（初始化变量、边界比较、自增/自减）");
        }
        const operator = condition.operator ?? "";
        let end = expression(condition.children[1]);
        if (operator === "<=") end = "(" + end + " + 1)";
        else if (operator === ">=") end = "(" + end + " - 1)";
        else if (operator !== "<" && operator !== ">") throw new Error("Python for 循环只支持 <、<=、>、>= 边界");
        const descending = operator === ">" || operator === ">=";
        const decrement = update.operator === "--";
        if (descending !== decrement) throw new Error("for 循环边界方向与自增/自减方向不一致");
        const startValue = expression(initializer.expression);
        const step = descending ? "-1" : "1";
        lines.push(indent + "for " + initializer.name + " in range(" + startValue + ", " + end + ", " + step + "):");
        const bodyLines = renderPythonStatements(statement.body, indent + "    ", memberNames, shadowedNames, catchName);
        lines.push(...(bodyLines.length ? bodyLines : [indent + "    pass"]));
        break;
      }
      case "try":
        if (!statement.catchClauses.length) throw new Error("try 语句没有受支持的 catch 子句");
        lines.push(indent + "try:");
        const tryLines = renderPythonStatements(statement.body, indent + "    ", memberNames, shadowedNames, catchName);
        lines.push(...(tryLines.length ? tryLines : [indent + "    pass"]));
        for (const clause of statement.catchClauses) {
          const exceptionType = clause.targetType ?? clause.type;
          lines.push(indent + "except" + (exceptionType ? " " + exceptionType : "") +
            (clause.name ? " as " + clause.name : "") + ":");
          const catchLines = renderPythonStatements(clause.body, indent + "    ", memberNames, shadowedNames, clause.name);
          lines.push(...(catchLines.length ? catchLines : [indent + "    pass"]));
        }
        break;
      case "throw":
        if (statement.expression) lines.push(indent + "raise " + expression(statement.expression));
        else lines.push(indent + "raise");
        break;
      case "break":
        lines.push(indent + "break");
        break;
      case "continue":
        lines.push(indent + "continue");
        break;
      default:
        throw new Error("Python 目标适配器不支持该方法语句：" + statement.kind);
    }
  }
  return lines;
}

export const pythonTargetAdapter: TargetLanguageAdapter = {
  language: "python",
  render(input: TargetDeclaration, options: TargetRenderOptions): RenderedTargetFile {
    const imports = [...new Set(input.imports)].filter(Boolean);
    const memberNames = new Set([
      ...input.declaration.fields.map((field) => field.name),
      ...input.methods.map((method) => method.name),
    ]);
    const typeParameters = input.declaration.typeParameters;
    if (typeParameters.length) imports.push("from typing import Generic, TypeVar");
    const lines = [
      '"""由 legacy-to-new AST 转换生成；请结合源代码测试审阅。"""',
      ...(input.declaration.fields.length ? ["from dataclasses import dataclass"] : []),
      ...[...new Set(imports)].sort(),
      ...(input.declaration.fields.length || imports.length || typeParameters.length ? [""] : []),
      ...typeParameters.map((parameter) => parameter + ' = TypeVar("' + parameter + '")'),
      ...(typeParameters.length ? [""] : []),
      ...(input.declaration.fields.length ? ["@dataclass"] : []),
    ];
    const genericBase = typeParameters.length ? ["Generic[" + typeParameters.join(", ") + "]"] : [];
    const bases = [...input.baseTypes, ...genericBase];
    lines.push("class " + input.declaration.name + (bases.length ? "(" + bases.join(", ") + ")" : "") + ":");
    for (const field of input.declaration.fields) {
      lines.push("    " + field.name + ": " + field.targetType);
    }
    for (const method of input.methods) {
      const parameters = method.parameters.map((item) => item.name + ": " + item.type);
      const shadowed = collectLocalNames(method.body);
      for (const item of method.parameters) shadowed.add(item.name);
      lines.push("");
      lines.push("    def " + method.name + "(self" + (parameters.length ? ", " + parameters.join(", ") : "") +
        ") -> " + method.returnType + ":");
      const bodyLines = renderPythonStatements(method.body, "        ", memberNames, shadowed);
      lines.push(...(bodyLines.length ? bodyLines : ["        pass"]));
    }
    if (!input.declaration.fields.length && !input.methods.length) lines.push("    pass");
    const modulePath = options.moduleName ? options.moduleName.replace(/\./g, "/") + "/" : "";
    return { path: "output/python/" + modulePath + input.declaration.name + ".py", content: lines.join("\n") + "\n" };
  },
};
