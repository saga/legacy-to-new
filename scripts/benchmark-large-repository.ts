import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { scanRepository } from "../src/discovery/scanner.js";
import { runShardedAnalysis } from "../src/discovery/shards.js";
import { initializeArtifactLayout } from "../src/storage/artifacts.js";

interface BenchmarkOptions {
  loc: number;
  files: number;
  shardSize: number;
  concurrency: number;
  cacheCheck: boolean;
  keep: boolean;
}

function parseArgs(args: string[]): BenchmarkOptions {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  for (const arg of args) {
    if (arg === "--keep" || arg === "--no-cache-check") {
      flags.add(arg);
      continue;
    }
    const match = /^(--[a-z-]+)=(.+)$/.exec(arg);
    if (!match) throw new Error("Invalid argument: " + arg + " (use --name=value)");
    values.set(match[1]!, match[2]!);
  }
  const integer = (name: string, fallback: number, min: number, max: number): number => {
    const raw = values.get(name);
    const value = raw === undefined ? fallback : Number(raw);
    if (!Number.isSafeInteger(value) || value < min || value > max) {
      throw new Error(name + " must be an integer between " + min + " and " + max);
    }
    return value;
  };
  const loc = integer("--loc", 100_000, 1_000, 1_000_000);
  const files = integer("--files", Math.min(2_000, Math.max(1, Math.ceil(loc / 200))), 1, 100_000);
  if (files > loc) throw new Error("--files cannot exceed --loc for this benchmark");
  return {
    loc,
    files,
    shardSize: integer("--shard-size", 500, 1, 2_000),
    concurrency: integer("--concurrency", 4, 1, 8),
    cacheCheck: !flags.has("--no-cache-check"),
    keep: flags.has("--keep"),
  };
}

/** Generate exactly lineCount deterministic TypeScript lines with predictable symbols/calls. */
function sourceForFile(fileIndex: number, lineCount: number): string {
  const lines: string[] = [];
  let functionIndex = 0;
  const prefix = "m" + String(fileIndex).padStart(5, "0") + "_";
  while (lines.length + 5 <= lineCount) {
    const name = prefix + "fn_" + String(functionIndex).padStart(5, "0");
    const previous = prefix + "fn_" + String(Math.max(0, functionIndex - 1)).padStart(5, "0");
    lines.push("export function " + name + "(input: number): number {");
    lines.push("  const value = input + " + (functionIndex + 1) + ";");
    lines.push(functionIndex === 0 ? "  return value;" : "  return " + previous + "(value);");
    lines.push("}");
    lines.push("");
    functionIndex += 1;
  }
  while (lines.length < lineCount) {
    lines.push("export const " + prefix + "constant_" + lines.length + " = " + lines.length + ";");
  }
  return lines.join("\n") + "\n";
}

function memorySnapshot(): Record<string, number> {
  const memory = process.memoryUsage();
  const usage = process.resourceUsage();
  return {
    rssBytes: memory.rss,
    heapUsedBytes: memory.heapUsed,
    heapTotalBytes: memory.heapTotal,
    externalBytes: memory.external,
    maxRssKiB: usage.maxRSS,
  };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const root = await mkdtemp(join(tmpdir(), "legacy-to-new-capacity-"));
  const startedAt = new Date().toISOString();
  const started = performance.now();
  let keep = options.keep;
  try {
    const sourceDirectory = join(root, "src");
    await mkdir(sourceDirectory, { recursive: true });
    const baseLines = Math.floor(options.loc / options.files);
    const remainder = options.loc % options.files;
    for (let fileIndex = 0; fileIndex < options.files; fileIndex += 1) {
      const lineCount = baseLines + (fileIndex < remainder ? 1 : 0);
      const moduleDirectory = join(sourceDirectory, "module-" + String(fileIndex % 20).padStart(2, "0"));
      await mkdir(moduleDirectory, { recursive: true });
      const filePath = join(moduleDirectory, "source-" + String(fileIndex).padStart(5, "0") + ".ts");
      await writeFile(filePath, sourceForFile(fileIndex, lineCount), "utf8");
    }

    await initializeArtifactLayout(root);
    const scanStarted = performance.now();
    const snapshot = await scanRepository(root, options.files + 10, 24);
    const scanMs = Math.round(performance.now() - scanStarted);

    const analysisStarted = performance.now();
    const result = await runShardedAnalysis(root, snapshot, {
      maxFilesPerShard: options.shardSize,
      concurrency: options.concurrency,
      force: true,
    });
    const analysisMs = Math.round(performance.now() - analysisStarted);

    let cacheCheckMs: number | undefined;
    let cacheHitsOnSecondRun: number | undefined;
    if (options.cacheCheck) {
      const cacheStarted = performance.now();
      const cached = await runShardedAnalysis(root, snapshot, {
        maxFilesPerShard: options.shardSize,
        concurrency: options.concurrency,
      });
      cacheCheckMs = Math.round(performance.now() - cacheStarted);
      cacheHitsOnSecondRun = cached.cacheHits;
    }

    const symbolCount = result.ast.files.reduce((sum, file) => sum + file.symbols.length, 0);
    const importCount = result.ast.files.reduce((sum, file) => sum + file.imports.length, 0);
    const callCount = result.ast.files.reduce((sum, file) => sum + file.calls.length, 0);
    const report = {
      benchmark: "legacy-to-new-large-repository",
      startedAt,
      completedAt: new Date().toISOString(),
      options,
      inventory: {
        requestedLoc: options.loc,
        generatedLoc: options.loc,
        files: snapshot.files.length,
        totalFiles: snapshot.totalFiles,
        truncated: snapshot.truncated,
        sourceBytes: snapshot.files.reduce((sum, file) => sum + file.sizeBytes, 0),
      },
      discovery: { durationMs: scanMs },
      shardedAnalysis: {
        durationMs: analysisMs,
        shardCount: result.manifest.shardCount,
        cacheHitsOnInitialRun: result.cacheHits,
        rebuiltShards: result.rebuiltShards,
        analyzedFiles: result.ast.analyzedFiles,
        parsedFiles: result.ast.parsedFiles,
        astCoverage: result.ast.coverage,
        symbols: symbolCount,
        imports: importCount,
        calls: callCount,
        entityNodes: result.entities.entities.length,
        entityRelations: result.entities.relations.length,
      },
      cacheReplay: options.cacheCheck ? {
        durationMs: cacheCheckMs,
        cacheHits: cacheHitsOnSecondRun,
      } : undefined,
      totalDurationMs: Math.round(performance.now() - started),
      memory: memorySnapshot(),
      limitation: "This synthetic run validates scanner/AST/shard/global EntityGraph cost only. It does not execute Business Function LLM extraction, Advisor, full host-language semantics, or prove production LOC capacity.",
    };
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    if (keep) process.stdout.write("Synthetic repository retained at: " + root + "\n");
  } finally {
    if (!keep) await rm(root, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  process.stderr.write((error instanceof Error ? error.stack : String(error)) + "\n");
  process.exitCode = 1;
});
