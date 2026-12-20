import assert from "node:assert/strict";
import test from "node:test";
import { findUnansweredPreflightFields } from "../../src/workspace/preflight.js";

test("预检模板中所有未回答字段都会阻止审批", () => {
  const template = [
    "- **源仓库 / 路径：** UNANSWERED",
    "- **固定版本:** UNANSWERED",
    "- **是否允许修改源码：** 否 — 只读",
    "- **审阅结论：** 不适用 — 原因已记录",
  ].join("\n");

  assert.deepEqual(findUnansweredPreflightFields(template), [
    "- **源仓库 / 路径：** UNANSWERED",
    "- **固定版本:** UNANSWERED",
  ]);
});
