# 语言无关业务逻辑规格

## 目标与边界

遗留系统现代化不能只做语法转换。必须把系统实际执行的业务语义从源码、数据定义、配置、测试和历史文档中恢复出来，保存为独立、可阅读、可审查、可追踪和可验证的中间产物。

本能力严格参考 `saga/common-agent-lib` 中的 `packages/markdown-business-logic`（参考提交 `a92ab75187df142343e7e8cebdb0125415026ab2`），将设计和实现直接内嵌到本仓库：

- 实现位于 `src/business-logic/index.ts`，公共 API 从 `src/index.ts` 导出。
- 测试位于 `test/business-logic.test.ts`。
- 运行时只导入当前项目已有的 `zod`。
- 不安装、不引用、不间接依赖 `@saga/markdown-business-logic`、`common-agent-lib` 或其它内部 package。
- 不依赖 Markdown Workflow、Agent Runtime、LLM Provider、MCP、Evidence 存储或审批服务。

Markdown 是人类编辑格式；Zod Definition 是机器消费的语言无关 IR。业务逻辑规格与程序转换用的 `ProgramIR` 相互独立。

## 流程

~~~text
Enhanced Markdown
      ↓
Markdown Parser
      ↓
Zod Business Logic IR
      ↓
Structural Validation
      ↓
Human Review / Generation Gate
~~~

Parser 负责识别规格结构和保留正文，不解释公式语义、不执行规则，也不生成目标代码。Zod 负责结构、Source Mapping 和 ID 引用完整性，不证明业务事实正确。

## DSL

一个 Markdown 文件包含一个 `@logic` 根定义和若干业务 Block：

| Block | 表达内容 |
|---|---|
| `@process` | 业务流程和处理顺序 |
| `@rule` | 业务规则和判断条件 |
| `@calculation` | 计算公式、精度和舍入说明 |
| `@state` | 业务状态和状态转换 |
| `@entity` | 业务实体和字段语义 |
| `@scenario` | 正常、边界和异常场景 |

示例：

~~~markdown
---
schemaVersion: 1
kind: business-logic
---

## @logic account-interest
name: 账户利息计算
domain: account

根据账户余额和计息周期计算应计利息。

## @rule eligible-account
title: 账户必须有效

### @claim code-observation
status: observed
source: src/interest.cbl#CHECK-ACCOUNT
sourceLanguage: COBOL
sourceRange: 120-126
sourceRevision: legacy-2024-06

IF ACCOUNT-STATUS = "A" 时执行计息。

### @claim specification
status: documented
document: docs/interest-specification.pdf#page=4

业务规格要求账户状态为有效。

### @claim inferred-exception
status: inferred

无效账户可能被跳过；需要进一步核实。

## @calculation daily-interest
title: 日利息
status: inferred
document: docs/interest-specification.pdf#page=5

interest = balance * annualRate / annualBasis
~~~

正文保持普通 Markdown。表格、公式、伪代码、Given/When/Then 和代码围栏均作为正文保存，不定义第二套表达式语言。一个 Block 可以包含多个 Claim；不同来源的结论必须分别保留，不能用后一个覆盖前一个。

Parser 支持 Frontmatter 剥离、BOM、LF/CRLF、反引号或波浪号代码围栏；Markdown 行号与原始源文件位置分别记录。

## Claim、Evidence 和 Review

Claim 状态：

- `observed`：从现有代码直接观察到。
- `documented`：现存业务文档明确描述。
- `inferred`：根据代码或上下文推断。
- `confirmed`：经过人工审核确认。
- `conflict`：现有来源之间存在冲突。
- `unknown`：尚未掌握足够信息。

状态属于 Claim，不属于整个 Block。LLM 抽取 Schema 不包含 `confirmed` 和 Review 字段，模型不能自行批准自己的结论。Markdown 也不能直接声明 `confirmed`。

Evidence 统一保存在 Definition 中，由 Claim 的 `evidenceIds` 引用。Evidence 类型为 `source`、`document`、`data`、`test`、`runtime`、`interface`、`job`、`other`。`source` 表示源码静态证据；`test` 表示现有测试或特征测试；`runtime` 表示固定环境中的实际运行记录、脱敏生产样例或受控运行结果。只有 runtime Evidence 才能支持 runtime-observed 的表述；仅有 source Evidence 时应说明这是 source-derived 行为，不能声称该分支已经在生产中执行。

源代码 Evidence 必须包含 Source Mapping，至少具有源文件 URI，以及 symbol 或起始行。可选字段包括来源语言、起止行列和源文件版本。Evidence 的 `declaredAtLine` 是 Markdown 声明位置；`sourceMapping` 是原始源文件位置，两者不能混淆。

Review 记录包含人工审核人 ID、`kind: human`、审核时间和理由。它只是宿主在完成身份和权限检查后的结果记录；函数本身不认证身份，不能把模型生成的 reviewer 字段当作权限证明。

## Zod IR

主要 Schema 和 TypeScript 类型均在同一模块中定义，类型由 Zod Schema 推导：

- `BusinessLogicDefinitionSchema` / `BusinessLogicDefinition`：完整 IR。
- `BusinessLogicExtractionSchema` / `BusinessLogicExtraction`：LLM 抽取结构，不允许 `confirmed` 和 Review。
- `BusinessLogicEvidenceSchema`：来源证据和 Source Mapping。
- `BusinessLogicClaimSchema`：带状态、Evidence 引用和可选 Review 的 Claim。
- `BusinessLogicBlockSchema`：业务 Block。
- `BusinessLogicIssueSchema`：解析与结构问题。

Schema 还检查 Evidence ID、Block ID、Claim ID 重复，以及 Claim 对不存在 Evidence ID 的引用。

## API

~~~ts
import {
  parseAndValidateBusinessLogic,
  parseBusinessLogicLLMOutput,
  confirmBusinessLogicClaim,
  validateBusinessLogic,
  validateForGeneration,
} from "./business-logic/index.js";

const parsed = parseAndValidateBusinessLogic(markdown);
if (!parsed.definition || parsed.issues.length > 0) {
  throw new Error("业务逻辑规格结构无效");
}

const extraction = parseBusinessLogicLLMOutput(llmOutput);

// 调用方必须先完成审核人身份和业务权限检查。
const reviewed = confirmBusinessLogicClaim(extraction, "eligible-account.code-observation", {
  reviewer: { id: "business-owner-1", kind: "human" },
  reviewedAt: new Date().toISOString(),
  rationale: "已对照原始代码和业务文档完成审核。",
});

const issues = validateForGeneration(reviewed);
if (issues.length > 0) throw new Error("业务逻辑规格尚未达到代码生成要求");
~~~

主要函数：

- `parseBusinessLogicMarkdown(markdown)`：Enhanced Markdown → IR + Parser issues。
- `parseAndValidateBusinessLogic(markdown)`：解析并执行 Zod / 结构校验。
- `parseBusinessLogicLLMOutput(output)`：验证 LLM Structured Output。
- `confirmBusinessLogicClaim(definition, claimId, review)`：记录宿主提交的人工审核结果。
- `validateBusinessLogic(definition)`：验证外部构造的 IR。
- `validateForGeneration(definition)`：检查代码生成门禁。

## 代码生成门禁

只有所有 Block 中的 Claim 都满足以下条件，`validateForGeneration()` 才返回空问题列表：

1. Block 至少包含一个 Claim。
2. Claim 状态为 `confirmed`，并具有人工 Review 记录。
3. Claim 至少关联一条有效 Evidence。
4. 引用的 Evidence ID 在 Definition 中存在。
5. 源代码 Evidence 具有有效 Source Mapping。

存在 `inferred`、`conflict`、`unknown`、`observed`、`documented` 等未确认 Claim，或缺少来源证据时，门禁会阻止生成。门禁是确定性结构检查，不验证 Evidence 是否真实、不判断 Evidence 是否支持 Claim，也不执行代码生成。

此门禁适用于以 BusinessLogicDefinition 作为直接规格输入的业务代码生成 / 重写，不是所有代码转换的统一门禁。ProgramIR 驱动的保真 1:1 转换仍必须完成并审核五项业务 artifacts，但只需对当前转换范围内的关键行为、场景和副作用进行确认及缺口处置；不能要求无关模块的每条 Claim 都先变成 confirmed。关键缺口未处置时，仍不得通过生产发布门禁。具体见 [ADR-0010](adr/0010-mandatory-business-reverse-engineering.md)。

## 与现有业务规则产物的关系

当前 `business-rules.json` 和 `shards/business-rules/` 继续用于分片抽取、去重、独立质疑和合并过程；`BUSINESS_RULES.md` 继续作为业务规则审阅报告。新增的 `BUSINESS_LOGIC.md` 是 Claim/Evidence 组织的语言无关规格，不会覆盖旧产物，也不会假定旧 JSON 与新 IR 存在无损一一映射。

只有在分片合并、来源核实和业务审核后，才应将规则整理为 `BUSINESS_LOGIC.md`。转换旧分片到 Claim 时必须保留原始状态、证据和冲突，不得把置信度或模型结论自动提升为 `confirmed`。

## 在现代化流程中的强制地位和配套产物

`BUSINESS_LOGIC.md` 是所有现代化路径都必须交付的业务语义规格，不是只供业务重写使用的可选文件。保真 1:1 转换同样需要先知道要保留的业务流程、规则、计算、状态、数据语义和可观察副作用。

它是五项强制业务反向工程 artifacts 之一：

| Artifact | 责任 |
|---|---|
| `BUSINESS_CONTEXT.md` | 系统目的、业务能力、参与者、边界、上下游、事件和领域词汇 |
| `BUSINESS_LOGIC.md` | 本文定义的语言无关业务语义、Claim、Evidence 和 Review |
| `BUSINESS_TRACEABILITY.json` | 业务 ID 与源码、程序 / 语义图、数据、接口、作业、配置、测试及运行证据的双向映射和覆盖 |
| `BUSINESS_SCENARIOS.md` | 可复核的 Given/When/Then 行为场景、边界、异常、恢复和副作用 |
| `BUSINESS_GAPS.md` | 未知、冲突、推断、未分析范围、待确认事项及影响 |

`BUSINESS_LOGIC.md` 中的 `@scenario` 描述业务语义场景；`BUSINESS_SCENARIOS.md` 则进一步整理成可用于特征测试、差分测试和验收的行为案例。两者关联同一组稳定 ID，不应各自维护互不相干的定义。

五项文件都必须存在。没有证据时应显式记录 unknown / partial / conflict / not assessed / not applicable 和原因，不得省略该文件或由模型补造事实。每项关键 Claim 都要关联来源版本和可复查 Evidence；人工确认仍遵循本文 Claim / Review 规则。

业务 artifacts 必须在最终选择保真转换、业务重写或混合路径之前完成反向工程和审核。ProgramIR、Tree-sitter、Clang、编译器和运行时证据描述程序行为与实现，不能替代业务理解；业务规格也不能替代程序语义分析。两者通过稳定业务 ID、源码映射和测试建立追踪。

产物契约及门禁见 [ADR-0010](adr/0010-mandatory-business-reverse-engineering.md) 和 [业务反向工程 Skill](../skills/capabilities/business-reverse-engineering/SKILL.md)。

## 不做什么

- 不解析 COBOL、C++ 等源代码语法；由 Tree-sitter 或其它语言 Parser 提供源位置。
- 不判断业务语义是否正确，不替代业务专家审核。
- 不执行公式、规则或状态机。
- 不实现 LLM Provider、Prompt、Agent Runtime、Tool/MCP 或工作流编排。
- 不实现 Evidence 文件存储、数据库持久化或人工审批 UI。
- 不生成 Java、Python、C++ 等目标代码，也不自动生成迁移测试。
