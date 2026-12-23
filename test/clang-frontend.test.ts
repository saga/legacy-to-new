import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { analyzeCppWithClang } from "../src/parsers/cpp/clang-frontend.js";
import {
  buildClangAstArguments,
  loadCompilationDatabase,
  selectCompilationCommand,
} from "../src/parsers/cpp/compile-database.js";

test("Clang 前端使用 compile_commands.json 参数生成可审计的语义快照", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-clang-front-end-"));
  try {
    await writeFile(join(root, "sample.cpp"), "struct Sample {};\n");
    await writeFile(join(root, "compile_commands.json"), JSON.stringify([{
      directory: root,
      file: "sample.cpp",
      arguments: ["g++", "-std=c++20", "-DDEMO=1", "-Iinclude", "-c", "sample.cpp", "-o", "sample.o"],
    }]));
    let invocation: { executable: string; args: string[]; cwd: string } | undefined;
    const ast = {
      kind: "TranslationUnitDecl",
      inner: [{
        kind: "CXXRecordDecl", name: "Sample", tagUsed: "struct", completeDefinition: true,
        loc: { line: 1 },
        bases: [{ access: "public", isVirtual: false, type: { qualType: "Base" } }],
        inner: [
          { kind: "FieldDecl", name: "raw", type: { qualType: "int *" }, access: "public" },
          { kind: "CXXConstructorDecl", name: "Sample", type: { qualType: "void ()" } },
          { kind: "CXXDestructorDecl", name: "~Sample", type: { qualType: "void ()" } },
          { kind: "CXXMethodDecl", name: "run", virtual: true, pure: true, type: { qualType: "void ()" } },
          { kind: "CXXForRangeStmt", inner: [] },
          { kind: "LambdaExpr", inner: [] },
        ],
      }],
    };
    const report = await analyzeCppWithClang(root, ["sample.cpp"], {
      runCommand: async (executable, args, cwd) => {
        invocation = { executable, args, cwd };
        return { exitCode: 0, stdout: JSON.stringify(ast), stderr: "" };
      },
    });
    assert.equal(report.status, "passed");
    assert.equal(report.files.length, 1);
    assert.equal(report.files[0]!.declarations[0]!.name, "Sample");
    assert.equal(report.files[0]!.features.constructors, 1);
    assert.equal(report.files[0]!.features.destructors, 1);
    assert.equal(report.files[0]!.features.virtualMethods, 1);
    assert.equal(report.files[0]!.features.pointerTypes, 1);
    assert.equal(report.files[0]!.features.rangeBasedFor, 1);
    assert.ok(report.files[0]!.unsupportedFeatures.includes("构造器语义（1）"));
    assert.equal(invocation?.executable, "clang++");
    assert.equal(invocation?.cwd, root);
    assert.ok(invocation?.args.includes("-std=c++20"));
    assert.ok(invocation?.args.includes("-DDEMO=1"));
    assert.ok(!invocation?.args.includes("-c"));
    assert.ok(!invocation?.args.includes("sample.o"));
    assert.equal(invocation?.args.at(-1), join(root, "sample.cpp"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Clang 命令拒绝插件和响应文件，不执行编译数据库中的 Shell", () => {
  const base = { index: 0, directory: "/repo", file: "/repo/a.cpp", compilerHint: "g++" };
  assert.throws(() => buildClangAstArguments({
    ...base, arguments: ["g++", "-fplugin=malicious.so", "/repo/a.cpp"],
  }), /插件加载参数/);
  assert.throws(() => buildClangAstArguments({
    ...base, arguments: ["g++", "@hidden.rsp", "/repo/a.cpp"],
  }), /响应文件/);
  assert.throws(() => buildClangAstArguments({
    ...base, arguments: ["g++", "-Xclang", "-load", "-Xclang", "plugin.so", "/repo/a.cpp"],
  }), /-Xclang 加载插件/);
  assert.throws(() => buildClangAstArguments({
    ...base, arguments: ["g++", "-Xclang", "-fplugin=malicious.so", "/repo/a.cpp"],
  }), /-Xclang 加载插件/);
  assert.throws(() => buildClangAstArguments({
    ...base, arguments: ["g++", "-fpass-plugin=malicious.so", "/repo/a.cpp"],
  }), /插件加载参数/);
  assert.throws(() => buildClangAstArguments({
    ...base, arguments: ["g++", "-Xclang", "-fpass-plugin=malicious.so", "/repo/a.cpp"],
  }), /-Xclang 加载插件/);
  assert.throws(() => buildClangAstArguments({
    ...base, arguments: ["g++", "-mllvm", "-load=malicious.so", "/repo/a.cpp"],
  }), /-mllvm 加载 LLVM 插件/);
});


test("Clang AST 识别 virtual 方法调用点并保留接收者静态类型", async () => {
  const root = await mkdtemp(join(tmpdir(), "legacy-clang-virtual-call-"));
  try {
    await writeFile(join(root, "sample.cpp"), "void invoke(Base *value) { value->run(); }\n");
    await writeFile(join(root, "compile_commands.json"), JSON.stringify([{
      directory: root, file: "sample.cpp", arguments: ["clang++", "-std=c++20", "-c", "sample.cpp"],
    }]));
    const ast = {
      kind: "TranslationUnitDecl",
      inner: [
        {
          kind: "CXXRecordDecl", name: "Base", tagUsed: "class", completeDefinition: true,
          inner: [{ kind: "CXXMethodDecl", id: "0x100", name: "run", virtual: true, pure: true,
            type: { qualType: "void ()" } }],
        },
        {
          kind: "FunctionDecl", name: "invoke",
          inner: [{
            kind: "CXXMemberCallExpr", loc: { line: 1 },
            inner: [{
              kind: "MemberExpr", name: "run", referencedMemberDecl: "0x100",
              inner: [{ kind: "ImplicitCastExpr", type: { qualType: "Base *" }, inner: [] }],
            }],
          }],
        },
      ],
    };
    const report = await analyzeCppWithClang(root, ["sample.cpp"], {
      runCommand: async () => ({ exitCode: 0, stdout: JSON.stringify(ast), stderr: "" }),
    });
    assert.deepEqual(report.files[0]?.virtualCalls, [{
      method: "run", receiverType: "Base *", signature: "void ()", caller: "invoke", line: 1,
    }]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
