export interface LanguageAdapter {
  id: string;
  extensions: readonly string[];
  treeSitterGrammar: string;
  requiresLocalGrammarAsset?: boolean;
  prepareSource?: (source: string) => string;
}
