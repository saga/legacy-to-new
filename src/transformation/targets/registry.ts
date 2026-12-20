import type { TargetLanguageAdapter } from "./types.js";
import { javaTargetAdapter } from "./java.js";
import { pythonTargetAdapter } from "./python.js";

const targets: Record<"java" | "python", TargetLanguageAdapter> = {
  java: javaTargetAdapter,
  python: pythonTargetAdapter,
};

export function getTargetAdapter(language: "java" | "python"): TargetLanguageAdapter {
  return targets[language];
}
