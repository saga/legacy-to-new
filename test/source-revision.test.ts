import assert from "node:assert/strict";
import test from "node:test";
import { parseSourceRevision } from "../src/modernization/source-revision.js";

test("源码修订版本解析去除 Markdown 包装并保留 tag 内部字符", () => {
  const commit = "d61b8b9954413cf313bb565aee8c63848496c4e9";
  assert.equal(parseSourceRevision("- **固定源码版本（commit / tag）：** `" + commit + "`"), commit);
  assert.equal(parseSourceRevision("- 固定源码版本（commit / tag）： release_2026_12"), "release_2026_12");
  assert.equal(parseSourceRevision("- **固定源码版本（commit / tag）：** UNANSWERED"), "unknown");
});
