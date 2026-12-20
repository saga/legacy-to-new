import assert from "node:assert/strict";
import test from "node:test";
import { generateCppDataModel, generateCppProject } from "../../src/transformation/cpp.js";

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

test("类外函数、命名空间和预处理宏不会被静默丢弃", async () => {
  await assert.rejects(generateCppDataModel("int calculate(int value) { return value; } struct A { int id; };", "a.cpp", "java"), /顶层语义/);
  await assert.rejects(generateCppDataModel("namespace domain { struct A { int id; }; }", "a.hpp", "java"), /顶层语义/);
  await assert.rejects(generateCppDataModel("#define LIMIT 10\nstruct A { int id; };", "a.hpp", "java"), /顶层语义/);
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
