import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, extname, isAbsolute, join, relative, resolve, sep } from "node:path";

const DEFAULT_MAX_FILES = 3_000;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const DISCOVERY_CONTEXT_LIMITS = {
  files: 24,
  characters: 36_000,
  fileCharacters: 5_000,
  filesPerModule: 4,
} as const;

const MAX_CONTEXT_FILES = DISCOVERY_CONTEXT_LIMITS.files;
const MAX_CONTEXT_CHARS = DISCOVERY_CONTEXT_LIMITS.characters;
const MAX_CONTEXT_FILE_CHARS = DISCOVERY_CONTEXT_LIMITS.fileCharacters;

const IGNORED_DIRS = new Set([
  ".git", ".hg", ".svn", "node_modules", "bower_components", "vendor",
  "dist", "build", "out", "coverage", ".next", ".nuxt", ".angular",
  ".venv", "venv", "__pycache__", ".pytest_cache", ".mypy_cache",
  "bin", "obj", "target", ".gradle", ".idea", ".vscode-test",
  ".legacy-modernization", ".output",
]);

const TEXT_EXTENSIONS = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".jsonc",
  ".md", ".mdx", ".txt", ".rst", ".yaml", ".yml", ".toml", ".xml",
  ".html", ".htm", ".css", ".scss", ".sass", ".less", ".svg",
  ".java", ".kt", ".kts", ".groovy", ".scala", ".py", ".pyi",
  ".go", ".rs", ".c", ".h", ".cc", ".cpp", ".cxx", ".hpp", ".hh", ".hxx",
  ".ipp", ".tpp", ".inl", ".cppm", ".ixx", ".cs",
  ".fs", ".vb", ".php", ".rb", ".r", ".m", ".mm", ".swift",
  ".dart", ".vue", ".svelte", ".sql", ".sh", ".bash", ".ps1",
  ".cbl", ".cob", ".cpy", ".cobol", ".jcl", ".proc", ".prc",
  ".bms", ".csd", ".ddl", ".dcl", ".psb", ".dbd", ".ctl",
  ".asm", ".mac", ".ca7", ".controlm", ".awk",
  ".bat", ".cmd", ".gradle", ".properties", ".ini", ".cfg",
  ".conf", ".proto", ".graphql", ".gql", ".tf", ".tfvars",
  ".lock", ".sum", ".mod", ".sln", ".csproj", ".props", ".targets",
]);

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  ".ts": "TypeScript", ".tsx": "TypeScript", ".js": "JavaScript",
  ".jsx": "JavaScript", ".mjs": "JavaScript", ".cjs": "JavaScript",
  ".java": "Java", ".kt": "Kotlin", ".kts": "Kotlin", ".groovy": "Groovy",
  ".scala": "Scala", ".py": "Python", ".pyi": "Python", ".go": "Go",
  ".rs": "Rust", ".c": "C", ".h": "C/C++", ".cc": "C++", ".cpp": "C++",
  ".cxx": "C++", ".hpp": "C++", ".hh": "C++", ".hxx": "C++",
  ".ipp": "C++ Header", ".tpp": "C++ Header", ".inl": "C++ Header",
  ".cppm": "C++ Module", ".ixx": "C++ Module", ".cs": "C#", ".fs": "F#",
  ".vb": "Visual Basic", ".php": "PHP", ".rb": "Ruby", ".swift": "Swift",
  ".cbl": "COBOL", ".cob": "COBOL", ".cpy": "COBOL Copybook", ".cobol": "COBOL",
  ".jcl": "JCL", ".proc": "JCL Procedure", ".prc": "JCL Procedure",
  ".bms": "BMS Map", ".csd": "CICS CSD", ".ddl": "SQL DDL", ".dcl": "IMS DCL",
  ".psb": "IMS PSB", ".dbd": "IMS DBD", ".ctl": "Control Cards",
  ".asm": "Assembler", ".mac": "Assembler Macro",
  ".ca7": "CA7 Scheduler", ".controlm": "Control-M Scheduler", ".awk": "AWK",
  ".dart": "Dart", ".sql": "SQL", ".html": "HTML", ".htm": "HTML",
  ".css": "CSS", ".scss": "CSS", ".sass": "CSS", ".less": "CSS",
  ".yaml": "YAML", ".yml": "YAML", ".json": "JSON", ".jsonc": "JSON",
  ".xml": "XML", ".md": "Markdown", ".mdx": "Markdown", ".sh": "Shell",
  ".bash": "Shell", ".ps1": "PowerShell", ".tf": "Terraform",
  ".proto": "Protocol Buffers", ".graphql": "GraphQL", ".gql": "GraphQL",
};

const MANIFEST_NAMES = new Set([
  "package.json", "pnpm-workspace.yaml", "angular.json", "pom.xml",
  "build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts",
  "gradle.properties", "requirements.txt", "pyproject.toml", "setup.py",
  "Pipfile", "Cargo.toml", "go.mod", "go.work", "CMakeLists.txt",
  "Makefile", "Directory.Build.props", "global.json", "composer.json",
  "Gemfile", "Podfile", "Package.swift", "pubspec.yaml",
]);

const SECRET_PATH = /(^|[._-])(secret|secrets|credential|credentials|password|private|token|apikey|api-key)([._-]|$)/i;
const SECRET_FILE = /^(\.env($|\.)|\.npmrc$|\.pypirc$|id_rsa|id_ed25519|known_hosts$)/i;
const SECRET_EXTENSION = new Set([".pem", ".p12", ".pfx", ".key", ".keystore", ".jks", ".cer", ".crt"]);

export interface ScannedFile {
  path: string;
  extension: string;
  language: string;
  sizeBytes: number;
  modifiedAtMs: number;
}

export interface DiscoverySnapshot {
  schemaVersion: 1;
  root: string;
  capturedAt: string;
  totalFiles: number;
  truncated: boolean;
  languageCounts: Record<string, number>;
  buildSystems: string[];
  manifests: string[];
  entryPoints: string[];
  files: ScannedFile[];
  directories: Array<{ path: string; modifiedAtMs: number }>;
  exclusions: {
    excludedFiles: number;
    excludedDirectories: number;
    oversizedFiles: number;
    symlinks: number;
    byReason: Record<string, number>;
    samples: Array<{ path: string; reason: string; kind: "file" | "directory" }>;
  };
  truncationReasons: string[];
}

export interface ContextFile {
  path: string;
  content: string;
  truncated: boolean;
}

function isIgnoredPath(relativePath: string): boolean {
  const segments = relativePath.split("/");
  if (segments.some((segment) => IGNORED_DIRS.has(segment))) return true;
  const fileName = basename(relativePath);
  if (SECRET_FILE.test(fileName) || SECRET_PATH.test(relativePath)) return true;
  return SECRET_EXTENSION.has(extname(fileName).toLowerCase());
}

function isTextCandidate(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  if (["dockerfile", "makefile", "jenkinsfile", "procfile", "license", "notice", ".gitmodules"].includes(lower)) return true;
  return TEXT_EXTENSIONS.has(extname(fileName).toLowerCase());
}

function normalizedExtension(fileName: string): string {
  const raw = extname(fileName);
  // Uppercase .C/.H are conventional C++ source/header suffixes on Unix-like repositories.
  if (raw === ".C") return ".cpp";
  if (raw === ".H") return ".hpp";
  return raw.toLowerCase();
}

function languageFor(fileName: string): string {
  const extension = normalizedExtension(fileName);
  if (LANGUAGE_BY_EXTENSION[extension]) return LANGUAGE_BY_EXTENSION[extension]!;
  if (["dockerfile", "makefile", "jenkinsfile", "procfile"].includes(fileName.toLowerCase())) return "Build / Config";
  return "Other";
}

function detectBuildSystems(files: readonly ScannedFile[]): string[] {
  const names = new Set(files.map((file) => basename(file.path)));
  const systems = new Set<string>();
  if (names.has("package.json")) systems.add("Node.js");
  if (names.has("angular.json")) systems.add("Angular");
  if (names.has("pom.xml")) systems.add("Maven");
  if (names.has("build.gradle") || names.has("build.gradle.kts")) systems.add("Gradle");
  if (names.has("requirements.txt") || names.has("pyproject.toml") || names.has("Pipfile")) systems.add("Python");
  if (names.has("Cargo.toml")) systems.add("Cargo / Rust");
  if (names.has("go.mod") || names.has("go.work")) systems.add("Go Modules");
  if (names.has("CMakeLists.txt") || names.has("Makefile")) systems.add("CMake / Make");
  if (files.some((file) => file.path.endsWith(".sln") || file.path.endsWith(".csproj"))) systems.add(".NET / MSBuild");
  if (names.has("composer.json")) systems.add("Composer / PHP");
  if (names.has("Gemfile")) systems.add("Bundler / Ruby");
  if (names.has("Package.swift")) systems.add("Swift Package Manager");
  if (names.has("pubspec.yaml")) systems.add("Flutter / Dart");
  if (names.has("Dockerfile")) systems.add("Docker");
  if (files.some((file) => [".cbl", ".cob", ".cobol", ".jcl", ".prc", ".proc"].includes(file.extension))) {
    systems.add("z/OS (COBOL / JCL)");
  }
  return [...systems].sort();
}

function isEntryPoint(path: string): boolean {
  const name = basename(path).toLowerCase();
  return [
    "main.ts", "main.js", "index.ts", "index.js", "server.ts", "server.js",
    "app.ts", "app.js", "main.py", "app.py", "manage.py", "main.go",
    "main.rs", "program.cs", "application.java", "main.java",
  ].includes(name);
}

function ignoredReason(relativePath: string, isDirectory: boolean): string | undefined {
  const segments = relativePath.split("/");
  if (segments.some((segment) => IGNORED_DIRS.has(segment))) return "依赖、构建或工作区目录";
  const fileName = basename(relativePath);
  if (!isDirectory && SECRET_FILE.test(fileName)) return "凭据配置文件";
  if (SECRET_PATH.test(relativePath)) return "疑似凭据路径";
  if (!isDirectory && SECRET_EXTENSION.has(extname(fileName).toLowerCase())) return "私钥或证书文件";
  return undefined;
}

export async function scanRepository(
  rootPath: string,
  maxFiles = DEFAULT_MAX_FILES,
  maxDepth = 12,
): Promise<DiscoverySnapshot> {
  if (!Number.isInteger(maxFiles) || maxFiles < 1 || maxFiles > 1_000_000) {
    throw new Error("文件数量上限必须是 1 到 1,000,000 之间的整数");
  }
  if (!Number.isInteger(maxDepth) || maxDepth < 1 || maxDepth > 64) {
    throw new Error("目录深度上限必须是 1 到 64 之间的整数");
  }
  const root = await realpath(resolve(rootPath));
  const rootInfo = await stat(root);
  if (!rootInfo.isDirectory()) throw new Error("仓库路径不是目录：" + root);

  const files: ScannedFile[] = [];
  const directories: Array<{ path: string; modifiedAtMs: number }> = [];
  const exclusions: DiscoverySnapshot["exclusions"] = {
    excludedFiles: 0, excludedDirectories: 0, oversizedFiles: 0, symlinks: 0,
    byReason: {}, samples: [],
  };
  const truncationReasons: string[] = [];
  let truncated = false;

  const recordExclusion = (path: string, reason: string, kind: "file" | "directory"): void => {
    if (kind === "file") exclusions.excludedFiles += 1;
    else exclusions.excludedDirectories += 1;
    if (reason === "超过单文件大小上限") exclusions.oversizedFiles += 1;
    if (reason === "符号链接") exclusions.symlinks += 1;
    exclusions.byReason[reason] = (exclusions.byReason[reason] ?? 0) + 1;
    if (exclusions.samples.length < 200 && reason !== "疑似凭据路径" && reason !== "凭据配置文件") {
      exclusions.samples.push({ path, reason, kind });
    }
  };

  const walk = async (directory: string, depth: number): Promise<void> => {
    const relativeDirectory = relative(root, directory).split(sep).join("/") || ".";
    if (depth > maxDepth) {
      truncated = true;
      if (!truncationReasons.includes("达到目录深度上限")) truncationReasons.push("达到目录深度上限");
      recordExclusion(relativeDirectory, "达到目录深度上限", "directory");
      return;
    }
    if (files.length >= maxFiles) {
      truncated = true;
      if (!truncationReasons.includes("达到文件数量上限")) truncationReasons.push("达到文件数量上限");
      return;
    }

    const directoryInfo = await stat(directory);
    directories.push({ path: relativeDirectory, modifiedAtMs: directoryInfo.mtimeMs });
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const absolutePath = join(directory, entry.name);
      const relativePath = relative(root, absolutePath).split(sep).join("/");
      if (files.length >= maxFiles) {
        truncated = true;
        if (!truncationReasons.includes("达到文件数量上限")) truncationReasons.push("达到文件数量上限");
        return;
      }
      if (entry.isSymbolicLink()) {
        recordExclusion(relativePath, "符号链接", "file");
        continue;
      }

      if (entry.isDirectory()) {
        const reason = ignoredReason(relativePath, true);
        if (reason) {
          recordExclusion(relativePath, reason, "directory");
          continue;
        }
        await walk(absolutePath, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;

      const ignored = ignoredReason(relativePath, false);
      if (ignored) {
        recordExclusion(relativePath, ignored, "file");
        continue;
      }
      if (!isTextCandidate(entry.name)) {
        recordExclusion(relativePath, "非文本或不在清单内的文件类型", "file");
        continue;
      }

      const fileInfo = await stat(absolutePath);
      if (fileInfo.size > MAX_FILE_BYTES) {
        recordExclusion(relativePath, "超过单文件大小上限", "file");
        continue;
      }
      files.push({
        path: relativePath,
        extension: normalizedExtension(entry.name),
        language: languageFor(entry.name),
        sizeBytes: fileInfo.size,
        modifiedAtMs: fileInfo.mtimeMs,
      });
    }
  };

  await walk(root, 0);
  files.sort((left, right) => left.path.localeCompare(right.path));
  directories.sort((left, right) => left.path.localeCompare(right.path));
  exclusions.samples.sort((left, right) => left.path.localeCompare(right.path));

  const languageCounts: Record<string, number> = {};
  for (const file of files) {
    languageCounts[file.language] = (languageCounts[file.language] ?? 0) + 1;
  }

  return {
    schemaVersion: 1,
    root,
    capturedAt: new Date().toISOString(),
    totalFiles: files.length,
    truncated,
    languageCounts: Object.fromEntries(
      Object.entries(languageCounts).sort((left, right) => right[1] - left[1]),
    ),
    buildSystems: detectBuildSystems(files),
    manifests: files.filter((file) => MANIFEST_NAMES.has(basename(file.path))).map((file) => file.path),
    entryPoints: files.filter((file) => isEntryPoint(file.path)).map((file) => file.path),
    files,
    directories,
    exclusions,
    truncationReasons,
  };
}

export async function assertDiscoveryFresh(rootPath: string, snapshot: DiscoverySnapshot): Promise<void> {
  const root = await realpath(resolve(rootPath));
  const stale: string[] = [];
  if (!Array.isArray(snapshot.directories) || !snapshot.directories.length) {
    throw new Error("扫描结果缺少目录指纹；请重新执行 npm run dev -- shard <仓库路径>");
  }
  for (const item of snapshot.directories) {
    const absolutePath = resolve(root, item.path === "." ? "" : item.path);
    const relativePath = relative(root, absolutePath);
    if (isAbsolute(relativePath) || relativePath === ".." || relativePath.startsWith(".." + sep)) {
      stale.push(item.path);
      continue;
    }
    try {
      const info = await lstat(absolutePath);
      if (info.isSymbolicLink() || !info.isDirectory() || info.mtimeMs !== item.modifiedAtMs) stale.push(item.path);
    } catch {
      stale.push(item.path);
    }
    if (stale.length >= 20) break;
  }
  if (stale.length < 20) {
    for (const item of snapshot.files) {
      const absolutePath = resolve(root, item.path);
      const relativePath = relative(root, absolutePath);
      if (isAbsolute(relativePath) || relativePath === ".." || relativePath.startsWith(".." + sep)) {
        stale.push(item.path);
        continue;
      }
      try {
        const info = await lstat(absolutePath);
        if (info.isSymbolicLink() || !info.isFile() ||
            info.size !== item.sizeBytes || info.mtimeMs !== item.modifiedAtMs) stale.push(item.path);
      } catch {
        stale.push(item.path);
      }
      if (stale.length >= 20) break;
    }
  }
  if (stale.length) {
    throw new Error("仓库内容自上次扫描后已变化，旧分析和审批不能继续使用。请重新执行 npm run dev -- shard <仓库路径>。变化示例：" +
      stale.slice(0, 5).join("、"));
  }
}

export function redactSensitiveValues(content: string): string {
  return content
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, "$1[已遮蔽]")
    .replace(
      /(["']?[\w.-]*(?:access.?token|refresh.?token|id.?token|auth.?token|token|password|passwd|secret|api.?key|authorization|private.?key|credential|cookie|connection.?string)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}\]]+)/gi,
      "$1[已遮蔽]",
    )
    .replace(
      /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
      "[已遮蔽私钥]",
    );
}

const MAX_CONTEXT_FILES_PER_MODULE = DISCOVERY_CONTEXT_LIMITS.filesPerModule;

function contextModule(path: string): string {
  const segments = path.split("/");
  if (segments.length === 1) return "_root";
  return segments.slice(0, Math.min(2, segments.length - 1)).join("/");
}

function contextScore(file: ScannedFile): number {
  const name = basename(file.path).toLowerCase();
  if (name === "readme.md" || name === "readme.rst" || name === "readme.txt") return 100;
  if (MANIFEST_NAMES.has(basename(file.path))) return 95;
  if (file.path.startsWith("docs/") || file.path.startsWith("doc/")) return 75;
  if (isEntryPoint(file.path)) return 65;
  if ([".cbl", ".cob", ".cobol"].includes(file.extension)) return 60;
  if ([".jcl", ".proc", ".prc"].includes(file.extension)) return 55;
  if (file.extension === ".cpy") return 50;
  if ([".bms", ".ddl", ".csd", ".psb", ".dbd", ".dcl"].includes(file.extension)) return 40;
  if ([".yaml", ".yml", ".toml", ".xml", ".json", ".sql"].includes(file.extension)) return 45;
  if ([".ts", ".tsx", ".js", ".jsx", ".java", ".py", ".go", ".rs", ".cs"].includes(file.extension)) return 30;
  return 10;
}

/**
 * 选择有数量上限且过滤凭据的上下文片段，不会把整个仓库内容复制到提示词中。
 * 大文件会截断，每段内容都会保留相对路径；单个模块的入选文件数受限，避免
 * 某个大模块耗尽全部上下文预算。
 */
export async function collectContextFiles(
  rootPath: string,
  snapshot: DiscoverySnapshot,
): Promise<ContextFile[]> {
  const root = resolve(rootPath);
  const ranked = [...snapshot.files]
    .sort((left, right) => contextScore(right) - contextScore(left) || left.path.localeCompare(right.path));
  const selected: ContextFile[] = [];
  const selectedByModule = new Map<string, number>();
  let remaining = MAX_CONTEXT_CHARS;

  const canonicalRoot = await realpath(root);
  for (const file of ranked) {
    if (selected.length >= MAX_CONTEXT_FILES || remaining <= 0) break;
    if (file.sizeBytes === 0 || file.sizeBytes > 256 * 1024) continue;
    if (isIgnoredPath(file.path)) continue;
    const module = contextModule(file.path);
    if ((selectedByModule.get(module) ?? 0) >= MAX_CONTEXT_FILES_PER_MODULE) continue;

    const absolutePath = resolve(root, file.path);
    const relativePath = relative(root, absolutePath);
    if (isAbsolute(relativePath) || relativePath === ".." || relativePath.startsWith(".." + sep)) continue;

    let content: string;
    try {
      const info = await lstat(absolutePath);
      if (info.isSymbolicLink() || !info.isFile()) continue;
      const canonicalPath = await realpath(absolutePath);
      const canonicalRelative = relative(canonicalRoot, canonicalPath);
      if (isAbsolute(canonicalRelative) || canonicalRelative === ".." ||
          canonicalRelative.startsWith(".." + sep)) continue;
      const bytes = await readFile(absolutePath);
      if (bytes.includes(0)) continue;
      content = bytes.toString("utf8");
    } catch {
      continue;
    }

    const limit = Math.min(MAX_CONTEXT_FILE_CHARS, remaining);
    const clipped = content.length > limit;
    const excerpt = redactSensitiveValues(content.slice(0, limit));
    selected.push({ path: file.path, content: excerpt, truncated: clipped });
    selectedByModule.set(module, (selectedByModule.get(module) ?? 0) + 1);
    remaining -= excerpt.length;
  }

  return selected;
}
