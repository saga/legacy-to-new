import { CopilotProvider } from "./copilot.js";
import { TencentProvider } from "./tencent.js";
import type { AgentProvider, ProviderId } from "./types.js";

export function createAgentProvider(provider: ProviderId): AgentProvider {
  switch (provider) {
    case "copilot":
      return new CopilotProvider();
    case "tencent":
      return new TencentProvider();
  }
}
