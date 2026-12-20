import type { TargetDeclaration, TargetLanguageAdapter, TargetRenderOptions, RenderedTargetFile } from "./types.js";
import { renderExpression } from "./types.js";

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
    const lines = [
      ...packageLines,
      ...imports,
      ...(imports.length ? [""] : []),
      "/** 由 legacy-to-new AST 转换生成；请结合源代码测试审阅。 */",
      "public class " + input.declaration.name + " {",
    ];
    for (const field of input.declaration.fields) {
      lines.push("    " + (field.visibility ?? "private") + " " + field.targetType + " " + field.name + ";");
    }
    if (input.declaration.fields.length && input.methods.length) lines.push("");
    for (const method of input.methods) {
      const parameters = method.parameters.map((item) => item.type + " " + item.name).join(", ");
      lines.push("    " + method.visibility + " " + method.returnType + " " + method.name + "(" + parameters + ") {");
      for (const statement of method.body) {
        if (statement.kind === "return") {
          const shadowedNames = new Set(method.parameters.map((parameter) => parameter.name));
          const value = statement.expression ? renderExpression(statement.expression, "java", memberNames, shadowedNames) : "";
          lines.push("        return" + (value ? " " + value : "") + ";");
        } else if (statement.kind === "expression" && statement.expression) {
          lines.push("        " + renderExpression(statement.expression, "java", memberNames, new Set(method.parameters.map((parameter) => parameter.name))) + ";");
        } else {
          throw new Error("Java 目标适配器不支持该方法语句：" + statement.kind);
        }
      }
      lines.push("    }");
    }
    lines.push("}", "");
    const packagePath = packageName ? packageName.replace(/\./g, "/") + "/" : "";
    return { path: "output/java/" + packagePath + input.declaration.name + ".java", content: lines.join("\n") };
  },
};
