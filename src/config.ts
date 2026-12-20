import type { ProviderId } from "./agents/types.js";
import { resolveLocalWorkBuddyConfig } from "./agents/workbuddy-local.js";
import { AppConfigSchema, ConfigOverridesSchema, type AppConfig, type ConfigOverrides } from "./contracts/index.js";

export type { AppConfig, ConfigOverrides } from "./contracts/index.js";

function parseProvider(value: string | undefined): ProviderId {
  const normalized = (value ?? "copilot").trim().toLowerCase();
  if (normalized === "copilot" || normalized === "tencent") return normalized;
  throw new Error("AI_PROVIDER 必须是 'copilot' 或 'tencent'；当前值：" + normalized);
}

// 宿主注入本地模型代理时默认走 tencent 提供方；否则默认 copilot。
function defaultProvider(): ProviderId {
  return resolveLocalWorkBuddyConfig() ? "tencent" : "copilot";
}

function parseTimeout(value: string | undefined, override?: number): number {
  const parsed = override ?? (value ? Number(value) : 180_000);
  if (!Number.isInteger(parsed) || parsed < 1_000 || parsed > 1_800_000) {
    throw new Error("AI_TIMEOUT_MS 必须是 1000 到 1800000 之间的整数");
  }
  return parsed;
}

export function loadConfig(overrides: ConfigOverrides = {}): AppConfig {
  const checkedOverrides = ConfigOverridesSchema.parse(overrides);
  const provider = parseProvider(checkedOverrides.provider ?? process.env.AI_PROVIDER ?? defaultProvider());
  const sharedModel = checkedOverrides.model?.trim() || process.env.AI_MODEL?.trim();
  const providerModel = provider === "copilot"
    ? process.env.COPILOT_MODEL?.trim()
    : process.env.TENCENT_MODEL?.trim();
  const defaultModel = provider === "copilot" ? "auto" : "hy4flash";
  return AppConfigSchema.parse({
    provider,
    model: sharedModel || providerModel || defaultModel,
    timeoutMs: parseTimeout(process.env.AI_TIMEOUT_MS, checkedOverrides.timeoutMs),
  });
}
