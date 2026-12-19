import { readArtifact } from "../storage/artifacts.js";
import { createAgentProvider } from "./factory.js";
import type { AgentExecution, AgentResolver, AgentSelection, ProviderId } from "./types.js";
import type { AppConfig } from "../config.js";

export interface ModelProfile {
  provider?: ProviderId;
  model?: string;
  timeoutMs?: number;
}
export interface AgentRoutingConfig {
  schemaVersion: 1;
  defaultProfile: string;
  profiles: Record<string, ModelProfile>;
  skills: Record<string, string>;
  agents: Record<string, string>;
  maxParallelAgents: number;
  maxSummaryChars: number;
}

export const DEFAULT_AGENT_ROUTING: AgentRoutingConfig = {
  schemaVersion: 1,
  defaultProfile: "balanced",
  profiles: { strong: {}, balanced: {}, economy: {} },
  skills: {
    "modernization-assessment": "strong",
    "migration-planning": "strong",
    "system-mapping": "balanced",
    "business-rules-extraction": "strong",
    "version-delta-analysis": "balanced",
    "independent-verification": "strong",
  },
  agents: {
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
  maxSummaryChars: 6_000,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function parseProvider(value: unknown, label: string): ProviderId | undefined {
  if (value === undefined) return undefined;
  if (value === "copilot" || value === "tencent") return value;
  throw new Error("Invalid provider in agent-routing.json at " + label);
}
function parseRecord(value: unknown, label: string): Record<string, string> {
  if (value === undefined) return {};
  if (!isRecord(value)) throw new Error("Expected an object in agent-routing.json at " + label);
  const output: Record<string, string> = {};
  for (const [key, profile] of Object.entries(value)) {
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(key) || typeof profile !== "string" ||
        !/^[a-z0-9][a-z0-9._-]*$/i.test(profile)) {
      throw new Error("Invalid route in agent-routing.json at " + label + "." + key);
    }
    output[key] = profile;
  }
  return output;
}
export function validateAgentRouting(value: unknown): AgentRoutingConfig {
  if (!isRecord(value) || value.schemaVersion !== 1 ||
      typeof value.defaultProfile !== "string" || !isRecord(value.profiles)) {
    throw new Error("agent-routing.json must use schemaVersion 1 with defaultProfile and profiles");
  }
  const profiles: Record<string, ModelProfile> = {};
  for (const [name, raw] of Object.entries(value.profiles)) {
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name) || !isRecord(raw)) {
      throw new Error("Invalid model profile: " + name);
    }
    const profile: ModelProfile = {};
    const provider = parseProvider(raw.provider, "profiles." + name + ".provider");
    if (provider) profile.provider = provider;
    if (raw.model !== undefined) {
      if (typeof raw.model !== "string" || !raw.model.trim() || raw.model.length > 200) {
        throw new Error("Invalid model ID in profile: " + name);
      }
      profile.model = raw.model.trim();
    }
    if (raw.timeoutMs !== undefined) {
      if (!Number.isInteger(raw.timeoutMs) || (raw.timeoutMs as number) < 1_000 ||
          (raw.timeoutMs as number) > 1_800_000) {
        throw new Error("Invalid timeoutMs in model profile: " + name);
      }
      profile.timeoutMs = raw.timeoutMs as number;
    }
    profiles[name] = profile;
  }
  const skills = parseRecord(value.skills, "skills");
  const agents = parseRecord(value.agents, "agents");
  const defaultProfile = value.defaultProfile;
  if (!profiles[defaultProfile]) throw new Error("defaultProfile is not defined in profiles");
  for (const [scope, routes] of [["skills", skills], ["agents", agents]] as const) {
    for (const [key, profile] of Object.entries(routes)) {
      if (!profiles[profile]) throw new Error("Unknown model profile " + profile + " in " + scope + "." + key);
    }
  }
  const maxParallelAgents = value.maxParallelAgents ?? 3;
  const maxSummaryChars = value.maxSummaryChars ?? 6_000;
  if (typeof maxParallelAgents !== "number" || !Number.isInteger(maxParallelAgents) || maxParallelAgents < 1 || maxParallelAgents > 8) {
    throw new Error("maxParallelAgents must be an integer from 1 to 8");
  }
  if (typeof maxSummaryChars !== "number" || !Number.isInteger(maxSummaryChars) || maxSummaryChars < 1_000 || maxSummaryChars > 20_000) {
    throw new Error("maxSummaryChars must be an integer from 1000 to 20000");
  }
  return { schemaVersion: 1, defaultProfile, profiles, skills, agents,
    maxParallelAgents: maxParallelAgents as number, maxSummaryChars: maxSummaryChars as number };
}

export async function loadAgentRouting(rootPath: string): Promise<AgentRoutingConfig> {
  const raw = await readArtifact(rootPath, "agent-routing.json");
  if (!raw) return DEFAULT_AGENT_ROUTING;
  let value: unknown;
  try { value = JSON.parse(raw) as unknown; }
  catch (error) {
    throw new Error("Invalid .legacy-modernization/agent-routing.json: " +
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
  if (!profile) throw new Error("Model profile is missing: " + profileName);
  const provider = profile.provider ?? base.provider;
  const providerDefaultModel = provider === base.provider ? base.model
    : provider === "copilot"
      ? process.env.COPILOT_MODEL?.trim() || "auto"
      : process.env.TENCENT_MODEL?.trim() || "deepseek-v4.1-flash";
  return {
    profile: profileName,
    provider,
    model: forcedModel ?? profile.model ?? providerDefaultModel,
    timeoutMs: profile.timeoutMs ?? base.timeoutMs,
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
