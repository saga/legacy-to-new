---
name: semantic-dependency-analysis
description: 在 AST 关系之上叠加编译器、LSP、运行时和静态候选证据。
metadata:
  kind: capability
---

# 语义依赖证据

## 目标

建立独立于 entities.json 的 semantic-graph.json。每个关系保留来源类型、路径 / 行号、版本、细节和置信度，不覆盖原始语法证据。

## 输入

从 .legacy-modernization/semantic-evidence/ 读取：

- compiler.json：编译器定义、引用、调用、继承等。
- lsp.json：语言服务器解析的定义与引用。
- runtime.json：经过批准和脱敏的 OpenTelemetry 轨迹。
- repositories.json：跨仓库依赖登记。

统一使用 schemaVersion: 1 和 edges 数组。端点可使用 repositoryId / repositoryUrl、file、symbol、usr、kind、name 和 line。导入文件必须验证大小、关系类型和边数限制。

## 内置模式

仅提取 SQL 表、部分 C/C++ 文件 / 队列字面量、CMake FetchContent / find_package、vcpkg、Git 子模块，以及部分 COBOL / JCL 调用、数据和作业候选。

所有模式结果都属于静态候选。不能解析动态分派、宏、C++ 模板语义、动态资源名、存储过程、Copybook 替换、COBOL 数据流或调度日历。

## 主机系统特别约束

COBOL 的 IF、MOVE、COMPUTE、88 条件名等仅是分析线索。完整分析需要 Copybook 展开、源码映射、主机编译器 / 解析器，以及 DB2、CICS、MQ、VSAM 和调度器元数据。

## 运行时数据

只允许导入获批的测试 / 试点脱敏轨迹。记录采样范围和缺口，不导入凭据、用户身份、生产载荷或敏感 SQL。

## 输出

semantic-graph.json，包含节点、边、未决项、COBOL 规则候选、证据覆盖和统计。候选关系不能视为编译器证明或已获业务负责人批准的规则。
