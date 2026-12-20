import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { assertDiscoveryFresh, collectContextFiles, redactSensitiveValues, scanRepository } from "../../src/discovery/scanner.js";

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
