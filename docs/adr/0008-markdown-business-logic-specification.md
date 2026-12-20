# ADR-0008：内嵌语言无关的 Markdown 业务逻辑规格

- 状态：已接受
- 日期：2026-12-20
- 参考：`saga/common-agent-lib` 的 `packages/markdown-business-logic`，参考提交 `a92ab75187df142343e7e8cebdb0125415026ab2`

## 背景

遗留系统现代化不能只做语法转换。业务语义来自源码、Copybook、数据定义、数据库、批处理、接口、配置、测试和历史文档。反向工程结果必须可阅读、可审查、可追踪、可验证，并区分直接观察、文档记载、推断、冲突、未知和人工确认。

当前仓库已有分片业务规则抽取能力和 `business-rules.json`，但它们用于分片发现、合并和审阅，并不是统一的 Claim/Evidence 业务语义规格。将 Agent 任务推进 DSL 当成业务规则，或直接把来源不同的规则合并成一个状态，都会丢失重要语义。

参考设计提出独立的 `@saga/markdown-business-logic` package。本仓库需要内嵌其设计和实现，但不增加 package 依赖。

## 决策

### 1. 直接内嵌实现，不依赖参考 package

- 将 Markdown Parser、Zod Schema、IR、Validator 和门禁实现放入 `src/business-logic/index.ts`。
- 测试放入 `test/business-logic.test.ts`。
- 从项目公共入口 `src/index.ts` 导出 API。
- 运行时只使用当前项目已有的 `zod` 依赖；不增加 workspace package、npm dependency 或 package import。
- 参考 README 和 ADR 保存在 `docs/reference/common-agent-lib/markdown-business-logic/`，用于设计溯源。

### 2. 使用 Enhanced Markdown 作为编辑格式

一个文件只有一个 `@logic` 根节点，支持 `@process`、`@rule`、`@calculation`、`@state`、`@entity`、`@scenario` 六种 Block。Block 可以包含多个 `@claim`。正文保持普通 Markdown，表格、公式、伪代码和 Given/When/Then 不需要第二套表达式语言。

### 3. 使用 Zod Definition 作为语言无关 IR

Markdown Parser 将增强 Markdown 转成 Zod 校验过的 `BusinessLogicDefinition`。所有公共类型从 Zod Schema 推导。IR 不包含 COBOL、C++、Java 等 AST 类型；来源语言只作为 Source Mapping 的元数据。

### 4. 将 Claim、Evidence 和 Review 分离

同一规则的源码观察、文档陈述和模型推断必须作为不同 Claim 保留。Evidence 在 Definition 中统一保存，Claim 通过 ID 引用。源代码 Evidence 必须具有 Source Mapping，至少包含 URI 以及 symbol 或起始行。Markdown 声明位置与原始源代码位置分开记录。

### 5. LLM 只能产生待审核抽取结果

`BusinessLogicExtractionSchema` 不允许 `confirmed` 和 Review 字段。LLM 输出必须经过同一个 Zod Schema 校验。宿主应用负责审核身份、业务权限和审批交互；只有宿主完成身份与授权检查后，才能调用 `confirmBusinessLogicClaim()` 写入 Review。

### 6. 代码生成前置门禁

`validateForGeneration()` 检查每个 Block 是否包含 Claim、Claim 是否 confirmed 且有人工 Review、Claim 是否有有效 Evidence、Evidence ID 是否存在，以及源代码 Evidence 是否有 Source Mapping。此门禁只做确定性结构检查，不证明 Evidence 真实性或 Claim 与 Evidence 的语义支持关系。

### 7. 与现有业务规则分片保持增量兼容

`business-rules.json`、`shards/business-rules/` 和 `BUSINESS_RULES.md` 保持现有职责。新增 `BUSINESS_LOGIC.md` 作为 Claim/Evidence 业务语义规格；在建立并验证无损映射前，不替换旧分片格式，不把模型置信度自动提升为人工确认。

### 8. 修复参考实现的属性大小写缺陷

参考实现把属性名称统一转成小写，但 Source Mapping 白名单和处理器仍使用 `sourceRange`、`sourceStartLine` 等驼峰拼写，导致 README 中的规范示例无法被正确识别。本仓库采用统一小写键进行白名单和 Source Mapping 匹配，并增加驼峰和小写拼写回归测试，保持原设计的大小写不敏感意图。

## 不在本能力范围

- 源代码语法解析、AST、Call Graph 和 Data Flow。
- 自动业务推理、事实裁决或冲突自动消解。
- 业务规则、计算公式或状态机执行。
- LLM Provider、Agent Runtime、MCP、工作流编排。
- Evidence 文件存储、数据库持久化或人工审批 UI。
- Java、Python、C++ 等目标代码生成和迁移测试生成。

## 后果

积极影响：

- 反向工程结果有稳定、可阅读、与源语言无关的中间表示。
- 不同来源的主张及其证据不会被压缩成单一模糊状态。
- Markdown、LLM Structured Output 与后续工具共用同一套 Zod IR。
- 代码生成门禁阻止未审核、无证据或来源映射不完整的 Claim 放行。
- 业务逻辑规格与程序转换 IR、Agent Workflow 各自保持边界。

限制：

- Zod 只能检查结构，不能判断业务事实是否正确。
- Source Mapping 真实性、源码版本可用性和 Evidence 支持关系仍需核实。
- 身份认证和审核权限属于宿主应用。
- 当前业务反向工程阶段已在工作流中启用，但 `src/business-logic` 的 Enhanced Markdown Parser / BusinessLogicDefinition / `validateForGeneration()` 尚未作为该阶段的权威存储和代码生成门禁接入 CLI。现有五项业务 artifacts 与 Business Function 抽取不能被误称为已完成这套 IR 的端到端生成、审批和迁移闭环。
