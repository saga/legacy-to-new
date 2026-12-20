import { readArtifact } from "../storage/artifacts.js";
import { createAgentProvider } from "./factory.js";
import type { AgentExecution, AgentResolver, AgentSelection } from "./types.js";
import { AgentRoutingConfigSchema, type AgentRoutingConfig } from "../contracts/index.js";
import type { AppConfig } from "../config.js";

export type { AgentRoutingConfig } from "../contracts/index.js";

export const DEFAULT_AGENT_ROUTING: AgentRoutingConfig = {
  schemaVersion: 1,
  defaultProfile: "balanced",
  profiles: { strong: {}, balanced: {}, economy: {} },
  skills: {
    "modernization-assessment": "strong",
    "business-reverse-engineering": "strong",
    "migration-planning": "strong",
    "system-mapping": "balanced",
    "business-rules-extraction": "strong",
    "version-delta-analysis": "balanced",
    "independent-verification": "strong",
  },
  agents: {
    "business.reverse-engineering": "strong",
    "semantic.pre-analysis": "economy",
    "assessment.architecture": "balanced",
    "assessment.dependencies": "balanced",
    "assessment.business-rules": "balanced",
    "assessment.risks": "economy",
    "assessment.synthesis": "strong",
    "planning.sequence": "balanced",
    "planning.verification": "strong",
    "planning.operations": "balanced",
    "planning.synthesis": "strong",
  },
  maxParallelAgents: 3,
  maxSummaryChars: 12_000,
};

export function validateAgentRouting(value: unknown): AgentRoutingConfig {
  const parsed = AgentRoutingConfigSchema.safeParse(value);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 20)
      .map((item) => (item.path.join(".") || "<root>") + "：" + item.message);
    throw new Error("agent-routing.json 不符合 Contract：\n" + issues.join("\n"));
  }
  return parsed.data;
}

export async function loadAgentRouting(rootPath: string): Promise<AgentRoutingConfig> {
  const raw = await readArtifact(rootPath, "agent-routing.json");
  if (!raw) return DEFAULT_AGENT_ROUTING;
  let value: unknown;
  try { value = JSON.parse(raw) as unknown; }
  catch (error) {
    throw new Error("无效的 .legacy-modernization/agent-routing.json：" +
      (error instanceof Error ? error.message : String(error)));
  }
  return validateAgentRouting(value);
}

export function resolveAgentSelection(
  base: AppConfig,
  routing: AgentRoutingConfig,
  skill: string,
  purpose: string,
  forcedModel?: string,
): AgentSelection {
  const profileName = routing.agents[purpose] ?? routing.skills[skill] ?? routing.defaultProfile;
  const profile = routing.profiles[profileName];
  if (!profile) throw new Error("缺少模型配置：" + profileName);
  const provider = profile.provider ?? base.provider;
  const providerDefaultModel = provider === base.provider ? base.model
    : provider === "copilot"
      ? process.env.COPILOT_MODEL?.trim() || "auto"
      : process.env.TENCENT_MODEL?.trim() || "hy4flash";
  // 档位模型可用环境变量配置，例如 TENCENT_MODEL_STRONG / TENCENT_MODEL_BALANCED / TENCENT_MODEL_ECONOMY。
  const envKey = provider.toUpperCase().replace(/[^A-Z0-9]/g, "_") + "_MODEL_" +
    profileName.replace(/[^a-z0-9]/gi, "_").toUpperCase();
  const envModel = process.env[envKey]?.trim() || undefined;
  const model = forcedModel ?? profile.model ?? envModel ?? providerDefaultModel;
  const modelSource = forcedModel ? "forced" : profile.model ? "profile" : envModel ? "env" : "default";
  return {
    profile: profileName,
    provider,
    model,
    timeoutMs: profile.timeoutMs ?? base.timeoutMs,
    modelSource,
  };
}

export function createAgentResolver(
  base: AppConfig,
  routing: AgentRoutingConfig,
  skill: string,
  forcedModel?: string,
): AgentResolver {
  return (purpose: string): AgentExecution => {
    const selection = resolveAgentSelection(base, routing, skill, purpose, forcedModel);
    return { provider: createAgentProvider(selection.provider), selection };
  };
}
