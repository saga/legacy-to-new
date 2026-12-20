import assert from "node:assert/strict";
import test from "node:test";
import { generateCppDataModel, generateCppProject } from "../src/transformation/cpp.js";

const source = [
  "#include <string>",
  "#include <vector>",
  "struct Customer {",
  "  std::string name;",
  "  int age;",
  "  std::vector<int> scores;",
  "private:",
  "  bool active;",
  "public:",
  "  int getAge() const { return age; }",
  "  int addAge(int value) { return age + value; }",
  "};",
  "",
].join("\n");

test("C++ AST 可提取字段、方法和统一表达式 IR 并生成 Java", async () => {
  const result = await generateCppDataModel(source, "src/customer.hpp", "java", {
    packageName: "com.example.model",
  });
  const declaration = result.ir.declarations[0]!;
  assert.equal(result.ir.sourceLanguage, "cpp");
  assert.equal(declaration.kind, "struct");
  assert.equal(declaration.fields.length, 4);
  assert.equal(declaration.methods.length, 2);
  assert.equal(declaration.methods[0]?.controlFlow[0], "return");
  assert.equal(declaration.methods[1]?.bodySupported, true);
  assert.equal(result.changes.files[0]?.path, "output/java/com/example/model/Customer.java");
  assert.match(result.changes.files[0]!.content, /package com\.example\.model;/);
  assert.match(result.changes.files[0]!.content, /public String name;/);
  assert.match(result.changes.files[0]!.content, /public int getAge\(\)/);
  assert.match(result.changes.files[0]!.content, /return this\.age;/);
  assert.match(result.ir.declarations[0]!.fields[0]!.typeRef!.kind, /builtin/);
  assert.equal(result.validation.status, "partial");
});

test("多个 C++ 文件合并到项目 IR 并保留 include 依赖", async () => {
  const result = await generateCppProject([
    { path: "include/money.hpp", source: "struct Money { long cents; };" },
    { path: "include/invoice.hpp", source: '#include "money.hpp"\nstruct Invoice { Money total; };' },
  ], "java", { packageName: "example.model" });
  assert.equal(result.ir.sourceFiles.length, 2);
  assert.equal(result.ir.declarations.length, 2);
  assert.equal(result.ir.dependencies[0]?.kind, "local");
  assert.equal(result.ir.typeRelationships[0]?.kind, "field");
  assert.deepEqual(result.changes.files.map((file) => file.path).sort(), [
    "output/java/example/model/Invoice.java",
    "output/java/example/model/Money.java",
  ]);
  assert.match(result.changes.files.find((file) => file.path.endsWith("Invoice.java"))!.content, /Money total/);
});

test("指针和复杂控制流仍 fail closed，public 单继承进入 IR 与目标代码", async () => {
  await assert.rejects(generateCppDataModel("struct Node { Node* next; };", "n.hpp", "java"), /复杂声明符/);
  const result = await generateCppProject([
    { path: "base.hpp", source: "struct Base { int id; };" },
    { path: "derived.hpp", source: '#include "base.hpp"\nstruct Derived : public Base { int code; };' },
  ], "java");
  const derived = result.ir.declarations.find((item) => item.name === "Derived")!;
  assert.deepEqual(derived.baseTypes, ["Base"]);
  assert.ok(result.ir.typeRelationships.some((item) => item.kind === "extends" && item.targetType === "Base"));
  assert.match(result.changes.files.find((file) => file.path.endsWith("Derived.java"))!.content, /class Derived extends Base/);
  await assert.rejects(
    generateCppDataModel("struct Item : Base { int id; };", "i.hpp", "java"),
    /类型尚无内置映射或项目内声明/,
  );
});

test("if/else、计数 for、while、赋值与嵌套 return 进入统一递归语句 IR", async () => {
  const cppSource = [
    "struct Calculator {",
    "  int compute(int limit) {",
    "    int result = 0;",
    "    for (int i = 0; i < limit; i++) {",
    "      if (i % 2 == 0) { result += i; } else { result = result + 1; }",
    "    }",
    "    while (result < 10) { result = result + 1; }",
    "    return result;",
    "  }",
    "};",
  ].join("\n");
  const java = await generateCppDataModel(cppSource, "calculator.hpp", "java");
  const javaCode = java.changes.files[0]!.content;
  assert.ok(javaCode.includes("for (int i = 0;"));
  assert.ok(javaCode.includes("if (((i % 2) == 0))"));
  assert.ok(javaCode.includes("else {"));
  assert.ok(javaCode.includes("while ((result < 10))"));
  assert.ok(javaCode.includes("result += i"));
  const method = java.ir.declarations[0]!.methods[0]!;
  assert.ok(method.controlFlow.includes("for"));
  assert.ok(method.controlFlow.includes("if"));
  assert.ok(method.controlFlow.includes("while"));
  assert.equal(method.body[0]?.kind, "variable");

  const python = await generateCppDataModel(cppSource, "calculator.hpp", "python");
  const pythonCode = python.changes.files[0]!.content;
  assert.ok(pythonCode.includes("for i in range(0, limit, 1):"));
  assert.ok(pythonCode.includes("if ((i % 2) == 0):"));
  assert.ok(pythonCode.includes("else:"));
  assert.ok(pythonCode.includes("while (result < 10):"));
  assert.ok(pythonCode.includes("result += i"));
});

test("构造器和析构器继续拒绝生成，避免虚构对象生命周期", async () => {
  await assert.rejects(
    generateCppDataModel("struct Account { Account(int id) {} };", "a.hpp", "java"),
    /构造器和析构器/,
  );
});

test("逗号分隔的多个字段声明会阻断，避免 AST 只转换第一个字段", async () => {
  await assert.rejects(generateCppDataModel("struct A { int first, second; };", "a.hpp", "java"), /多个声明符/);
});
