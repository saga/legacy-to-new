import assert from "node:assert/strict";
import test from "node:test";
import { parseSourceRevision } from "../../src/modernization/source-revision.js";

test("源码修订版本解析会去除 Markdown 加粗和反引号", () => {
  const revision = "d61b8b9954413cf313bb565aee8c63848496c4e9";
  assert.equal(parseSourceRevision("- **固定源码版本（commit / tag）：** `" + revision + "`"), revision);
  assert.equal(parseSourceRevision("- 固定源码版本（commit / tag）： " + revision), revision);
  assert.equal(parseSourceRevision("- **固定源码版本（commit / tag）：** UNANSWERED"), "unknown");
  assert.equal(parseSourceRevision("- **固定源码版本（commit / tag）：** `release_2026_12`"), "release_2026_12");
});
