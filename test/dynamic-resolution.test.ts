import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { analyzeDynamicRelations } from "../src/discovery/dynamic-resolution.js";
import type { AstFileResult } from "../src/discovery/ast.js";

const fixtures = join(import.meta.dirname, "fixtures", "p0-p1");

function parsedFile(path: string, symbols: AstFileResult["symbols"]): AstFileResult {
  return {
    path, parser: "tree-sitter", language: path.endsWith(".cpp") ? "cpp" : "typescript",
    status: "parsed", symbols, imports: [], calls: [], diagnostics: [],
  };
}

test("函数指针唯一赋值只产生 inferred 候选", async () => {
  const source = await readFile(join(fixtures, "dynamic-resolution.cpp"), "utf8");
  const ast = parsedFile("dynamic-resolution.cpp", [
    { name: "persist", kind: "function", qualifiedName: "persist", startLine: 1, endLine: 1 },
    { name: "dispatch", kind: "function", qualifiedName: "dispatch", startLine: 2, endLine: 5 },
  ]);
  const result = analyzeDynamicRelations("dynamic-resolution.cpp", source, ast);
  assert.equal(result.relations.length, 1);
  assert.equal(result.relations[0]?.caller?.name, "dispatch");
  assert.equal(result.relations[0]?.target.name, "persist");
  assert.equal(result.relations[0]?.relation, "calls");
  assert.equal(result.relations[0]?.confidence, "medium");
  assert.equal(result.relations[0]?.resolution, "inferred");
  assert.equal(result.relations[0]?.resolverId, "function-pointer-static");
  assert.equal(result.relations[0]?.resolverVersion, "1.0.0");
  assert.equal(result.unresolved.length, 0);
});

test("回调注册作为低置信度 invokes 候选，不当作运行时观察", async () => {
  const source = await readFile(join(fixtures, "callbacks.ts"), "utf8");
  const ast = parsedFile("callbacks.ts", [
    { name: "onSaved", kind: "function", qualifiedName: "onSaved", startLine: 1, endLine: 1 },
    { name: "bind", kind: "function", qualifiedName: "bind", startLine: 2, endLine: 4 },
  ]);
  const result = analyzeDynamicRelations("callbacks.ts", source, ast);
  assert.equal(result.relations.length, 1);
  assert.equal(result.relations[0]?.target.name, "onSaved");
  assert.equal(result.relations[0]?.relation, "invokes");
  assert.equal(result.relations[0]?.confidence, "low");
  assert.equal(result.relations[0]?.resolution, "inferred");
  assert.equal(result.relations[0]?.resolverId, "dom-event-target-static");
  assert.equal(result.relations[0]?.resolverVersion, "1.0.0");
  assert.match(result.relations[0]?.detail ?? "", /不证明事件触发/);
});

test("函数指针有多个赋值目标时保留 ambiguous，不生成单一调用边", () => {
  const source = [
    "void persist(int value) {}",
    "void archive(int value) {}",
    "void dispatch() {",
    "  void (*handler)(int) = &persist;",
    "  handler = &archive;",
    "  handler(1);",
    "}",
  ].join("\n");
  const ast = parsedFile("ambiguous.cpp", [
    { name: "persist", kind: "function", qualifiedName: "persist", startLine: 1, endLine: 1 },
    { name: "archive", kind: "function", qualifiedName: "archive", startLine: 2, endLine: 2 },
    { name: "dispatch", kind: "function", qualifiedName: "dispatch", startLine: 3, endLine: 7 },
  ]);
  const result = analyzeDynamicRelations("ambiguous.cpp", source, ast);
  assert.equal(result.relations.length, 0);
  assert.equal(result.unresolved.length, 1);
  assert.equal(result.unresolved[0]?.category, "ambiguous-dynamic-target");
  assert.equal(result.unresolved[0]?.resolution, "ambiguous");
  assert.equal(result.unresolved[0]?.resolverId, "function-pointer-static");
  assert.equal(result.unresolved[0]?.strategy, "function-pointer");
  assert.deepEqual(result.unresolved[0]?.candidateTargets, ["archive", "persist"]);
});


test("DynamicResolver 可由调用方注入，统一入口会附加来源与版本", () => {
  const ast = parsedFile("custom.ts", []);
  const result = analyzeDynamicRelations("custom.ts", "", ast, [{
    id: "project-specific-resolver",
    version: "2.3.0",
    strategy: "callback-registration",
    resolve: ({ path }) => ({
      relations: [],
      unresolved: [{
        path, line: 7, resolution: "unresolved", confidence: "low",
        category: "unresolved-dynamic-target",
        detail: "custom resolver could not bind target",
      }],
    }),
  }]);

  assert.equal(result.relations.length, 0);
  assert.equal(result.unresolved.length, 1);
  assert.equal(result.unresolved[0]?.confidence, "low");
  assert.equal(result.unresolved[0]?.resolverId, "project-specific-resolver");
  assert.equal(result.unresolved[0]?.resolverVersion, "2.3.0");
  assert.equal(result.unresolved[0]?.strategy, "callback-registration");
});


test("不同函数中的同名局部函数指针按 AST 作用域分别解析", () => {
  const source = [
    "void persistOrder(int value) {}",
    "void persistAudit(int value) {}",
    "void dispatchOrder() {",
    "  void (*handler)(int) = &persistOrder;",
    "  handler(1);",
    "}",
    "void dispatchAudit() {",
    "  void (*handler)(int) = &persistAudit;",
    "  handler(2);",
    "}",
  ].join("\n");
  const ast = parsedFile("scoped-pointers.cpp", [
    { name: "persistOrder", kind: "function", qualifiedName: "persistOrder", startLine: 1, endLine: 1 },
    { name: "persistAudit", kind: "function", qualifiedName: "persistAudit", startLine: 2, endLine: 2 },
    { name: "dispatchOrder", kind: "function", qualifiedName: "dispatchOrder", startLine: 3, endLine: 6 },
    { name: "dispatchAudit", kind: "function", qualifiedName: "dispatchAudit", startLine: 7, endLine: 10 },
  ]);
  const result = analyzeDynamicRelations("scoped-pointers.cpp", source, ast);
  assert.equal(result.relations.length, 2);
  assert.equal(result.unresolved.length, 0);
  const byCaller = new Map(result.relations.map((item) => [item.caller?.name, item.target.name]));
  assert.equal(byCaller.get("dispatchOrder"), "persistOrder");
  assert.equal(byCaller.get("dispatchAudit"), "persistAudit");
  assert.ok(result.relations.every((item) =>
    item.resolution === "inferred" && item.confidence === "medium" &&
    item.resolverId === "function-pointer-static"));
});


test("DOM、Node EventEmitter、RxJS 和 Promise 回调使用独立 API 家族 Resolver", () => {
  const source = [
    "function onReady() {}",
    "function onClose() {}",
    "function onNext() {}",
    "function onFulfilled() {}",
    "function onRejected() {}",
    "function bind(emitter, stream, promise) {",
    '  emitter.once("ready", onReady);',
    '  emitter.on("close", onClose);',
    "  stream.subscribe(onNext);",
    "  promise.then(onFulfilled).catch(onRejected);",
    "}",
  ].join("\n");
  const ast = parsedFile("callback-families.ts", [
    { name: "onReady", kind: "function", qualifiedName: "onReady", startLine: 1, endLine: 1 },
    { name: "onClose", kind: "function", qualifiedName: "onClose", startLine: 2, endLine: 2 },
    { name: "onNext", kind: "function", qualifiedName: "onNext", startLine: 3, endLine: 3 },
    { name: "onFulfilled", kind: "function", qualifiedName: "onFulfilled", startLine: 4, endLine: 4 },
    { name: "onRejected", kind: "function", qualifiedName: "onRejected", startLine: 5, endLine: 5 },
    { name: "bind", kind: "function", qualifiedName: "bind", startLine: 6, endLine: 11 },
  ]);
  const result = analyzeDynamicRelations("callback-families.ts", source, ast);
  const byTarget = new Map(result.relations.map((item) => [item.target.name, item]));
  assert.equal(result.relations.length, 5);
  assert.equal(result.unresolved.length, 0);
  for (const [target, resolverId] of [
    ["onReady", "node-event-emitter-static"],
    ["onClose", "node-event-emitter-static"],
    ["onNext", "rxjs-subscription-static"],
    ["onFulfilled", "promise-chain-static"],
    ["onRejected", "promise-chain-static"],
  ] as const) {
    const relation = byTarget.get(target);
    assert.ok(relation);
    assert.equal(relation.resolverId, resolverId);
    assert.equal(relation.resolverVersion, "1.0.0");
    assert.equal(relation.strategy, "callback-registration");
    assert.equal(relation.resolution, "inferred");
    assert.equal(relation.confidence, "low");
  }
});
