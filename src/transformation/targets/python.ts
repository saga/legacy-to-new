import type { TargetDeclaration, TargetLanguageAdapter, TargetRenderOptions, RenderedTargetFile } from "./types.js";
import { renderExpression } from "./types.js";

export const pythonTargetAdapter: TargetLanguageAdapter = {
  language: "python",
  render(input: TargetDeclaration, options: TargetRenderOptions): RenderedTargetFile {
    const imports = [...new Set(input.imports)].filter(Boolean).sort();
    const memberNames = new Set([
      ...input.declaration.fields.map((field) => field.name),
      ...input.methods.map((method) => method.name),
    ]);
    const lines = [
      '"""由 legacy-to-new AST 转换生成；请结合源代码测试审阅。"""',
      ...(input.declaration.fields.length ? ["from dataclasses import dataclass"] : []),
      ...imports,
      ...(input.declaration.fields.length || imports.length ? [""] : []),
      ...(input.declaration.fields.length ? ["@dataclass"] : []),
      "class " + input.declaration.name + ":",
    ];
    for (const field of input.declaration.fields) {
      lines.push("    " + field.name + ": " + field.targetType);
    }
    for (const method of input.methods) {
      const parameters = method.parameters.map((item) => item.name + ": " + item.type);
      lines.push("");
      lines.push("    def " + method.name + "(self" + (parameters.length ? ", " + parameters.join(", ") : "") +
        ") -> " + method.returnType + ":");
      if (!method.body.length) {
        lines.push("        pass");
      }
      for (const statement of method.body) {
        if (statement.kind === "return") {
          const shadowedNames = new Set(method.parameters.map((parameter) => parameter.name));
          const value = statement.expression ? renderExpression(statement.expression, "python", memberNames, shadowedNames) : "";
          lines.push("        return" + (value ? " " + value : ""));
        } else if (statement.kind === "expression" && statement.expression) {
          lines.push("        " + renderExpression(statement.expression, "python", memberNames, new Set(method.parameters.map((parameter) => parameter.name))));
        } else {
          throw new Error("Python 目标适配器不支持该方法语句：" + statement.kind);
        }
      }
    }
    if (!input.declaration.fields.length && !input.methods.length) lines.push("    pass");
    const modulePath = options.moduleName ? options.moduleName.replace(/\./g, "/") + "/" : "";
    return { path: "output/python/" + modulePath + input.declaration.name + ".py", content: lines.join("\n") + "\n" };
  },
};
