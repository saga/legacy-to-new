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

test("同一个共享 IR 可经 Python 目标适配器生成代码", async () => {
  const result = await generateCppDataModel(source, "src/customer.hpp", "python", {
    moduleName: "customer_model",
  });
  assert.equal(result.changes.targetLanguage, "python");
  assert.equal(result.changes.files[0]?.path, "output/python/customer_model/Customer.py");
  assert.match(result.changes.files[0]!.content, /class Customer:/);
  assert.match(result.changes.files[0]!.content, /name: str/);
  assert.match(result.changes.files[0]!.content, /scores: list\[int\]/);
  assert.match(result.changes.files[0]!.content, /def getAge\(self\)/);
  assert.match(result.changes.files[0]!.content, /return self\.age/);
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

test("try/catch、throw 和 rethrow 可被两个目标适配器显式生成", async () => {
  const cppSource = [
    "struct Worker {",
    "  void run(std::exception error) {",
    "    try { throw error; }",
    "    catch (std::exception caught) { throw; }",
    "  }",
    "};",
  ].join("\n");
  const java = await generateCppDataModel(cppSource, "worker.hpp", "java");
  assert.match(java.changes.files[0]!.content, /try \{/);
  assert.match(java.changes.files[0]!.content, /catch \(RuntimeException caught\)/);
  assert.match(java.changes.files[0]!.content, /throw caught;/);
  const python = await generateCppDataModel(cppSource, "worker.hpp", "python");
  assert.match(python.changes.files[0]!.content, /except Exception as caught:/);
  assert.match(python.changes.files[0]!.content, /raise$/m);
});

test("简单 class template 可进入类型 IR 并映射到 Java 与 Python 泛型", async () => {
  const cppSource = "template <typename T> struct Box { T value; };";
  const java = await generateCppDataModel(cppSource, "box.hpp", "java");
  assert.deepEqual(java.ir.declarations[0]!.typeParameters, ["T"]);
  assert.match(java.changes.files[0]!.content, /class Box<T>/);
  const python = await generateCppDataModel(cppSource, "box.hpp", "python", { moduleName: "models" });
  assert.match(python.changes.files[0]!.content, /T = TypeVar\("T"\)/);
  assert.match(python.changes.files[0]!.content, /class Box\(Generic\[T\]\):/);
  assert.match(python.changes.files[0]!.content, /value: T/);
});

test("构造器和析构器继续拒绝生成，避免虚构对象生命周期", async () => {
  await assert.rejects(
    generateCppDataModel("struct Account { Account(int id) {} };", "a.hpp", "java"),
    /构造器和析构器/,
  );
});

test("类外函数、命名空间和预处理宏不会被静默丢弃", async () => {
  await assert.rejects(generateCppDataModel("int calculate(int value) { return value; } struct A { int id; };", "a.cpp", "java"), /顶层语义/);
  await assert.rejects(generateCppDataModel("namespace domain { struct A { int id; }; }", "a.hpp", "java"), /顶层语义/);
  await assert.rejects(generateCppDataModel("#define LIMIT 10\nstruct A { int id; };", "a.hpp", "java"), /顶层语义/);
});

test("逗号分隔的多个字段声明会阻断，避免 AST 只转换第一个字段", async () => {
  await assert.rejects(generateCppDataModel("struct A { int first, second; };", "a.hpp", "java"), /多个声明符/);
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
