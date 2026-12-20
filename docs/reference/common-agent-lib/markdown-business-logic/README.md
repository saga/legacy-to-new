<!-- 原始设计说明归档；当前代码已内嵌到 legacy-to-new/src/business-logic，不依赖参考 package。 -->

# @saga/markdown-business-logic

独立的业务逻辑规格 Markdown parser、Zod Schema 和 validator。

## 项目目标

将 COBOL、Legacy C++ 等遗留系统反向工程得到的业务语义，保存为可阅读、可审查、可验证、与编程语言无关的中间产物（Business Logic IR）。

```text
Enhanced Markdown
      ↓
Markdown Parser
      ↓
Zod Business Logic IR
      ↓
Structural Validation
      ↓
Human Review / Generation Gate
```

## 独立边界

- 本包只依赖 Zod，不依赖 `markdown-workflow`、Agent Runtime 或其它内部 package。
- `markdown-workflow` 描述 Agent 如何推进任务；本包描述遗留系统实际执行什么业务语义。
- Markdown 是人类编辑格式，Zod Definition 是机器消费的 IR。
- 业务正文保持普通 Markdown，不定义新的表达式语言。

## DSL

每个文件包含一个 `@logic` 根节点和若干业务 Block。规则的不同来源结论放在独立的 `@claim` 中：

```markdown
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

### @claim unresolved
status: inferred

无效账户可能被跳过；需要进一步核实。

## @calculation daily-interest
title: 日利息
status: inferred
document: docs/interest-specification.pdf#page=5

interest = balance * annualRate / annualBasis
```

支持的 Block：

| Block | 表达内容 |
|---|---|
| `@process` | 业务流程和处理顺序 |
| `@rule` | 业务规则和判断条件 |
| `@calculation` | 计算公式、精度和舍入说明 |
| `@state` | 业务状态和状态转换 |
| `@entity` | 业务实体和字段语义 |
| `@scenario` | 正常、边界和异常场景 |

一个 Block 可以包含多个 `@claim`。例如，代码观察到年度基准为 360 天、旧文档记载为 365 天时，应保留两个独立 Claim 和各自 Evidence，而不是覆盖其中一个。

## Claim 状态

- `observed`：从现有代码直接观察到。
- `documented`：现存业务文档明确描述。
- `inferred`：根据代码或上下文推断。
- `confirmed`：经过人工审核确认。
- `conflict`：现有来源之间存在冲突。
- `unknown`：尚未掌握足够信息。

状态属于 Claim，不属于整个 Block。LLM 抽取 Schema 不包含 `confirmed`，也不包含人工 Review 字段；模型不能自行批准自己的结论。

## Evidence 与 Source Mapping

Evidence 由 Definition 统一保存，Claim 通过 `evidenceIds` 引用。Evidence 类型包括 source、document、data 和 other。

源代码 Evidence 必须具有 Source Mapping，至少包含源文件 URI，以及 symbol 或起始行：

| Markdown 属性 | 含义 |
|---|---|
| `source` | 源文件路径，可使用 `#SYMBOL` 指定符号 |
| `sourceLanguage` | 来源语言，仅作元数据 |
| `sourceRange` | 原始文件行范围，例如 `120-126` |
| `sourceStartLine` / `sourceEndLine` | 分别指定起止行 |
| `sourceStartColumn` / `sourceEndColumn` | 可选列范围 |
| `sourceSymbol` | 程序、函数或段落名称 |
| `sourceRevision` | 原始源文件版本或提交标识 |

`declaredAtLine` 记录 Evidence 在 Markdown 中的声明位置；Source Mapping 记录原始源文件位置。两者不能混淆。

## API

```ts
import {
  parseAndValidateBusinessLogic,
  parseBusinessLogicLLMOutput,
  confirmBusinessLogicClaim,
  validateForGeneration,
} from '@saga/markdown-business-logic';

const parsed = parseAndValidateBusinessLogic(markdown);
if (!parsed.definition || parsed.issues.length > 0) {
  throw new Error('业务逻辑规格结构无效');
}

// LLM Structured Output 也必须经过同一个 Zod Schema。
const extraction = parseBusinessLogicLLMOutput(llmOutput);

// 宿主完成身份和权限检查后，记录人工审核。
const reviewed = confirmBusinessLogicClaim(extraction, 'eligible-account.code-observation', {
  reviewer: { id: 'business-owner-1', kind: 'human' },
  reviewedAt: new Date().toISOString(),
  rationale: '已对照原始代码和业务文档完成审核。',
});

const issues = validateForGeneration(reviewed);
if (issues.length > 0) throw new Error('业务逻辑规格尚未达到代码生成要求');
```

主要 Schema：

- `BusinessLogicDefinitionSchema`：完整 IR。
- `BusinessLogicExtractionSchema`：LLM 输出；禁止 `confirmed` 和 Review 字段。
- `BusinessLogicEvidenceSchema`：来源证据和 Source Mapping。
- `BusinessLogicClaimSchema`：Claim 及其独立状态。
- `BusinessLogicClaimReviewSchema`：人工审核记录。

主要函数：

- `parseBusinessLogicMarkdown(markdown)`：Markdown → IR。
- `parseAndValidateBusinessLogic(markdown)`：解析并执行 Zod / 结构校验。
- `parseBusinessLogicLLMOutput(output)`：验证 LLM Structured Output。
- `confirmBusinessLogicClaim(definition, claimId, review)`：记录宿主提交的人工审核结果。
- `validateBusinessLogic(definition)`：验证 IR 结构。
- `validateForGeneration(definition)`：检查代码生成门禁。

`confirmBusinessLogicClaim` 不负责认证或授权。调用方必须先验证审核人的身份和业务权限，不能把 LLM 返回的 reviewer 字段当成真实人工审核。

## 代码生成门禁

只有所有 Block 中的 Claim 都满足以下条件，`validateForGeneration()` 才返回空问题列表：

1. Claim 状态为 `confirmed`。
2. 存在人工 Review 记录。
3. 至少关联一条有效 Evidence。
4. 引用的 Evidence ID 在 Definition 中存在。
5. 源代码 Evidence 具有有效 Source Mapping。

存在 inferred、conflict、unknown、observed、documented 等未确认 Claim，或者缺少来源证据时，门禁会阻止生成。

门禁是确定性结构检查，不验证 Evidence 是否真实、是否支持 Claim，也不执行代码生成。宿主应用仍须负责来源核实和审核权限。

## 不做什么

- 不解析 COBOL、C++ 等源代码语法；由 Tree-sitter 或其它语言 Parser 提供源位置。
- 不判断业务语义是否正确，不替代业务专家审核。
- 不执行公式、规则或状态机。
- 不实现 LLM Provider、Agent Runtime、Evidence 存储或审批服务。
- 不生成 Java、Python、C++ 等目标代码。

详细设计决策见 [ADR 0023](../../docs/adr/0023-markdown-business-logic-specification.md)。
