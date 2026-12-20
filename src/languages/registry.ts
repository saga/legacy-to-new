import { prepareCobolSource } from "../parsers/cobol/source.js";
import type { LanguageAdapter } from "./types.js";

const adapters: LanguageAdapter[] = [
  { id: "typescript", extensions: [".ts"], treeSitterGrammar: "typescript" },
  { id: "tsx", extensions: [".tsx"], treeSitterGrammar: "tsx" },
  { id: "javascript", extensions: [".js", ".jsx", ".mjs", ".cjs"], treeSitterGrammar: "javascript" },
  { id: "python", extensions: [".py", ".pyi"], treeSitterGrammar: "python" },
  { id: "java", extensions: [".java"], treeSitterGrammar: "java" },
  { id: "kotlin", extensions: [".kt", ".kts"], treeSitterGrammar: "kotlin" },
  { id: "groovy", extensions: [".groovy"], treeSitterGrammar: "groovy" },
  { id: "scala", extensions: [".scala"], treeSitterGrammar: "scala" },
  { id: "go", extensions: [".go"], treeSitterGrammar: "go" },
  { id: "rust", extensions: [".rs"], treeSitterGrammar: "rust" },
  { id: "c", extensions: [".c", ".h"], treeSitterGrammar: "c" },
  { id: "cpp", extensions: [
    ".cc", ".cpp", ".cxx", ".hpp", ".hh", ".hxx", ".ipp", ".tpp", ".inl", ".cppm", ".ixx",
  ], treeSitterGrammar: "cpp" },
  { id: "csharp", extensions: [".cs"], treeSitterGrammar: "c_sharp" },
  { id: "php", extensions: [".php"], treeSitterGrammar: "php" },
  { id: "ruby", extensions: [".rb"], treeSitterGrammar: "ruby" },
  { id: "r", extensions: [".r"], treeSitterGrammar: "r" },
  { id: "objective-c", extensions: [".m", ".mm"], treeSitterGrammar: "objc" },
  { id: "swift", extensions: [".swift"], treeSitterGrammar: "swift" },
  { id: "dart", extensions: [".dart"], treeSitterGrammar: "dart" },
  { id: "sql", extensions: [".sql"], treeSitterGrammar: "sql" },
  { id: "protocol-buffers", extensions: [".proto"], treeSitterGrammar: "proto" },
  { id: "graphql", extensions: [".graphql", ".gql"], treeSitterGrammar: "graphql" },
  { id: "terraform", extensions: [".tf"], treeSitterGrammar: "hcl" },
  { id: "cobol", extensions: [".cbl", ".cob", ".cobol", ".cpy"], treeSitterGrammar: "cobol",
    requiresLocalGrammarAsset: true, prepareSource: prepareCobolSource },
  { id: "fsharp", extensions: [".fs"], treeSitterGrammar: "fsharp" },
  { id: "visual-basic", extensions: [".vb"], treeSitterGrammar: "vb" },
];

export class LanguageAdapterRegistry {
  private readonly byExtension = new Map<string, LanguageAdapter>();

  constructor(initial: readonly LanguageAdapter[]) {
    for (const adapter of initial) this.register(adapter);
  }

  register(adapter: LanguageAdapter): void {
    for (const extension of adapter.extensions) {
      const normalized = extension.toLowerCase();
      const existing = this.byExtension.get(normalized);
      if (existing) throw new Error("源码扩展名已注册：" + normalized + "（" + existing.id + " / " + adapter.id + "）");
      this.byExtension.set(normalized, adapter);
    }
  }

  getByExtension(extension: string): LanguageAdapter | undefined {
    return this.byExtension.get(extension.toLowerCase());
  }

  list(): LanguageAdapter[] {
    return [...new Set(this.byExtension.values())];
  }

  extensions(): string[] {
    return [...this.byExtension.keys()].sort();
  }
}

export const languageAdapterRegistry = new LanguageAdapterRegistry(adapters);

export function getLanguageAdapter(extension: string): LanguageAdapter | undefined {
  return languageAdapterRegistry.getByExtension(extension);
}
