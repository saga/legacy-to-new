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

test("C++ Tree-sitter AST 可提取数据成员、方法和表达式 IR 并生成 Java", async () => {
  const result = await generateCppDataModel(source, "src/customer.hpp", "java", {
    packageName: "com.example.model",
  });
  const declaration = result.ir.declarations[0]!;
  assert.equal(result.ir.sourceLanguage, "cpp");
  assert.equal(declaration.kind, "struct");
  assert.equal(declaration.fields.length, 4);
  assert.equal(declaration.methods.length, 2);
  assert.equal(declaration.methods[0]?.controlFlow[0], "return_statement");
  assert.equal(declaration.methods[1]?.bodySupported, true);
  assert.equal(result.changes.files[0]?.path, "output/java/com/example/model/Customer.java");
  assert.match(result.changes.files[0]!.content, /package com\.example\.model;/);
  assert.match(result.changes.files[0]!.content, /public String name;/);
  assert.match(result.changes.files[0]!.content, /public int getAge\(\)/);
  assert.match(result.changes.files[0]!.content, /return \(this\.age \+ value\);/);
  assert.equal(result.validation.status, "partial");
});

test("同一个 AST IR 可通过目标适配器生成 Python", async () => {
  const result = await generateCppDataModel(source, "src/customer.hpp", "python", {
    moduleName: "customer_model",
  });
  assert.equal(result.changes.targetLanguage, "python");
  assert.equal(result.changes.files[0]?.path, "output/python/customer_model/Customer.py");
  assert.match(result.changes.files[0]!.content, /class Customer:/);
  assert.match(result.changes.files[0]!.content, /name: str/);
  assert.match(result.changes.files[0]!.content, /scores: list\[int\]/);
  assert.match(result.changes.files[0]!.content, /def getAge\(self\)/);
  assert.match(result.changes.files[0]!.content, /return \(self\.age \+ value\)/);
});

test("多个 C++ 文件可合并进入一个项目 IR", async () => {
  const result = await generateCppProject([
    { path: "include/money.hpp", source: "struct Money { long cents; };" },
    { path: "include/invoice.hpp", source: '#include "money.hpp"\nstruct Invoice { Money total; };' },
  ], "java", { packageName: "example.model" });
  assert.equal(result.ir.sourceFiles.length, 2);
  assert.equal(result.ir.declarations.length, 2);
  assert.equal(result.ir.dependencies[0]?.kind, "local");
  assert.deepEqual(result.changes.files.map((file) => file.path).sort(), [
    "output/java/example/model/Invoice.java",
    "output/java/example/model/Money.java",
  ]);
  assert.match(result.changes.files.find((file) => file.path.endsWith("Invoice.java"))!.content, /Money total/);
});

test("未显式传入本地 include 时拒绝不完整项目转换", async () => {
  await assert.rejects(
    generateCppProject([
      { path: "src/invoice.hpp", source: '#include "money.hpp"\nstruct Invoice { int id; };' },
    ], "java"),
    /请同时传入这些依赖文件/,
  );
});

test("项目自定义全限定类型会生成目标语言导入", async () => {
  const java = await generateCppDataModel("struct Invoice { Money total; };", "invoice.hpp", "java", {
    typeMappings: { Money: "java.math.BigDecimal" },
  });
  assert.match(java.changes.files[0]!.content, /import java\.math\.BigDecimal;/);
  assert.match(java.changes.files[0]!.content, /BigDecimal total/);

  const python = await generateCppDataModel("struct Invoice { Money total; };", "invoice.hpp", "python", {
    typeMappings: { Money: "decimal.Decimal" },
  });
  assert.match(python.changes.files[0]!.content, /import decimal/);
  assert.match(python.changes.files[0]!.content, /total: decimal\.Decimal/);
});

test("不支持的指针、继承和复杂控制流不会被静默丢弃", async () => {
  await assert.rejects(generateCppDataModel("struct Node { Node* next; };", "n.hpp", "java"), /复杂声明符/);
  await assert.rejects(generateCppDataModel("struct Item : Base { int id; };", "i.hpp", "java"), /继承关系/);
  await assert.rejects(
    generateCppDataModel("struct Account { int balance; int get() { if (balance > 0) return balance; return 0; } };", "a.hpp", "python"),
    /未支持的控制流/,
  );
});

test("C++ 构造器暂不生成，避免错误映射对象生命周期", async () => {
  await assert.rejects(
    generateCppDataModel("struct Account { Account(int id) {} };", "a.hpp", "java"),
    /构造器和析构器/,
  );
});


test("类外函数、命名空间和预处理宏不会被静默丢弃", async () => {
  await assert.rejects(
    generateCppDataModel("int calculate(int value) { return value; } struct A { int id; };", "a.cpp", "java"),
    /顶层语义/,
  );
  await assert.rejects(
    generateCppDataModel("namespace domain { struct A { int id; }; }", "a.hpp", "java"),
    /顶层语义/,
  );
  await assert.rejects(
    generateCppDataModel("#define LIMIT 10\nstruct A { int id; };", "a.hpp", "java"),
    /顶层语义/,
  );
});

test("逗号分隔的多个字段声明会阻断，避免 AST 只转换第一个字段", async () => {
  await assert.rejects(
    generateCppDataModel("struct A { int first, second; };", "a.hpp", "java"),
    /多个声明符/,
  );
});

test("方法调用和参数遮蔽会正确生成实例引用", async () => {
  const result = await generateCppDataModel([
    "struct Counter {",
    "  int value;",
    "  int getValue() const { return value; }",
    "  int getTwice() const { return getValue() + getValue(); }",
    "  int echo(int value) const { return value; }",
    "};",
  ].join("\n"), "counter.hpp", "python");
  const output = result.changes.files[0]!.content;
  assert.ok(output.includes("return (self.getValue() + self.getValue())"));
  assert.ok(output.includes("def echo(self, value: int)"));
  assert.ok(output.includes("        return value"));
});
