import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { analyzeCppWithClang } from "../../src/parsers/cpp/clang-frontend.js";
import {
  buildClangAstArguments,
  loadCompilationDatabase,
  selectCompilationCommand,
} from "../../src/parsers/cpp/compile-database.js";

test("编译数据库拒绝模糊变体和 Shell 运算符", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-clang-database-"));
  try {
    await writeFile(join(root, "compile_commands.json"), JSON.stringify([
      { directory: root, file: "a.cpp", arguments: ["g++", "-DA=1", "a.cpp"] },
      { directory: root, file: "a.cpp", arguments: ["g++", "-DA=2", "a.cpp"] },
    ]));
    const database = await loadCompilationDatabase(root);
    assert.throws(() => selectCompilationCommand(database.commands, root, "a.cpp"), /存在 2 个编译变体/);
    assert.equal(selectCompilationCommand(database.commands, root, "a.cpp", 1).index, 1);
    await writeFile(join(root, "compile_commands.json"), JSON.stringify([
      { directory: root, file: "a.cpp", command: "g++ a.cpp; rm -rf ." },
    ]));
    await assert.rejects(loadCompilationDatabase(root), /Shell 运算符/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
