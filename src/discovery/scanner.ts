import { readdir, readFile, stat } from "node:fs/promises";
import { basename, extname, join, relative, resolve, sep } from "node:path";

const DEFAULT_MAX_FILES = 3_000;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_CONTEXT_FILES = 24;
const MAX_CONTEXT_CHARS = 36_000;
const MAX_CONTEXT_FILE_CHARS = 5_000;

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
  ".go", ".rs", ".c", ".h", ".cc", ".cpp", ".hpp", ".cs",
  ".fs", ".vb", ".php", ".rb", ".r", ".m", ".mm", ".swift",
  ".dart", ".vue", ".svelte", ".sql", ".sh", ".bash", ".ps1",
  ".cbl", ".cob", ".cpy", ".cobol", ".jcl", ".proc",
  ".bat", ".cmd", ".gradle", ".properties", ".ini", ".cfg",
  ".conf", ".proto", ".graphql", ".gql", ".tf", ".tfvars",
  ".lock", ".sum", ".mod", ".sln", ".csproj", ".props", ".targets",
]);

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  ".ts": "TypeScript", ".tsx": "TypeScript", ".js": "JavaScript",
  ".jsx": "JavaScript", ".mjs": "JavaScript", ".cjs": "JavaScript",
  ".java": "Java", ".kt": "Kotlin", ".kts": "Kotlin", ".groovy": "Groovy",
  ".scala": "Scala", ".py": "Python", ".pyi": "Python", ".go": "Go",
  ".rs": "Rust", ".c": "C", ".h": "C/C++", ".cc": "C++",
  ".cpp": "C++", ".hpp": "C++", ".cs": "C#", ".fs": "F#",
  ".vb": "Visual Basic", ".php": "PHP", ".rb": "Ruby", ".swift": "Swift",
  ".cbl": "COBOL", ".cob": "COBOL", ".cpy": "COBOL Copybook", ".cobol": "COBOL",
  ".jcl": "JCL", ".proc": "JCL Procedure",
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

function languageFor(fileName: string): string {
  const extension = extname(fileName).toLowerCase();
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

export async function scanRepository(
  rootPath: string,
  maxFiles = DEFAULT_MAX_FILES,
  maxDepth = 12,
): Promise<DiscoverySnapshot> {
  if (!Number.isInteger(maxFiles) || maxFiles < 1 || maxFiles > 1_000_000) {
    throw new Error("maxFiles must be an integer between 1 and 1000000");
  }
  if (!Number.isInteger(maxDepth) || maxDepth < 1 || maxDepth > 64) {
    throw new Error("maxDepth must be an integer between 1 and 64");
  }
  const root = resolve(rootPath);
  const rootInfo = await stat(root);
  if (!rootInfo.isDirectory()) throw new Error("Repository path is not a directory: " + root);

  const files: ScannedFile[] = [];
  let truncated = false;

  const walk = async (directory: string, depth: number): Promise<void> => {
    if (depth > maxDepth || files.length >= maxFiles) {
      truncated = true;
      return;
    }
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      if (files.length >= maxFiles) {
        truncated = true;
        return;
      }
      const absolutePath = join(directory, entry.name);
      const relativePath = relative(root, absolutePath).split(sep).join("/");
      if (isIgnoredPath(relativePath)) continue;

      if (entry.isDirectory()) {
        await walk(absolutePath, depth + 1);
        continue;
      }
      if (!entry.isFile() || !isTextCandidate(entry.name)) continue;

      const fileInfo = await stat(absolutePath);
      if (fileInfo.size > MAX_FILE_BYTES) continue;
      files.push({
        path: relativePath,
        extension: extname(entry.name).toLowerCase(),
        language: languageFor(entry.name),
        sizeBytes: fileInfo.size,
      });
    }
  };

  await walk(root, 0);
  files.sort((left, right) => left.path.localeCompare(right.path));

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
    manifests: files
      .filter((file) => MANIFEST_NAMES.has(basename(file.path)))
      .map((file) => file.path),
    entryPoints: files.filter((file) => isEntryPoint(file.path)).map((file) => file.path),
    files,
  };
}

export function redactSensitiveValues(content: string): string {
  return content
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, "$1[REDACTED]")
    .replace(
      /((?:"|')?(?:password|passwd|secret|client.?secret|api.?key|access.?token|refresh.?token|authorization|private.?key)(?:"|')?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
      "$1[REDACTED]",
    )
    .replace(
      /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
      "[REDACTED PRIVATE KEY]",
    );
}

function contextScore(file: ScannedFile): number {
  const name = basename(file.path).toLowerCase();
  if (name === "readme.md" || name === "readme.rst" || name === "readme.txt") return 100;
  if (MANIFEST_NAMES.has(basename(file.path))) return 95;
  if (file.path.startsWith("docs/") || file.path.startsWith("doc/")) return 75;
  if (isEntryPoint(file.path)) return 65;
  if ([".yaml", ".yml", ".toml", ".xml", ".json", ".sql"].includes(file.extension)) return 45;
  if ([".ts", ".tsx", ".js", ".jsx", ".java", ".py", ".go", ".rs", ".cs"].includes(file.extension)) return 30;
  return 10;
}

/**
 * Select a bounded, credential-filtered context pack. Full repository contents are never
 * copied into a prompt; large files are clipped and every excerpt keeps its relative path.
 */
export async function collectContextFiles(
  rootPath: string,
  snapshot: DiscoverySnapshot,
): Promise<ContextFile[]> {
  const root = resolve(rootPath);
  const ranked = [...snapshot.files]
    .sort((left, right) => contextScore(right) - contextScore(left) || left.path.localeCompare(right.path));
  const selected: ContextFile[] = [];
  let remaining = MAX_CONTEXT_CHARS;

  for (const file of ranked) {
    if (selected.length >= MAX_CONTEXT_FILES || remaining <= 0) break;
    if (file.sizeBytes === 0 || file.sizeBytes > 256 * 1024) continue;
    if (isIgnoredPath(file.path)) continue;

    const absolutePath = resolve(root, file.path);
    if (!absolutePath.startsWith(root + sep)) continue;

    let content: string;
    try {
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
    remaining -= excerpt.length;
  }

  return selected;
}
