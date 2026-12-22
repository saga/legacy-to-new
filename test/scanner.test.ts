import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { assertDiscoveryFresh, collectContextFiles, redactSensitiveValues, scanRepository } from "../src/discovery/scanner.js";

test("scanner discovers project structure while excluding generated and secret files", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-to-new-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await mkdir(join(root, "node_modules", "dependency"), { recursive: true });
    await mkdir(join(root, ".git"), { recursive: true });
    await mkdir(join(root, ".legacy-modernization"), { recursive: true });
    await writeFile(join(root, "README.md"), "# Legacy application\nBuild and run the service.\n");
    await writeFile(join(root, "package.json"), JSON.stringify({ name: "old-service" }));
    await writeFile(join(root, "src", "main.ts"), "export function main() { return true; }\n");
    await writeFile(join(root, ".env"), "SECRET_TOKEN=not-for-ai\n");
    await writeFile(join(root, "service-private-key.pem"), "do not read\n");
    await writeFile(join(root, "node_modules", "dependency", "index.js"), "ignored\n");
    await writeFile(join(root, ".git", "config"), "ignored\n");
    await writeFile(join(root, ".legacy-modernization", "assessment.md"), "generated\n");

    const snapshot = await scanRepository(root);
    assert.equal(snapshot.totalFiles, 3);
    assert.deepEqual(snapshot.buildSystems, ["Node.js"]);
    assert.deepEqual(snapshot.manifests, ["package.json"]);
    assert.deepEqual(snapshot.entryPoints, ["src/main.ts"]);
    assert.equal(snapshot.languageCounts.TypeScript, 1);
    assert.ok(snapshot.exclusions.excludedDirectories >= 3);
    assert.ok(snapshot.exclusions.excludedFiles >= 2);
    assert.equal(snapshot.exclusions.byReason["凭据配置文件"], 1);
    assert.ok(snapshot.directories.some((directory) => directory.path === "."));
    assert.ok(!snapshot.files.some((file) => file.path.includes(".env")));
    assert.ok(!snapshot.files.some((file) => file.path.includes("private-key")));
    const discovered = new Map(snapshot.files.map((file) => [file.path, file]));
    assert.equal(discovered.get("README.md")?.fileRole, "resource");
    assert.equal(discovered.get("package.json")?.fileRole, "configuration");
    assert.equal(discovered.get("src/main.ts")?.fileRole, "source");

    const context = await collectContextFiles(root, snapshot);
    assert.ok(context.some((file) => file.path === "README.md"));
    assert.ok(context.some((file) => file.path === "package.json"));
    assert.ok(!context.some((file) => file.path.includes("private")));
    assert.ok(!context.some((file) => file.content.includes("not-for-ai")));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("scanner respects its file limit and reports truncation", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-to-new-limit-"));
  try {
    await writeFile(join(root, "a.ts"), "export const a = 1;\n");
    await writeFile(join(root, "b.ts"), "export const b = 2;\n");
    await writeFile(join(root, "c.ts"), "export const c = 3;\n");
    const snapshot = await scanRepository(root, 2);
    assert.equal(snapshot.totalFiles, 2);
    assert.equal(snapshot.truncated, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("扫描快照记录排除项、大文件并检测仓库变化", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-to-new-coverage-"));
  try {
    await writeFile(join(root, "app.ts"), "export const app = 1;\n");
    await writeFile(join(root, "large.ts"), Buffer.alloc(5 * 1024 * 1024 + 1));
    await writeFile(join(root, "image.png"), Buffer.from([1, 2, 3]));
    const snapshot = await scanRepository(root);
    assert.equal(snapshot.truncated, false);
    assert.equal(snapshot.exclusions.oversizedFiles, 1);
    assert.ok(snapshot.exclusions.byReason["非文本或不在清单内的文件类型"] >= 1);
    await assertDiscoveryFresh(root, snapshot);

    await writeFile(join(root, "app.ts"), "export const app = 'changed';\n");
    await assert.rejects(assertDiscoveryFresh(root, snapshot), /旧分析和审批不能继续使用/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("敏感字段遮蔽支持 camelCase、snake_case 和连接字符串", () => {
  const source = [
    '{"accessToken":"token-a"}',
    '{"refresh_token":"token-b"}',
    '{"clientSecret":"secret-c"}',
    '{"ConnectionString":"server=db;password=pwd"}',
  ].join(" ");
  const redacted = redactSensitiveValues(source);
  assert.doesNotMatch(redacted, /token-a|token-b|secret-c|password=pwd/);
  assert.ok((redacted.match(/已遮蔽/g) ?? []).length >= 4);
});

test("scanner inventories common C++ source, header, template, module and uppercase suffixes", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-to-new-cpp-extensions-"));
  try {
    const names = [
      "main.cxx", "record.hh", "record.hxx", "algorithm.ipp", "algorithm.tpp",
      "detail.inl", "module.cppm", "module.ixx", "legacy.C", "legacy.H",
    ];
    for (const name of names) await writeFile(join(root, name), "struct Example {};\n");
    const snapshot = await scanRepository(root);
    assert.equal(snapshot.totalFiles, names.length);
    const byPath = new Map(snapshot.files.map((file) => [file.path, file]));
    for (const name of names) assert.ok(byPath.has(name), name + " must be present in discovery inventory");
    assert.equal(byPath.get("legacy.C")?.extension, ".cpp");
    assert.equal(byPath.get("legacy.C")?.language, "C++");
    assert.equal(byPath.get("legacy.H")?.extension, ".hpp");
    assert.equal(byPath.get("legacy.H")?.language, "C++");
    for (const name of ["main.cxx", "record.hh", "record.hxx", "algorithm.ipp",
      "algorithm.tpp", "detail.inl", "module.cppm", "module.ixx"]) {
      assert.match(byPath.get(name)?.language ?? "", /^C\+\+/);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("collectContextFiles does not follow a symlink path injected into a stale snapshot", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-context-symlink-"));
  const outside = await mkdtemp(join(tmpdir(), "legacy-context-outside-"));
  try {
    await writeFile(join(root, "main.cbl"), "       PROGRAM-ID. MAIN.\n");
    await writeFile(join(outside, "secret.cbl"), "       PROGRAM-ID. SECRET.\n");
    await symlink(join(outside, "secret.cbl"), join(root, "linked.cbl"));
    const snapshot = await scanRepository(root);
    const forgedSnapshot = {
      ...snapshot,
      totalFiles: snapshot.totalFiles + 1,
      files: [...snapshot.files, {
        path: "linked.cbl", extension: ".cbl", language: "COBOL",
        sizeBytes: 32, modifiedAtMs: Date.now(),
      }],
    };
    const contexts = await collectContextFiles(root, forgedSnapshot);
    assert.equal(contexts.some((item) => item.path === "linked.cbl"), false);
    assert.equal(contexts.some((item) => item.content.includes("SECRET")), false);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});


test("scanner writes test, fixture, generated and legacy asset roles without automatically excluding them", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-census-roles-"));
  try {
    await mkdir(join(root, "src"), { recursive: true });
    await mkdir(join(root, "test", "fixtures"), { recursive: true });
    await mkdir(join(root, "generated"), { recursive: true });
    await mkdir(join(root, "copybooks"), { recursive: true });
    await writeFile(join(root, "src", "app.ts"), "export const app = 1;\n");
    await writeFile(join(root, "test", "app.test.ts"), "import { app } from '../src/app';\n");
    await writeFile(join(root, "test", "fixtures", "input.json"), "{}\n");
    await writeFile(join(root, "generated", "client.ts"), "export const client = 1;\n");
    await writeFile(join(root, "copybooks", "ACCOUNT.cpy"), "       01 ACCOUNT-REC.\n");

    const snapshot = await scanRepository(root);
    const files = new Map(snapshot.files.map((file) => [file.path, file]));
    assert.equal(files.get("src/app.ts")?.fileRole, "source");
    assert.equal(files.get("test/app.test.ts")?.fileRole, "test");
    assert.equal(files.get("test/fixtures/input.json")?.fileRole, "fixture");
    assert.equal(files.get("generated/client.ts")?.fileRole, "generated");
    assert.equal(files.get("copybooks/ACCOUNT.cpy")?.fileRole, "legacy-artifact");
    assert.equal(files.get("test/app.test.ts")?.recommendedExclude, false);
    assert.equal(files.get("test/fixtures/input.json")?.recommendedExclude, true);
    assert.equal(files.get("generated/client.ts")?.recommendedExclude, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
