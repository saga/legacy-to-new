---
name: semantic-dependency-analysis
description: 在 AST 关系之上叠加编译器、LSP、运行时和静态候选证据。
metadata:
  kind: capability
---

# 语义依赖证据

## 目标

在内存中构建 SemanticGraph；每个关系保留来源类型、路径 / 行号、版本、细节、resolver、resolution 和置信度，不覆盖原始语法证据。构建完成后将语义节点、边、unresolved、platforms、COBOL findings 和 coverage/statistics 合并到 `code-evidence-graph.json` 的 `semantic` 区域，不单独持久化 `semantic-graph.json`。

## 输入

从 .legacy-modernization/semantic-evidence/ 读取：

- compiler.json：编译器定义、引用、调用、继承等。
- lsp.json：语言服务器解析的定义与引用。
- runtime.json：经过批准和脱敏的 OpenTelemetry 轨迹。
- repositories.json：跨仓库依赖登记。

统一使用 schemaVersion: 1 和 edges 数组。端点可使用 repositoryId / repositoryUrl、file、symbol、usr、kind、name 和 line。导入文件必须验证大小、关系类型和边数限制。

## 内置模式

仅提取 SQL 表、部分 C/C++ 文件 / 队列字面量、CMake FetchContent / find_package、vcpkg、Git 子模块，以及部分 COBOL / JCL 调用、数据和作业候选。

SQL 表引用只从 `.sql` / `.ddl` 文件和 COBOL `EXEC SQL` 块提取；不得对 COBOL 全文做 SQL 关键字扫描，避免把 `DISPLAY`、`MOVE` 文本或注释误判为表。`EXEC SQL` 块内多行语句按语句实际行号记录证据。

同一逻辑实体（program、copybook、job、table、file_resource、queue）按名称归一化标识，不把引用位置并入节点 ID；定义文件来源优先于引用位置。`.prc` 作为 JCL Procedure 解析 `PROC` / `EXEC` / `DD`。

COBOL 规则候选只保留较高信号类别：88 条件名、01/77 记录级数据项、条件分支，以及 `COMPUTE` / `ADD` / `SUBTRACT` / `MULTIPLY` / `DIVIDE` / `WRITE` / `REWRITE` / `DELETE` / `SORT` / `MERGE` 等算术与持久化写操作；纯 `MOVE` / `SET` 赋值不作为业务动作候选。

所有模式结果都属于静态候选。不能解析动态分派、宏、C++ 模板语义、动态资源名、存储过程、Copybook 替换、COBOL 数据流或调度日历。

## 主机系统特别约束

COBOL 的 IF、COMPUTE、88 条件名等仅是分析线索。完整分析需要 Copybook 展开、源码映射、主机编译器 / 解析器，以及 DB2、CICS、MQ、VSAM 和调度器元数据。

当前 Tree-sitter 语法包不包含 COBOL / JCL / BMS / DDL 等语言。`shard` 会在 `portfolio.json` 的 `coverage.unparsedSourceFiles` 和 CLI 输出中列出未纳入 AST 分片的源码；这些文件必须通过 `semantic` 获取静态线索，不能把 0 个 AST 分片当作没有源码。

## 运行时数据

只允许导入获批的测试 / 试点脱敏轨迹。记录采样范围和缺口，不导入凭据、用户身份、生产载荷或敏感 SQL。

## 输出

semantic-graph.json，包含节点、边、未决项、COBOL 规则候选、证据覆盖和统计。候选关系不能视为编译器证明或已获业务负责人批准的规则。
