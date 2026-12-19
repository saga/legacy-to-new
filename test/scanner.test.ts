import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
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
    await writeFile(join(root, "app.ts"), "export const app = 1;\\n");
    await writeFile(join(root, "large.ts"), Buffer.alloc(5 * 1024 * 1024 + 1));
    await writeFile(join(root, "image.png"), Buffer.from([1, 2, 3]));
    const snapshot = await scanRepository(root);
    assert.equal(snapshot.truncated, false);
    assert.equal(snapshot.exclusions.oversizedFiles, 1);
    assert.ok(snapshot.exclusions.byReason["非文本或不在清单内的文件类型"] >= 1);
    await assertDiscoveryFresh(root, snapshot);

    await writeFile(join(root, "app.ts"), "export const app = 'changed';\\n");
    await assert.rejects(assertDiscoveryFresh(root, snapshot), /旧分析和审批不能继续使用/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("扫描主机源码类型并识别 z/OS 技术栈", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-mainframe-"));
  try {
    await mkdir(join(root, "app"), { recursive: true });
    await writeFile(join(root, "app", "legacy.cbl"), "       IDENTIFICATION DIVISION.\n       PROGRAM-ID. LEGACY.\n");
    await writeFile(join(root, "app", "map.bms"), "MAP DFHMSD\n");
    await writeFile(join(root, "app", "schema.ddl"), "CREATE TABLE T (ID INT);\n");
    await writeFile(join(root, "app", "job.jcl"), "//JOB1 JOB (ACCT)\n//STEP EXEC PGM=LEGACY\n");
    await writeFile(join(root, "app", "proc.prc"), "//PROC1 PROC\n//STEP EXEC PGM=LEGACY\n");
    await writeFile(join(root, "app", "sched.ca7"), "JOB1\n");
    await writeFile(join(root, "app", "sched.controlm"), "JOB1\n");
    await writeFile(join(root, "app", "data.dat"), Buffer.from([0, 1, 2, 3]));
    await writeFile(join(root, "app", "data.ps"), Buffer.from([0, 1, 2, 3]));

    const snapshot = await scanRepository(root);
    const paths = new Set(snapshot.files.map((file) => file.path));
    for (const expected of ["app/legacy.cbl", "app/map.bms", "app/schema.ddl", "app/job.jcl",
      "app/proc.prc", "app/sched.ca7", "app/sched.controlm"]) {
      assert.ok(paths.has(expected), "应识别主机文件：" + expected);
    }
    assert.ok(!paths.has("app/data.dat"));
    assert.ok(!paths.has("app/data.ps"));
    assert.deepEqual(snapshot.buildSystems, ["z/OS (COBOL / JCL)"]);
    assert.equal(snapshot.languageCounts["COBOL"], 1);
    assert.equal(snapshot.languageCounts["BMS Map"], 1);
    assert.equal(snapshot.languageCounts["SQL DDL"], 1);
    assert.equal(snapshot.languageCounts["JCL Procedure"], 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("上下文摘录优先主机源码并限制单模块占比", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-context-"));
  try {
    await writeFile(join(root, "README.md"), "# Legacy\n");
    for (const module of ["modA", "modB"]) {
      await mkdir(join(root, module), { recursive: true });
      await writeFile(join(root, module, "README.md"), "# " + module + "\n");
      for (let index = 1; index <= 6; index += 1) {
        await writeFile(join(root, module, "prog" + index + ".cbl"),
          "       IDENTIFICATION DIVISION.\n       PROGRAM-ID. P" + index + ".\n");
      }
    }
    const snapshot = await scanRepository(root);
    const context = await collectContextFiles(root, snapshot);
    const paths = context.map((file) => file.path);
    assert.ok(paths.includes("modA/README.md"));
    assert.ok(paths.includes("modB/README.md"));
    assert.ok(paths.some((path) => path.startsWith("modA/") && path.endsWith(".cbl")));
    assert.ok(paths.some((path) => path.startsWith("modB/") && path.endsWith(".cbl")));
    assert.ok(paths.filter((path) => path.startsWith("modA/")).length <= 4);
    assert.ok(paths.filter((path) => path.startsWith("modB/")).length <= 4);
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
