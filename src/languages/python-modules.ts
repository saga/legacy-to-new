import { posix } from "node:path";
import type {
  AstExportBinding,
  AstImport,
  AstModuleBinding,
  AstModuleExportPolicy,
  AstModuleCandidateBinding,
  AstSymbol,
} from "../discovery/ast.js";

export interface PythonModuleImport {
  kind: string;
  moduleLevel: boolean;
  bindings: AstModuleBinding[];
  moduleCandidates: AstModuleCandidateBinding[];
}

/** 将 Python import 语句规范化成通用模块绑定；不在这里执行符号解析。 */
export function parsePythonModuleImport(
  source: string,
  specifier: string,
  moduleLevel: boolean,
): PythonModuleImport {
  const fromImport = /^\\s*from\\s+([.\\w]+)\\s+import\\s+([\\s\\S]+?)\\s*$/m.exec(source);
  if (fromImport?.[1] === specifier) {
    const clause = (fromImport[2] ?? "").replace(/^\\(|\\)$/g, "").replace(/\\)\\s*$/, "");
    const parsed = clause.split(",").flatMap((raw): AstModuleBinding[] => {
      const entry = raw.trim().replace(/^type\\s+/, "");
      if (!entry) return [];
      if (entry === "*") {
        return [{ kind: "star", importedName: "*", localName: "*", targetResolution: "export" }];
      }
      const parts = entry.split(/\\s+as\\s+/);
      const importedName = (parts[0] ?? "").trim();
      const localName = (parts[1] ?? parts[0] ?? "").trim();
      if (!/^[A-Za-z_]\\w*$/.test(importedName) || !/^[A-Za-z_]\\w*$/.test(localName)) return [];
      return [{
        kind: "named",
        importedName,
        localName,
        targetResolution: "declaration",
        ...(moduleLevel ? { exportedName: localName } : {}),
      }];
    });
    const moduleCandidates = clause.split(",").flatMap((raw): AstModuleCandidateBinding[] => {
      const entry = raw.trim().replace(/^type\\s+/, "");
      if (!entry || entry === "*") return [];
      const parts = entry.split(/\\s+as\\s+/);
      const importedName = (parts[0] ?? "").trim();
      const localName = (parts[1] ?? parts[0] ?? "").trim();
      if (!/^[A-Za-z_]\\w*$/.test(importedName) || !/^[A-Za-z_]\\w*$/.test(localName)) return [];
      const childSpecifier = /^\\.+$/.test(specifier) ? specifier + importedName : specifier + "." + importedName;
      return [{
        specifier: childSpecifier,
        binding: {
          kind: "namespace",
          importedName: childSpecifier,
          localName,
          targetResolution: "declaration",
        },
      }];
    });
    return {
      kind: moduleLevel && parsed.some((binding) => binding.kind === "named" || binding.kind === "star")
        ? "re-export"
        : "import",
      moduleLevel,
      bindings: parsed,
      moduleCandidates,
    };
  }

  const plainImport = /^\\s*import\\s+([^;\\n]+)/m.exec(source);
  if (!plainImport?.[1]) return { kind: "import", moduleLevel, bindings: [], moduleCandidates: [] };
  const bindings = plainImport[1].split(",").flatMap((raw): AstModuleBinding[] => {
    const match = /^\\s*([.\\w]+)(?:\\s+as\\s+([A-Za-z_]\\w*))?\\s*$/.exec(raw);
    if (match?.[1] !== specifier) return [];
    const moduleName = match[1]!;
    const explicitAlias = match[2] !== undefined;
    const localName = match[2] ?? moduleName.split(".")[0] ?? moduleName;
    if (!/^[A-Za-z_]\\w*$/.test(localName)) return [];
    return [{
      kind: "namespace",
      importedName: moduleName,
      localName,
      targetResolution: "declaration",
      ...(!explicitAlias ? { memberPath: moduleName.split(".").slice(1) } : {}),
    }];
  });
  return { kind: "import", moduleLevel, bindings, moduleCandidates: [] };
}

/** 按仓库 inventory 解析 Python 模块，不模拟 sys.path 或已安装包查找。 */
export function resolvePythonModulePath(
  fromPath: string,
  specifier: string,
  paths: Set<string>,
): string | undefined {
  if (!specifier) return undefined;
  const relativeImport = /^(\\.+)(.*)$/.exec(specifier);
  let candidate: string;
  if (relativeImport) {
    const dotCount = relativeImport[1]!.length;
    const moduleSuffix = relativeImport[2] ?? "";
    let baseDirectory = posix.dirname(fromPath);
    for (let level = 0; level < dotCount; level += 1) {
      if (!paths.has(posix.join(baseDirectory, "__init__.py"))) return undefined;
      if (level < dotCount - 1) baseDirectory = posix.dirname(baseDirectory);
    }
    if (!moduleSuffix) {
      const packageInit = posix.join(baseDirectory, "__init__.py");
      return paths.has(packageInit) ? packageInit : undefined;
    }
    candidate = posix.normalize(posix.join(baseDirectory, moduleSuffix.split(".").join("/")));
  } else {
    candidate = specifier.split(".").join("/");
  }
  if (candidate === "." || candidate === ".." || candidate.startsWith("../") || candidate.startsWith("/")) {
    return undefined;
  }
  for (const resolved of [candidate + ".py", candidate + ".pyi", posix.join(candidate, "__init__.py")]) {
    if (paths.has(resolved)) return resolved;
  }
  return undefined;
}

/** 返回静态 Python 模块公开导出策略；动态 __all__ 一律不猜测。 */
export function parsePythonModuleExports(
  source: string,
  symbols: AstSymbol[],
  imports: AstImport[],
): { exports: AstExportBinding[]; policy: AstModuleExportPolicy } {
  const hasAll = /^\\s*__all__\\s*=/m.test(source);
  const allMatch = /^\\s*__all__\\s*=\\s*(\\[[\\s\\S]*?\\]|\\([\\s\\S]*?\\))/m.exec(source);
  const policy: AstModuleExportPolicy = hasAll
    ? allMatch?.[1] ? "restricted" : "unknown"
    : "public";
  const moduleImports = imports.filter((item) => item.moduleLevel);
  const importedNames = moduleImports.flatMap((item) => item.bindings ?? [])
    .filter((binding) => binding.kind === "named" && !binding.localName.startsWith("_"))
    .map((binding) => binding.localName);
  const exportedNames = hasAll
    ? [...(allMatch?.[1] ?? "").matchAll(/["']([A-Za-z_]\\w*)["']/g)].map((match) => match[1]!)
    : [
        ...symbols.filter((symbol) =>
          symbol.qualifiedName === symbol.name && !symbol.name.startsWith("_"))
          .map((symbol) => symbol.name),
        ...importedNames,
      ];
  const allLine = hasAll
    ? Math.max(1, source.slice(0, source.indexOf("__all__")).split(/\\r?\\n/).length)
    : 1;
  const exports = [...new Set(exportedNames)].map((name) => {
    const symbol = symbols.find((item) =>
      item.qualifiedName === item.name && item.name === name);
    const imported = moduleImports.find((item) =>
      item.bindings?.some((binding) => binding.kind === "named" && binding.localName === name));
    return {
      localName: name,
      exportedName: name,
      kind: "named" as const,
      line: symbol?.startLine ?? imported?.line ?? allLine,
    };
  }).sort((left, right) => left.line - right.line || left.exportedName.localeCompare(right.exportedName));
  return { exports, policy };
}
