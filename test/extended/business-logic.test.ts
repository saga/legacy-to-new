import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BusinessLogicDefinitionSchema,
  BusinessLogicExtractionSchema,
  confirmBusinessLogicClaim,
  parseAndValidateBusinessLogic,
  parseBusinessLogicLLMOutput,
  parseBusinessLogicMarkdown,
  validateBusinessLogic,
  validateForGeneration,
} from "../../src/business-logic/index.js";

const markdown = `---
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
document: docs/account-exception-notes.md#open-question

无效账户可能被跳过；需要进一步核实。

## @calculation daily-interest
title: 日利息
status: inferred
document: docs/interest-specification.pdf#page=5

interest = balance * annualRate / annualBasis
`;

test('代码围栏中的 DSL 示例不会生成真实 Block 或 Claim', () => {
  const markdown = [
    '## @logic demo',
    '## @calculation formula',
    '```text',
    '## @rule fake',
    '### @claim fake-claim',
    'status: confirmed',
    '```',
    '公式说明。',
  ].join("\n");
  const result = parseAndValidateBusinessLogic(markdown);
  assert.equal(result.definition?.blocks.some((item) => item.id === 'fake'), false);
});

test('非法源代码范围会返回 Parser issue，不会中断解析', () => {
  const result = parseBusinessLogicMarkdown(`## @logic demo
## @rule invalid-range
source: src/demo.cbl#MAIN
sourceRange: 20-10
这是一条有问题的来源引用。
`);
  assert.ok(result.issues.some((issue) => issue.code === 'invalid-source-mapping'));
});

test('CRLF Frontmatter 保留 Markdown 行号，并单独记录原始源文件行号', () => {
  const crlf = [
    '---',
    'kind: business-logic',
    '---',
    '',
    '## @logic demo',
    '',
    '## @rule a',
    'source: src/a.cbl',
    'sourceRange: 10-12',
    '规则正文。',
  ].join('\r\n');
  const result = parseAndValidateBusinessLogic(crlf);
  assert.equal(result.definition?.blocks[0]?.line, 7);
  assert.equal(result.definition?.evidence[0]?.declaredAtLine, 8);
  assert.equal(result.definition?.evidence[0]?.sourceMapping?.startLine, 10);
});

test('Source Mapping 属性名称支持 README 使用的驼峰写法且大小写不敏感', () => {
  const result = parseAndValidateBusinessLogic(`## @logic case-insensitive
## @rule source-rule
### @claim source-claim
status: observed
source: src/demo.cbl#MAIN
sourceLanguage: COBOL
sourceRange: 12-14
sourceStartColumn: 2
sourceEndColumn: 8
sourceRevision: revision-1
已从源码观察到规则。
`);
  assert.equal(result.issues.length, 0);
  const mapping = result.definition?.evidence[0]?.sourceMapping;
  assert.deepEqual(mapping, {
    uri: 'src/demo.cbl',
    symbol: 'MAIN',
    language: 'COBOL',
    startLine: 12,
    endLine: 14,
    startColumn: 2,
    endColumn: 8,
    sourceRevision: 'revision-1',
  });
  const lower = parseAndValidateBusinessLogic(`## @logic lower-case
## @rule source-rule
### @claim source-claim
status: observed
source: src/demo.cbl#MAIN
sourcelanguage: COBOL
sourcerange: 3-5
sourcestartcolumn: 1
sourceendcolumn: 20
sourcerevision: revision-2
同一来源的低位写法。
`);
  assert.equal(lower.issues.length, 0);
  assert.equal(lower.definition?.evidence[0]?.sourceMapping?.startLine, 3);
});
