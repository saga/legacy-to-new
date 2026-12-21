import { constants as fsConstants } from "node:fs";
import { lstat, open, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

export type SafeRootFileReader = (relativePath: string, maxBytes: number) => Promise<Buffer>;

function assertInsideRoot(root: string, target: string, label: string): void {
  const rel = relative(root, target);
  if (isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep)) {
    throw new Error(label + " 路径越过仓库根目录：" + target);
  }
}

/**
 * Reads a regular file only when its canonical path remains under the selected root.
 * The final component is opened with O_NOFOLLOW where the platform supports it.
 */
export async function createSafeRootFileReader(rootPath: string): Promise<SafeRootFileReader> {
  const root = await realpath(resolve(rootPath));
  const rootInfo = await stat(root);
  if (!rootInfo.isDirectory()) throw new Error("源码根路径不是目录：" + root);

  return async (relativePath: string, maxBytes: number): Promise<Buffer> => {
    if (!relativePath || isAbsolute(relativePath) || !Number.isInteger(maxBytes) || maxBytes < 0) {
      throw new Error("源码读取参数无效：" + relativePath);
    }
    const normalized = relativePath.replace(/\\/g, "/");
    const segments = normalized.split("/");
    if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
      throw new Error("源码路径包含非法片段：" + relativePath);
    }
    const absolute = resolve(root, ...segments);
    assertInsideRoot(root, absolute, "源码");
    let current = root;
    let initialInfo;
    for (let index = 0; index < segments.length; index += 1) {
      current = join(current, segments[index]!);
      const info = await lstat(current);
      if (info.isSymbolicLink()) {
        throw new Error("源码路径的文件或目录组件不能是符号链接：" + relativePath);
      }
      const isLast = index === segments.length - 1;
      if (!isLast && !info.isDirectory()) {
        throw new Error("源码路径的中间组件必须是目录：" + relativePath);
      }
      if (isLast && !info.isFile()) {
        throw new Error("源码必须是普通文件：" + relativePath);
      }
      if (isLast) initialInfo = info;
    }
    if (!initialInfo) throw new Error("源码路径缺少文件组件：" + relativePath);
    if (initialInfo.size > maxBytes) {
      throw new Error("源码文件超过读取大小上限：" + relativePath);
    }
    const canonical = await realpath(absolute);
    assertInsideRoot(root, canonical, "源码真实");
    const noFollow = typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0;
    const handle = await open(canonical, fsConstants.O_RDONLY | noFollow);
    try {
      const openedInfo = await handle.stat();
      if (!openedInfo.isFile() || openedInfo.size > maxBytes) {
        throw new Error("打开的源码不是普通文件或超过大小上限：" + relativePath);
      }
      const bytes = await handle.readFile();
      if (bytes.byteLength > maxBytes) {
        throw new Error("源码读取期间文件增长并超过大小上限：" + relativePath);
      }
      return bytes;
    } finally {
      await handle.close();
    }
  };
}

export async function readFileWithinRoot(
  rootPath: string,
  relativePath: string,
  maxBytes: number,
): Promise<Buffer> {
  return (await createSafeRootFileReader(rootPath))(relativePath, maxBytes);
}
