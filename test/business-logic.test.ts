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
} from "../src/business-logic/index.js";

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

test('解析语言无关 IR，并保留 Claim 级来源与原始源代码位置', () => {
  const result = parseAndValidateBusinessLogic(markdown);
  assert.equal(result.issues.length, 0);
  assert.ok(result.definition);
  assert.equal(result.definition.schemaVersion, 1);
  assert.equal(result.definition.id, 'account-interest');

  const rule = result.definition.blocks.find((item) => item.id === 'eligible-account');
  assert.ok(rule);
  assert.equal(rule.claims.length, 3);
  assert.deepEqual(rule.claims.map((item) => item.status), ['observed', 'documented', 'inferred']);

  const source = result.definition.evidence.find((item) => item.kind === 'source');
  assert.ok(source);
  assert.deepEqual(source.sourceMapping, {
    uri: 'src/interest.cbl',
    symbol: 'CHECK-ACCOUNT',
    language: 'COBOL',
    startLine: 120,
    endLine: 126,
    sourceRevision: 'legacy-2024-06',
  });
  assert.equal(source.declaredAtLine, 17);
});

test('LLM Structured Output Schema 不允许模型自行输出 confirmed 或 Review', () => {
  const extraction = {
    id: 'account-interest',
    name: '账户利息计算',
    evidence: [],
    blocks: [{
      id: 'eligible-account',
      type: 'rule',
      title: '账户必须有效',
      body: '',
      claims: [{
        id: 'claim-1',
        statement: '只有有效账户才能计息。',
        status: 'inferred',
        evidenceIds: [],
      }],
    }],
  };
  assert.equal(BusinessLogicExtractionSchema.safeParse(extraction).success, true);
  assert.equal(parseBusinessLogicLLMOutput(extraction).blocks[0]?.claims[0]?.status, 'inferred');

  const forged = JSON.parse(JSON.stringify(extraction)) as { blocks: Array<{ claims: Array<Record<string, unknown>> }> };
  forged.blocks[0]!.claims[0]!.status = 'confirmed';
  assert.equal(BusinessLogicExtractionSchema.safeParse(forged).success, false);

  const forgedReview = JSON.parse(JSON.stringify(extraction)) as {
    blocks: Array<{ claims: Array<Record<string, unknown>> }>;
  };
  forgedReview.blocks[0]!.claims[0]!.review = {
    reviewer: { id: 'llm', kind: 'human' },
    reviewedAt: '2026-12-20T01:00:00.000Z',
    rationale: '模型自行填写的确认记录。',
  };
  assert.equal(BusinessLogicExtractionSchema.safeParse(forgedReview).success, false);
});

test('完整 IR Schema 拒绝没有人工 Review 的 confirmed Claim', () => {
  const result = parseBusinessLogicMarkdown(markdown);
  assert.ok(result.definition);
  const forged = JSON.parse(JSON.stringify(result.definition)) as Record<string, unknown>;
  const blocks = forged.blocks as Array<{ claims: Array<Record<string, unknown>> }>;
  blocks[0]!.claims[0]!.status = 'confirmed';

  assert.equal(BusinessLogicDefinitionSchema.safeParse(forged).success, false);
  assert.ok(validateBusinessLogic(forged).some((issue) => issue.code === 'invalid-definition'));
});

test('人工确认记录通过宿主接口写入，所有 Claim 确认后通过代码生成门禁', () => {
  const result = parseAndValidateBusinessLogic(markdown);
  assert.ok(result.definition);
  assert.ok(validateForGeneration(result.definition).some((issue) => issue.code === 'claim-not-confirmed'));

  let reviewed = result.definition;
  for (const item of reviewed.blocks) {
    for (const claim of item.claims) {
      reviewed = confirmBusinessLogicClaim(reviewed, claim.id, {
        reviewer: { id: 'business-owner-1', kind: 'human', displayName: '业务负责人' },
        reviewedAt: '2026-12-20T01:00:00.000Z',
        rationale: '已对照原系统行为和现存业务文档完成审核。',
      });
    }
  }
  assert.equal(validateForGeneration(reviewed).length, 0);
  assert.equal(reviewed.blocks[0]?.claims[0]?.review?.reviewer.kind, 'human');
});

test('没有 Evidence 的规则不能通过代码生成门禁', () => {
  const definition = {
    id: 'demo',
    name: '演示',
    evidence: [],
    blocks: [{
      id: 'rule-1',
      type: 'rule',
      title: '规则',
      body: '',
      claims: [{
        id: 'claim-1',
        statement: '必须检查账户状态。',
        status: 'confirmed',
        evidenceIds: [],
        review: {
          reviewer: { id: 'human-1', kind: 'human' },
          reviewedAt: '2026-12-20T01:00:00.000Z',
          rationale: '审核通过。',
        },
      }],
    }],
  };
  assert.ok(validateForGeneration(definition).some((issue) => issue.code === 'claim-without-evidence'));
});

test('源代码 Evidence 必须有 Source Mapping，且源代码行范围有效', () => {
  const missingMapping = {
    id: 'demo',
    name: '演示',
    evidence: [{ id: 'source-1', kind: 'source', reference: 'src/demo.cbl' }],
    blocks: [],
  };
  assert.equal(BusinessLogicDefinitionSchema.safeParse(missingMapping).success, false);

  const invalidRange = {
    id: 'demo',
    name: '演示',
    evidence: [{
      id: 'source-1',
      kind: 'source',
      reference: 'src/demo.cbl',
      sourceMapping: { uri: 'src/demo.cbl', startLine: 20, endLine: 10 },
    }],
    blocks: [],
  };
  assert.equal(BusinessLogicDefinitionSchema.safeParse(invalidRange).success, false);
});

test('重复 ID 和 Markdown 直接声明 confirmed 会报告问题', () => {
  const parsed = parseBusinessLogicMarkdown(`## @logic demo
## @rule same
### @claim first
status: observed
规则一。
## @rule SAME
### @claim first
status: confirmed
伪造审核状态。
`);
  assert.ok(parsed.issues.some((issue) => issue.code === 'invalid-status'));
  assert.ok(parsed.issues.some((issue) => issue.code === 'invalid-definition'));
});

test('业务逻辑 DSL 区分源码、测试和运行时证据', () => {
  const markdown = [
    '## @logic account-processing',
    'name: 账户处理',
    '',
    '## @rule account-eligibility',
    'title: 账户资格',
    '',
    '### @claim current-behavior',
    'status: observed',
    'source: src/account.cbl#CHECK-ACCOUNT',
    'sourceLanguage: COBOL',
    'sourceRange: 10-14',
    'test: tests/account-eligibility.feature#scenario-1',
    'runtime: evidence/runtime/batch-run-2026-12-01.json#event-42',
    '',
    '当前程序会在账户状态检查后决定是否进入后续处理。',
  ].join('\n');
  const result = parseAndValidateBusinessLogic(markdown);
  assert.equal(result.issues.length, 0);
  assert.ok(result.definition);
  assert.deepEqual(
    result.definition.evidence.map((item) => item.kind).sort(),
    ['runtime', 'source', 'test'],
  );
});
