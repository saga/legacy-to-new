<!-- 原始 ADR 归档；当前仓库的适配决策见 docs/adr/0008-markdown-business-logic-specification.md。 -->

# ADR 0023：建立独立的 Markdown Business Logic Specification

- 状态：Accepted
- 日期：2026-12-20

## 背景

遗留系统现代化（例如 COBOL → Java、Legacy C++ → 新目标语言）不能只做语法转换。迁移需要先恢复原系统实际执行的业务语义，并将这些语义作为独立、可审查、可追踪、可验证的中间产物。

原始业务逻辑分散在源代码、Copybook、数据库定义、批处理、接口和历史业务文档中。反向工程结果还必须区分直接观察、文档记载、推断和人工确认，尤其不能让 LLM 将自己的推断写成已确认规则。

仓库已有 `@saga/markdown-workflow`，但它描述 Agent 的任务推进过程，不描述被迁移系统的业务规则。将业务语义塞进 Workflow DSL 会混淆两种边界。

## 决策

### 1. 建立独立 package

新增并维护 `@saga/markdown-business-logic`。

- 不依赖 `@saga/markdown-workflow`。
- 不依赖其它内部 `@saga/*` package 或 Agent Runtime。
- 只引入 Zod 作为运行时 Schema 依赖。
- 可以独立构建、测试、安装和发布。

### 2. 使用 Enhanced Markdown 作为编辑格式

一个 Markdown 文件包含一个 `@logic` 根定义，以及以下 Block：

- `@process`：业务流程。
- `@rule`：业务规则。
- `@calculation`：计算规则。
- `@state`：业务状态与转换。
- `@entity`：业务实体和字段语义。
- `@scenario`：正常、边界和异常场景。

Block 可以包含多个 `@claim`。正文内容保持普通 Markdown；表格、公式、伪代码和 Given/When/Then 不需要第二套表达式语言。

### 3. 使用 Zod Definition 作为语言无关 IR

Markdown Parser 将增强 Markdown 转换为 Zod 校验过的 `BusinessLogicDefinition`。

所有公共结构和 TypeScript 类型从 Zod Schema 推导。IR 只表达业务概念，不包含 COBOL、C++、Java 的 AST 类型或语法节点。源语言名称只允许作为 Source Mapping 的来源元数据。

Zod 负责数据结构和引用完整性，不负责证明业务事实正确。

### 4. 将 Claim、Evidence 和 Review 分开

同一业务规则可以有多个不同来源的 Claim，例如：

- 源代码观察：年度基准为 360 天。
- 旧业务文档：年度基准为 365 天。
- Agent 推断：某种账户可能使用特殊基准。

每个 Claim 独立保存状态和 Evidence 引用。状态包括：

`observed`、`documented`、`inferred`、`confirmed`、`conflict`、`unknown`。

Evidence 在 Definition 中统一保存，Claim 通过 ID 引用。源代码 Evidence 必须具有 Source Mapping，至少包含源文件 URI；可选记录语言、符号、行列范围和源文件版本。Markdown 中 Evidence 声明行号与原始代码位置分开保存。

### 5. LLM 只能产生待审核抽取结果

导出独立的 `BusinessLogicExtractionSchema` 供 Structured Output 使用。

该 Schema 不包含 `confirmed` 状态和人工 Review 字段。LLM 输出必须通过 Zod 验证后，才能进入完整 IR 的后续处理。

宿主应用负责审核人身份、授权和审批交互。只有宿主在完成授权检查后调用 `confirmBusinessLogicClaim()`，才能写入人工 Review 记录并将 Claim 设为 confirmed。

该函数只记录审核事实，不负责认证身份，也不把普通字符串字段当成可信权限凭证。

### 6. 提供代码生成前置门禁

`validateForGeneration()` 检查：

1. 每个业务 Block 至少有一个 Claim。
2. 所有 Claim 都是 confirmed，并有人工 Review 记录。
3. 每个 Claim 至少关联一条有效 Evidence。
4. 引用的 Evidence ID 都存在。
5. 源代码 Evidence 具有有效 Source Mapping。

任何一项不满足，都不能进入目标语言代码生成阶段。

该门禁是确定性结构检查，不证明来源真实性或 Claim 与 Evidence 的语义支持关系；这些仍属于宿主应用和业务审核流程。

## 不在本 package 的职责

- COBOL、C++、Java 等语言的语法解析、AST、Call Graph 和 Data Flow。
- 自动业务推理、事实裁决、冲突自动消解。
- 业务规则、计算公式或状态机的执行。
- LLM Provider、Prompt、Agent Runtime、Tool/MCP 和工作流编排。
- Evidence 文件存储、数据库持久化和人工审批 UI。
- Java、Python、C++ 等目标语言代码生成。
- 自动生成并执行迁移测试。

## 后果

积极影响：

- 反向工程成果拥有稳定、可阅读且与源语言无关的中间表示。
- 业务规则、不同来源的陈述和人工确认不会被压缩成一个模糊状态。
- Markdown、LLM Structured Output 和后续应用共用同一套 Zod IR。
- 每条 Claim 可以追溯到来源证据和原始代码范围。
- 代码生成有确定性的审核门禁，LLM 无法通过输出 confirmed 自行放行。

需要接受的限制：

- Schema 只能检查结构，无法自动判断一条业务规则是否正确。
- Source Mapping 的真实性、源文件版本可用性和 Evidence 支持关系需要宿主核实。
- 人工身份和审批权限由应用层负责。
- 如果未来要执行公式或生成目标代码，应由独立工具消费 IR，而不是将运行时塞进本 package。
