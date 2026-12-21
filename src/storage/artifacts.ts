import { mkdir, lstat, rename, writeFile, appendFile, unlink, stat, rm } from "node:fs/promises";
import { readFileWithinRoot } from "./safe-read.js";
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

function checkedSegments(path: string): string[] {
  if (!path || isAbsolute(path)) throw new Error("工作区路径必须是非空相对路径");
  const segments = path.replace(/\\/g, "/").split("/");
  if (segments.some((segment, index) =>
    !segment || segment === "." || segment === ".." ||
    !(index === 0 && segment === ARTIFACT_DIRECTORY) && !SAFE_NAME.test(segment))) {
    throw new Error("工作区路径包含非法片段：" + path);
  }
  return segments;
}

/** 逐级检查工作区目录，拒绝符号链接，避免写入目标逃逸到仓库之外。 */
async function ensureSafeDirectory(
  rootPath: string, relativePath: string, create: boolean,
): Promise<string | undefined> {
  const root = resolve(rootPath);
  const rootInfo = await stat(root);
  if (!rootInfo.isDirectory()) throw new Error("仓库路径不是目录：" + root);

  let current = root;
  if (!relativePath) return current;
  for (const segment of checkedSegments(relativePath)) {
    current = join(current, segment);
    let info;
    try {
      info = await lstat(current);
    } catch (error) {
      if (!error || typeof error !== "object" || !("code" in error) || error.code !== "ENOENT") throw error;
      if (!create) return undefined;
      try {
        await mkdir(current, { mode: 0o700 });
      } catch (mkdirError) {
        if (!mkdirError || typeof mkdirError !== "object" || !("code" in mkdirError) || mkdirError.code !== "EEXIST") {
          throw mkdirError;
        }
      }
      info = await lstat(current);
    }
    if (info.isSymbolicLink()) throw new Error("工作区目录不能是符号链接：" + current);
    if (!info.isDirectory()) throw new Error("工作区路径组件不是目录：" + current);
  }
  return current;
}

async function safeFilePath(
  rootPath: string, relativePath: string, createParents: boolean,
): Promise<string | undefined> {
  const segments = checkedSegments(relativePath);
  const fileName = segments.pop()!;
  const parent = segments.join("/");
  const directory = await ensureSafeDirectory(rootPath, parent, createParents);
  if (!directory) return undefined;

  const destination = join(directory, fileName);
  try {
    const info = await lstat(destination);
    if (info.isSymbolicLink()) throw new Error("工作区文件不能是符号链接：" + destination);
    if (!info.isFile()) throw new Error("工作区目标不是普通文件：" + destination);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return destination;
    throw error;
  }
  return destination;
}

function artifactPath(rootPath: string, name: string): string {
  if (!SAFE_NAME.test(name)) throw new Error("产物名称不合法：" + name);
  const root = resolve(rootPath);
  const directory = resolve(root, ARTIFACT_DIRECTORY);
  const relativeDirectory = relative(root, directory);
  if (isAbsolute(relativeDirectory) || relativeDirectory === ".." || relativeDirectory.startsWith(".." + sep)) {
    throw new Error("产物目录越过仓库根目录");
  }
  return join(directory, name);
}

function workspaceFilePath(rootPath: string, relativePath: string): string {
  const segments = checkedSegments(relativePath);
  const root = resolve(rootPath);
  const directory = resolve(root, ARTIFACT_DIRECTORY);
  const destination = resolve(directory, ...segments);
  const relativeDestination = relative(directory, destination);
  if (isAbsolute(relativeDestination) || relativeDestination === ".." ||
      relativeDestination.startsWith(".." + sep)) {
    throw new Error("工作区文件路径越过产物目录");
  }
  return destination;
}

export async function initializeArtifactLayout(rootPath: string): Promise<void> {
  const workspaceDirectory = await ensureSafeDirectory(rootPath, ARTIFACT_DIRECTORY, true);
  for (const child of WORKSPACE_DIRECTORIES) {
    await ensureSafeDirectory(rootPath, ARTIFACT_DIRECTORY + "/" + child, true);
  }
  if (!workspaceDirectory) throw new Error("无法创建现代化工作区目录");
  // 工作区自带忽略规则，避免目标仓库把 .legacy-modernization/ 误提交。
  const ignorePath = join(workspaceDirectory, ".gitignore");
  try {
    const info = await lstat(ignorePath);
    if (info.isSymbolicLink()) throw new Error("工作区文件不能是符号链接：" + ignorePath);
    if (!info.isFile()) throw new Error("工作区目标不是普通文件：" + ignorePath);
  } catch (error) {
    if (!error || typeof error !== "object" || !("code" in error) || error.code !== "ENOENT") throw error;
    try {
      await writeFile(ignorePath, "*\n", { encoding: "utf8", mode: 0o600, flag: "wx" });
    } catch (writeError) {
      if (!writeError || typeof writeError !== "object" || !("code" in writeError) || writeError.code !== "EEXIST") {
        throw writeError;
      }
    }
  }
}

export async function writeArtifact(rootPath: string, name: string, content: string): Promise<string> {
  artifactPath(rootPath, name);
  const destination = await safeFilePath(rootPath, ARTIFACT_DIRECTORY + "/" + name, true);
  if (!destination) throw new Error("无法创建产物目录：" + name);
  const temporary = destination + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temporary, content, { encoding: "utf8", mode: 0o600, flag: "wx" });
    await rename(temporary, destination);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw new Error("写入现代化产物失败 " + name + "：" +
      (error instanceof Error ? error.message : String(error)));
  }
  return destination;
}

export async function readArtifact(rootPath: string, name: string): Promise<string | undefined> {
  artifactPath(rootPath, name);
  const path = await safeFilePath(rootPath, ARTIFACT_DIRECTORY + "/" + name, false);
  if (!path) return undefined;
  try {
    return (await readFileWithinRoot(rootPath, ARTIFACT_DIRECTORY + "/" + name, 1024 * 1024 * 1024)).toString("utf8");
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

export async function removeArtifact(rootPath: string, name: string): Promise<void> {
  artifactPath(rootPath, name);
  const path = await safeFilePath(rootPath, ARTIFACT_DIRECTORY + "/" + name, false);
  if (!path) return;
  await unlink(path).catch((error: unknown) => {
    if (!error || typeof error !== "object" || !("code" in error) || error.code !== "ENOENT") throw error;
  });
}

export async function writeWorkspaceFile(rootPath: string, relativePath: string, content: string): Promise<string> {
  workspaceFilePath(rootPath, relativePath);
  const destination = await safeFilePath(rootPath, ARTIFACT_DIRECTORY + "/" + relativePath, true);
  if (!destination) throw new Error("无法创建工作区文件：" + relativePath);
  const temporary = destination + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temporary, content, { encoding: "utf8", mode: 0o600, flag: "wx" });
    await rename(temporary, destination);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw new Error("写入工作区文件失败 " + relativePath + "：" +
      (error instanceof Error ? error.message : String(error)));
  }
  return destination;
}

export async function readWorkspaceFile(rootPath: string, relativePath: string): Promise<string | undefined> {
  workspaceFilePath(rootPath, relativePath);
  const path = await safeFilePath(rootPath, ARTIFACT_DIRECTORY + "/" + relativePath, false);
  if (!path) return undefined;
  try {
    return (await readFileWithinRoot(rootPath, ARTIFACT_DIRECTORY + "/" + relativePath, 1024 * 1024 * 1024)).toString("utf8");
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

export async function removeWorkspaceFile(rootPath: string, relativePath: string): Promise<void> {
  workspaceFilePath(rootPath, relativePath);
  const path = await safeFilePath(rootPath, ARTIFACT_DIRECTORY + "/" + relativePath, false);
  if (!path) return;
  await unlink(path).catch((error: unknown) => {
    if (!error || typeof error !== "object" || !("code" in error) || error.code !== "ENOENT") throw error;
  });
}

/** 安全删除工作区内的目录；逐级拒绝符号链接，避免删除路径逃逸。 */
export async function removeWorkspaceDirectory(rootPath: string, relativePath: string): Promise<void> {
  checkedSegments(relativePath);
  const directory = await ensureSafeDirectory(rootPath, ARTIFACT_DIRECTORY + "/" + relativePath, false);
  if (!directory) return;
  await rm(directory, { recursive: true, force: true });
}

export async function appendWorkspaceFile(rootPath: string, relativePath: string, content: string): Promise<string> {
  workspaceFilePath(rootPath, relativePath);
  const destination = await safeFilePath(rootPath, ARTIFACT_DIRECTORY + "/" + relativePath, true);
  if (!destination) throw new Error("无法创建工作区日志：" + relativePath);
  await appendFile(destination, content, { encoding: "utf8", mode: 0o600, flag: "a" });
  return destination;
}
