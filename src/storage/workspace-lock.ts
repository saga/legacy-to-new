import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { join, resolve } from "node:path";
import { constants as fsConstants } from "node:fs";
import { mkdir, open, lstat, unlink, type FileHandle } from "node:fs/promises";

interface LockOwner {
  token: string;
  pid: number;
  host: string;
  acquiredAt: string;
}

export interface WorkspaceLockOptions {
  /** Maximum time to wait for another local process to finish its short state transaction. */
  waitMs?: number;
  /** A lock with no readable owner may be reclaimed after this interval. */
  abandonedLockMs?: number;
}

async function readLockOwner(path: string): Promise<LockOwner | undefined> {
  const noFollow = typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0;
  let handle: FileHandle;
  try {
    handle = await open(path, fsConstants.O_RDONLY | noFollow);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error &&
        (error.code === "ENOENT" || error.code === "ELOOP")) return undefined;
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > 64 * 1024) return undefined;
    let parsed: Partial<LockOwner>;
    try { parsed = JSON.parse(await handle.readFile("utf8")) as Partial<LockOwner>; }
    catch { return undefined; }
    if (typeof parsed.token !== "string" || typeof parsed.pid !== "number" ||
        typeof parsed.host !== "string" || typeof parsed.acquiredAt !== "string") return undefined;
    return parsed as LockOwner;
  } finally {
    await handle.close();
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !!error && typeof error === "object" && "code" in error && error.code !== "ESRCH";
  }
}

async function removeAbandonedReaper(
  path: string,
  host: string,
  abandonedLockMs: number,
): Promise<void> {
  const info = await lstat(path).catch((error: unknown) => {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  });
  if (!info) return;
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new Error("工作区 reaper 锁必须是普通文件：" + path);
  }
  let owner: LockOwner | undefined;
  try { owner = await readLockOwner(path); }
  catch { /* unreadable reaper state remains unknown and is governed by its age */ }
  const abandoned = owner && typeof owner.pid === "number" && typeof owner.host === "string"
    ? owner.host === host && !isProcessAlive(owner.pid)
    : !owner && Date.now() - info.mtimeMs > abandonedLockMs;
  if (abandoned) await unlink(path).catch(() => undefined);
}

async function ensureDirectory(path: string): Promise<void> {
  try {
    await mkdir(path, { mode: 0o700 });
  } catch (error) {
    if (!error || typeof error !== "object" || !("code" in error) || error.code !== "EEXIST") throw error;
  }
  const info = await lstat(path);
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new Error("工作区锁目录不能是符号链接或普通文件：" + path);
  }
}

/**
 * Local-filesystem, cross-process mutex for short workspace metadata transactions.
 * It deliberately fails closed for a lock owned by another host; use a distributed
 * coordinator/database rather than assuming a shared filesystem is a safe lock service.
 */
async function withNamedWorkspaceLock<T>(
  rootPath: string,
  operation: () => Promise<T>,
  options: WorkspaceLockOptions,
  lockName: "workspace" | "run",
): Promise<T> {
  const root = resolve(rootPath);
  const rootInfo = await lstat(root);
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) {
    throw new Error("工作区根目录不是安全的普通目录：" + root);
  }

  const workDir = join(root, ".legacy-modernization");
  const lockDir = join(workDir, "locks");
  await ensureDirectory(workDir);
  await ensureDirectory(lockDir);

  const lockPath = join(lockDir, lockName + ".lock");
  const reclaimPath = join(lockDir, lockName + ".reclaim");
  const waitMs = options.waitMs ?? 30_000;
  const abandonedLockMs = options.abandonedLockMs ?? 60_000;
  const startedWaiting = Date.now();
  const host = hostname();
  const token = randomUUID();
  let handle: FileHandle | undefined;

  for (;;) {
    const existingInfo = await lstat(lockPath).catch((error: unknown) => {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return undefined;
      throw error;
    });
    if (existingInfo?.isSymbolicLink() || (existingInfo && !existingInfo.isFile())) {
      throw new Error("工作区锁必须是普通文件：" + lockPath);
    }

    try {
      handle = await open(lockPath, "wx", 0o600);
      const owner: LockOwner = { token, pid: process.pid, host, acquiredAt: new Date().toISOString() };
      await handle.writeFile(JSON.stringify(owner), "utf8");
      await handle.sync();
      break;
    } catch (error) {
      if (handle) {
        await handle.close().catch(() => undefined);
        handle = undefined;
      }
      if (!error || typeof error !== "object" || !("code" in error) || error.code !== "EEXIST") throw error;

      const info = await lstat(lockPath).catch((statError: unknown) => {
        if (statError && typeof statError === "object" && "code" in statError && statError.code === "ENOENT") return undefined;
        throw statError;
      });
      if (info?.isSymbolicLink() || (info && !info.isFile())) {
        throw new Error("工作区锁必须是普通文件：" + lockPath);
      }

      let owner: LockOwner | undefined;
      if (info) {
        try { owner = await readLockOwner(lockPath); }
        catch { /* an empty or unreadable lock is handled as an unknown owner below */ }
      }

      let reclaimable = false;
      if (info && owner?.host === host) {
        reclaimable = !isProcessAlive(owner.pid);
      } else if (info && !owner && Date.now() - info.mtimeMs > abandonedLockMs) {
        // The process may have died after wx creation but before writing the owner record.
        reclaimable = true;
      } else if (info && owner && owner.host !== host && Date.now() - info.mtimeMs > abandonedLockMs) {
        // A remote PID cannot be checked safely from this process.
        reclaimable = false;
      }

      if (reclaimable) {
        let reaper: FileHandle | undefined;
        let reaperOwner: LockOwner | undefined;
        try {
          reaper = await open(reclaimPath, "wx", 0o600);
          reaperOwner = { token: randomUUID(), pid: process.pid, host, acquiredAt: new Date().toISOString() };
          await reaper.writeFile(JSON.stringify(reaperOwner), "utf8");
          await reaper.sync();
          const latestInfo = await lstat(lockPath).catch(() => undefined);
          if (latestInfo && latestInfo.dev === info?.dev && latestInfo.ino === info?.ino) {
            let latestOwner: LockOwner | undefined;
            try { latestOwner = await readLockOwner(lockPath); }
            catch { /* an abandoned partial file can be removed after the age check */ }
            const sameOwner = owner ? latestOwner?.token === owner.token : !latestOwner;
            const stillAbandoned = latestOwner
              ? latestOwner.host === host && !isProcessAlive(latestOwner.pid)
              : Date.now() - latestInfo.mtimeMs > abandonedLockMs;
            if (sameOwner && stillAbandoned) await unlink(lockPath).catch(() => undefined);
          }
        } catch (reaperError) {
          if (reaperError && typeof reaperError === "object" && "code" in reaperError && reaperError.code === "EEXIST") {
            await removeAbandonedReaper(reclaimPath, host, abandonedLockMs);
          } else {
            throw reaperError;
          }
        } finally {
          await reaper?.close().catch(() => undefined);
          if (reaperOwner) {
            try {
              const currentReaper = await readLockOwner(reclaimPath);
              if (currentReaper?.token === reaperOwner.token) await unlink(reclaimPath);
            } catch { /* this reaper was already reclaimed or removed */ }
          }
        }
        continue;
      }

      if (Date.now() - startedWaiting >= waitMs) {
        const ownerLabel = owner ? `pid ${owner.pid} on ${owner.host}` : "unrecognized owner";
        throw new Error(`等待工作区锁超时（${ownerLabel}）。同一工作区的 CLI 阶段不能并发写入。`);
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 40 + Math.floor(Math.random() * 40)));
    }
  }

  const refresh = setInterval(() => {
    const at = new Date();
    void handle?.utimes(at, at).catch(() => undefined);
  }, 10_000);
  refresh.unref();

  try {
    return await operation();
  } finally {
    clearInterval(refresh);
    await handle?.close().catch(() => undefined);
    try {
      const current = await readLockOwner(lockPath);
      if (current?.token === token) await unlink(lockPath);
    } catch { /* another process may already have reclaimed a dead-owner lock */ }
  }
}

/** 短事务状态锁：保护 workspace-state.json 的读取、修改和提交。 */
export function withWorkspaceLock<T>(
  rootPath: string,
  operation: () => Promise<T>,
  options: WorkspaceLockOptions = {},
): Promise<T> {
  return withNamedWorkspaceLock(rootPath, operation, options, "workspace");
}

/**
 * 整个 mutating CLI command 的独占锁。同一工作区不允许两个命令同时改写产物；
 * 同一个命令内部的 Specialist Agents 仍可按配置并行运行。
 */
export function withWorkspaceRunLock<T>(
  rootPath: string,
  operation: () => Promise<T>,
  options: WorkspaceLockOptions = {},
): Promise<T> {
  return withNamedWorkspaceLock(rootPath, operation, options, "run");
}
