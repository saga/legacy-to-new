import assert from "node:assert/strict";
import test from "node:test";
import { generateCppDataModel } from "../src/transformation/cpp.js";

const source = [
  "#include <string>",
  "#include <vector>",
  "struct Customer {",
  "  std::string name;",
  "  int age;",
  "  std::vector<int> scores;",
  "private:",
  "  bool active;",
  "};",
  "",
].join("\n");

test("C++ struct 可转换为 Java 数据类并保留访问级别", () => {
  const result = generateCppDataModel(source, "src/customer.hpp", "java", {
    packageName: "com.example.model",
  });
  assert.equal(result.ir.sourceLanguage, "cpp");
  assert.equal(result.ir.declarations[0]?.kind, "struct");
  assert.equal(result.ir.declarations[0]?.fields.length, 4);
  assert.equal(result.changes.files[0]?.path, "output/java/com/example/model/Customer.java");
  assert.match(result.changes.files[0]!.content, /package com\.example\.model;/);
  assert.match(result.changes.files[0]!.content, /import java\.util\.List;/);
  assert.match(result.changes.files[0]!.content, /public String name;/);
  assert.match(result.changes.files[0]!.content, /public List<Integer> scores;/);
  assert.match(result.changes.files[0]!.content, /private boolean active;/);
  assert.equal(result.validation.status, "partial");
});

test("同一个 C++ 模型可配置输出为 Python", () => {
  const result = generateCppDataModel(source, "src/customer.hpp", "python", {
    moduleName: "customer_model",
  });
  assert.equal(result.changes.targetLanguage, "python");
  assert.equal(result.changes.files[0]?.path, "output/python/customer_model.py");
  assert.match(result.changes.files[0]!.content, /class Customer:/);
  assert.match(result.changes.files[0]!.content, /name: str/);
  assert.match(result.changes.files[0]!.content, /scores: list\[int\]/);
  assert.match(result.changes.files[0]!.content, /self\.active = active/);
});

test("可通过配置映射项目自定义 C++ 类型", () => {
  const custom = "struct Invoice { Money total; };";
  const result = generateCppDataModel(custom, "invoice.hpp", "java", {
    typeMappings: { Money: "java.math.BigDecimal" },
  });
  assert.match(result.changes.files[0]!.content, /import java\.math\.BigDecimal;/);
  assert.match(result.changes.files[0]!.content, /BigDecimal total/);
});

test("不支持的 C++ 语义明确拒绝，不生成残缺代码", () => {
  assert.throws(() => generateCppDataModel("class Account { public: void save(); };", "a.hpp", "java"), /普通数据成员/);
  assert.throws(() => generateCppDataModel("struct Node { Node* next; };", "n.hpp", "java"), /指针/);
  assert.throws(() => generateCppDataModel("struct Item : Base { int id; };", "i.hpp", "java"), /单文件、单个/);
  assert.throws(() => generateCppDataModel("struct Box { Unknown value; };", "b.hpp", "python"), /类型映射/);
});

test("不支持的预处理指令不会被静默忽略", () => {
  assert.throws(() => generateCppDataModel("#define SIZE 10\nstruct A { int value; };", "a.hpp", "java"), /预处理指令/);
});


test("自定义 Python 全限定类型会生成对应模块导入", () => {
  const result = generateCppDataModel("struct Invoice { Money total; };", "invoice.hpp", "python", {
    typeMappings: { Money: "decimal.Decimal" },
  });
  assert.match(result.changes.files[0]!.content, /import decimal/);
  assert.match(result.changes.files[0]!.content, /total: decimal\.Decimal/);
});

test("目标语言保留字不能作为生成类名", () => {
  assert.throws(() => generateCppDataModel("struct switch { int value; };", "a.hpp", "java"), /保留字/);
});
