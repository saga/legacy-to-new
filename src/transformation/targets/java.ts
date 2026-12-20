import type { ProgramExpressionIR, ProgramStatementIR } from "../../contracts/index.js";
import type { TargetDeclaration, TargetLanguageAdapter, TargetRenderOptions, RenderedTargetFile } from "./types.js";
import { collectLocalNames, renderExpression, renderUpdateExpression } from "./types.js";

function renderJavaStatements(
  statements: ProgramStatementIR[],
  indent: string,
  memberNames: ReadonlySet<string>,
  shadowedNames: ReadonlySet<string>,
  catchName?: string,
): string[] {
  const lines: string[] = [];
  for (const statement of statements) {
    const expression = (value: ProgramExpressionIR): string =>
      renderExpression(value, "java", memberNames, shadowedNames);
    switch (statement.kind) {
      case "block":
        lines.push(indent + "{", ...renderJavaStatements(statement.body, indent + "    ", memberNames, shadowedNames, catchName), indent + "}");
        break;
      case "return":
        lines.push(indent + "return" + (statement.expression ? " " + expression(statement.expression) : "") + ";");
        break;
      case "expression":
        if (!statement.expression) throw new Error("表达式语句缺少表达式");
        lines.push(indent + (statement.expression.kind === "update"
          ? renderUpdateExpression(statement.expression, "java", memberNames, shadowedNames)
          : expression(statement.expression)) + ";");
        break;
      case "variable":
        if (!statement.name || !statement.targetType) throw new Error("局部变量缺少名称或目标类型");
        lines.push(indent + statement.targetType + " " + statement.name +
          (statement.expression ? " = " + expression(statement.expression) : "") + ";");
        break;
      case "if":
        if (!statement.condition) throw new Error("if 语句缺少条件");
        lines.push(indent + "if (" + expression(statement.condition) + ") {");
        lines.push(...renderJavaStatements(statement.body, indent + "    ", memberNames, shadowedNames, catchName));
        lines.push(indent + "}");
        if (statement.alternateBody.length) {
          lines[lines.length - 1] += " else {";
          lines.push(...renderJavaStatements(statement.alternateBody, indent + "    ", memberNames, shadowedNames, catchName));
          lines.push(indent + "}");
        }
        break;
      case "while":
        if (!statement.condition) throw new Error("while 语句缺少条件");
        lines.push(indent + "while (" + expression(statement.condition) + ") {");
        lines.push(...renderJavaStatements(statement.body, indent + "    ", memberNames, shadowedNames, catchName));
        lines.push(indent + "}");
        break;
      case "do":
        if (!statement.condition) throw new Error("do-while 语句缺少条件");
        lines.push(indent + "do {");
        lines.push(...renderJavaStatements(statement.body, indent + "    ", memberNames, shadowedNames, catchName));
        lines.push(indent + "} while (" + expression(statement.condition) + ");");
        break;
      case "for": {
        if (!statement.initializer || !statement.condition || !statement.update) {
          throw new Error("Java for 循环缺少初始化、条件或更新表达式");
        }
        const initializer = statement.initializer.kind === "variable"
          ? statement.initializer.targetType + " " + statement.initializer.name +
            (statement.initializer.expression ? " = " + expression(statement.initializer.expression) : "")
          : statement.initializer.expression ? expression(statement.initializer.expression) : "";
        if (!initializer) throw new Error("Java for 循环初始化语句无法映射");
        lines.push(indent + "for (" + initializer + "; " + expression(statement.condition) + "; " +
          renderUpdateExpression(statement.update, "java", memberNames, shadowedNames) + ") {");
        lines.push(...renderJavaStatements(statement.body, indent + "    ", memberNames, shadowedNames, catchName));
        lines.push(indent + "}");
        break;
      }
      case "try":
        if (!statement.catchClauses.length) throw new Error("try 语句没有受支持的 catch 子句");
        lines.push(indent + "try {");
        lines.push(...renderJavaStatements(statement.body, indent + "    ", memberNames, shadowedNames, catchName));
        lines.push(indent + "}");
        for (const clause of statement.catchClauses) {
          const exceptionType = clause.targetType ?? clause.type;
          if (!exceptionType || !clause.name) throw new Error("Java catch 子句必须声明异常类型和变量");
          lines.push(indent + "catch (" + exceptionType + " " + clause.name + ") {");
          lines.push(...renderJavaStatements(clause.body, indent + "    ", memberNames, shadowedNames, clause.name));
          lines.push(indent + "}");
        }
        break;
      case "throw":
        if (statement.expression) lines.push(indent + "throw " + expression(statement.expression) + ";");
        else if (catchName) lines.push(indent + "throw " + catchName + ";");
        else throw new Error("Java 无法在 catch 块之外映射 C++ 的裸 rethrow");
        break;
      case "break":
        lines.push(indent + "break;");
        break;
      case "continue":
        lines.push(indent + "continue;");
        break;
      default:
        throw new Error("Java 目标适配器不支持该方法语句：" + statement.kind);
    }
  }
  return lines;
}

export const javaTargetAdapter: TargetLanguageAdapter = {
  language: "java",
  render(input: TargetDeclaration, options: TargetRenderOptions): RenderedTargetFile {
    const packageName = options.packageName;
    const packageLines = packageName ? ["package " + packageName + ";", ""] : [];
    const imports = [...new Set(input.imports)].filter((item) => item && !item.startsWith(packageName ? packageName + "." : "\u0000"))
      .sort().map((item) => "import " + item + ";");
    const memberNames = new Set([
      ...input.declaration.fields.map((field) => field.name),
      ...input.methods.map((method) => method.name),
    ]);
    const typeParameters = input.declaration.typeParameters;
    const genericSuffix = typeParameters.length ? "<" + typeParameters.join(", ") + ">" : "";
    const extendsClause = input.baseTypes.length ? " extends " + input.baseTypes[0] : "";
    if (input.baseTypes.length > 1) throw new Error("Java 不支持 C++ 多重继承的直接映射：" + input.declaration.name);
    const lines = [
      ...packageLines,
      ...imports,
      ...(imports.length ? [""] : []),
      "/** 由 legacy-to-new AST 转换生成；请结合源代码测试审阅。 */",
      "public class " + input.declaration.name + genericSuffix + extendsClause + " {",
    ];
    for (const field of input.declaration.fields) {
      lines.push("    " + (field.visibility ?? "private") + " " + field.targetType + " " + field.name + ";");
    }
    if (input.declaration.fields.length && input.methods.length) lines.push("");
    for (const method of input.methods) {
      const parameters = method.parameters.map((item) => item.type + " " + item.name).join(", ");
      const shadowed = collectLocalNames(method.body);
      for (const item of method.parameters) shadowed.add(item.name);
      lines.push("    " + method.visibility + " " + method.returnType + " " + method.name + "(" + parameters + ") {");
      lines.push(...renderJavaStatements(method.body, "        ", memberNames, shadowed));
      lines.push("    }");
    }
    lines.push("}", "");
    const packagePath = packageName ? packageName.replace(/\./g, "/") + "/" : "";
    return { path: "output/java/" + packagePath + input.declaration.name + ".java", content: lines.join("\n") };
  },
};
