#!/usr/bin/env node
import { resolve } from "node:path";
import { loadConfig } from "./config.js";
import { createAgentProvider } from "./agents/factory.js";
import { scanRepository } from "./discovery/scanner.js";
import { createAssessment, createMigrationPlan } from "./modernization/service.js";
import { readArtifact, writeArtifact } from "./storage/artifacts.js";

interface ParsedArgs {
  positionals: string[];
  provider?: string;
  model?: string;
  timeoutMs?: number;
}

function parseArgs(args: string[]): ParsedArgs {
  const parsed: ParsedArgs = { positionals: [] };
  for (let index = 0; index < args.length; index += 1) {
    const current = args[index]!;
    const readValue = (name: string): string => {
      const value = args[index + 1];
      if (!value || value.startsWith("--")) throw new Error("Missing value for " + name);
      index += 1;
      return value;
    };

    if (current === "--provider") parsed.provider = readValue(current);
    else if (current.startsWith("--provider=")) parsed.provider = current.slice("--provider=".length);
    else if (current === "--model") parsed.model = readValue(current);
    else if (current.startsWith("--model=")) parsed.model = current.slice("--model=".length);
    else if (current === "--timeout-ms") {
      const value = Number(readValue(current));
      if (!Number.isInteger(value)) throw new Error("--timeout-ms must be an integer");
      parsed.timeoutMs = value;
    } else if (current.startsWith("--timeout-ms=")) {
      const value = Number(current.slice("--timeout-ms=".length));
      if (!Number.isInteger(value)) throw new Error("--timeout-ms must be an integer");
      parsed.timeoutMs = value;
    } else if (current === "--help" || current === "-h") {
      parsed.positionals.push("--help");
    } else if (current.startsWith("--")) {
      throw new Error("Unknown option: " + current);
    } else {
      parsed.positionals.push(current);
    }
  }
  return parsed;
}

function printHelp(): void {
  console.log([
    "legacy-to-new — evidence-first legacy modernization",
    "",
    "Usage:",
    "  legacy-to-new discover [repository-path]",
    "  legacy-to-new assess [repository-path] [--provider copilot|tencent] [--model name]",
    "  legacy-to-new plan [repository-path] [--provider copilot|tencent] [--model name]",
    "",
    "Commands:",
    "  discover  Scan source files and build manifests; does not call an AI provider.",
    "  assess    Generate an evidence-based modernization assessment.",
    "  plan      Generate a staged, reviewable migration plan from assessment.md.",
    "",
    "Options:",
    "  --provider       AI provider (default: AI_PROVIDER or copilot)",
    "  --model          Model override (default: provider-specific config)",
    "  --timeout-ms     Request timeout (default: AI_TIMEOUT_MS or 180000)",
    "  --help           Show this help",
    "",
    "Artifacts are written under <repository>/.legacy-modernization/.",
    "This initial version does not edit source files or execute migration tasks.",
  ].join("\n"));
}

function printDiscovery(snapshot: Awaited<ReturnType<typeof scanRepository>>): void {
  console.log("Repository: " + snapshot.root);
  console.log("Files scanned: " + snapshot.totalFiles + (snapshot.truncated ? " (limit reached)" : ""));
  console.log("Build systems: " + (snapshot.buildSystems.join(", ") || "not detected"));
  console.log("Languages:");
  for (const [language, count] of Object.entries(snapshot.languageCounts)) {
    console.log("  " + language + ": " + count);
  }
  console.log("Snapshot: " + snapshot.root + "/.legacy-modernization/discovery.json");
}

async function main(): Promise<void> {
  const command = process.argv[2] ?? "help";
  const parsed = parseArgs(process.argv.slice(3));
  if (command === "help" || command === "--help" || command === "-h" || parsed.positionals.includes("--help")) {
    printHelp();
    return;
  }
  if (!["discover", "inspect", "assess", "plan"].includes(command)) {
    throw new Error("Unknown command: " + command);
  }

  const rootPath = resolve(parsed.positionals[0] ?? process.cwd());
  const snapshot = await scanRepository(rootPath);
  await writeArtifact(rootPath, "discovery.json", JSON.stringify(snapshot, null, 2) + "\n");

  if (command === "discover" || command === "inspect") {
    printDiscovery(snapshot);
    return;
  }

  const config = loadConfig({
    ...(parsed.provider ? { provider: parsed.provider } : {}),
    ...(parsed.model ? { model: parsed.model } : {}),
    ...(parsed.timeoutMs !== undefined ? { timeoutMs: parsed.timeoutMs } : {}),
  });
  const provider = createAgentProvider(config.provider);

  if (command === "assess") {
    console.log("Generating assessment with " + config.provider + "...");
    const assessment = await createAssessment(rootPath, snapshot, provider, config);
    const path = await writeArtifact(rootPath, "assessment.md", assessment.trim() + "\n");
    console.log("Assessment written: " + path);
    return;
  }

  const assessment = await readArtifact(rootPath, "assessment.md");
  if (!assessment) {
    throw new Error(
      "No assessment found. Run 'legacy-to-new assess " + rootPath + "' and review assessment.md first.",
    );
  }

  console.log("Generating migration plan with " + config.provider + "...");
  const plan = await createMigrationPlan(rootPath, snapshot, assessment, provider, config);
  const path = await writeArtifact(rootPath, "migration-plan.md", plan.trim() + "\n");
  console.log("Migration plan written: " + path);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
