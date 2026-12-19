import type { ProviderId } from "./agents/types.js";

export interface ConfigOverrides {
  provider?: string;
  model?: string;
  timeoutMs?: number;
}

export interface AppConfig {
  provider: ProviderId;
  model: string;
  timeoutMs: number;
}

function parseProvider(value: string | undefined): ProviderId {
  const normalized = (value ?? "copilot").trim().toLowerCase();
  if (normalized === "copilot" || normalized === "tencent") return normalized;
  throw new Error("AI_PROVIDER 必须是 'copilot' 或 'tencent'；当前值：" + normalized);
}

function parseTimeout(value: string | undefined, override?: number): number {
  const parsed = override ?? (value ? Number(value) : 180_000);
  if (!Number.isInteger(parsed) || parsed < 1_000 || parsed > 1_800_000) {
    throw new Error("AI_TIMEOUT_MS 必须是 1000 到 1800000 之间的整数");
  }
  return parsed;
}

export function loadConfig(overrides: ConfigOverrides = {}): AppConfig {
  const provider = parseProvider(overrides.provider ?? process.env.AI_PROVIDER);
  const sharedModel = overrides.model?.trim() || process.env.AI_MODEL?.trim();
  const providerModel = provider === "copilot"
    ? process.env.COPILOT_MODEL?.trim()
    : process.env.TENCENT_MODEL?.trim();
  const defaultModel = provider === "copilot" ? "auto" : "deepseek-v4.1-flash";
  return {
    provider,
    model: sharedModel || providerModel || defaultModel,
    timeoutMs: parseTimeout(process.env.AI_TIMEOUT_MS, overrides.timeoutMs),
  };
}
