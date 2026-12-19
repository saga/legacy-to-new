import { mkdir, readFile, rename, writeFile, appendFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

const ARTIFACT_DIRECTORY = ".legacy-modernization";
const SAFE_NAME = /^[a-z0-9][a-z0-9._-]*$/i;
const WORKSPACE_DIRECTORIES = [
  "baseline", "evidence/inventory", "evidence/ast", "evidence/topology",
  "evidence/rules", "evidence/build", "evidence/tests", "evidence/verification",
  "evidence/security", "shards/business-rules", "equivalence/canary",
  "equivalence/fresh", "logs", "cache", "scratch",
] as const;

function artifactPath(rootPath: string, name: string): string {
  if (!SAFE_NAME.test(name)) throw new Error("Invalid artifact name: " + name);
  const root = resolve(rootPath);
  const directory = resolve(root, ARTIFACT_DIRECTORY);
  const relativeDirectory = relative(root, directory);
  if (isAbsolute(relativeDirectory) || relativeDirectory === ".." || relativeDirectory.startsWith(".." + sep)) {
    throw new Error("Artifact directory escapes repository root");
  }
  return join(directory, name);
}

function workspaceFilePath(rootPath: string, relativePath: string): string {
  if (!relativePath || isAbsolute(relativePath)) throw new Error("Workspace file path must be relative");
  const segments = relativePath.replace(/\\/g, "/").split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === ".." || !SAFE_NAME.test(segment))) {
    throw new Error("Invalid workspace file path: " + relativePath);
  }
  const root = resolve(rootPath);
  const directory = resolve(root, ARTIFACT_DIRECTORY);
  const destination = resolve(directory, ...segments);
  const relativeDestination = relative(directory, destination);
  if (isAbsolute(relativeDestination) || relativeDestination === ".." ||
      relativeDestination.startsWith(".." + sep)) {
    throw new Error("Workspace file path escapes artifact directory");
  }
  return destination;
}

export async function initializeArtifactLayout(rootPath: string): Promise<void> {
  const root = resolve(rootPath);
  const directory = resolve(root, ARTIFACT_DIRECTORY);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  for (const child of WORKSPACE_DIRECTORIES) {
    await mkdir(resolve(directory, child), { recursive: true, mode: 0o700 });
  }
}

export async function writeArtifact(
  rootPath: string, name: string, content: string,
): Promise<string> {
  const destination = artifactPath(rootPath, name);
  const directory = resolve(rootPath, ARTIFACT_DIRECTORY);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = destination + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temporary, content, { encoding: "utf8", mode: 0o600, flag: "wx" });
    await rename(temporary, destination);
  } catch (error) {
    throw new Error("Unable to write modernization artifact " + name + ": " +
      (error instanceof Error ? error.message : String(error)));
  }
  return destination;
}

export async function readArtifact(rootPath: string, name: string): Promise<string | undefined> {
  try {
    return await readFile(artifactPath(rootPath, name), "utf8");
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

export async function writeWorkspaceFile(
  rootPath: string, relativePath: string, content: string,
): Promise<string> {
  const destination = workspaceFilePath(rootPath, relativePath);
  const directory = resolve(destination, "..");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = destination + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temporary, content, { encoding: "utf8", mode: 0o600, flag: "wx" });
    await rename(temporary, destination);
  } catch (error) {
    throw new Error("Unable to write workspace file " + relativePath + ": " +
      (error instanceof Error ? error.message : String(error)));
  }
  return destination;
}

export async function readWorkspaceFile(
  rootPath: string, relativePath: string,
): Promise<string | undefined> {
  try {
    return await readFile(workspaceFilePath(rootPath, relativePath), "utf8");
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

export async function appendWorkspaceFile(
  rootPath: string, relativePath: string, content: string,
): Promise<string> {
  const destination = workspaceFilePath(rootPath, relativePath);
  await mkdir(resolve(destination, ".."), { recursive: true, mode: 0o700 });
  await appendFile(destination, content, { encoding: "utf8", mode: 0o600, flag: "a" });
  return destination;
}
