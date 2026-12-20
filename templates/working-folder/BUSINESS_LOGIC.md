---
schemaVersion: 1
kind: business-logic
---

## @logic replace-with-logic-id
name: 待填写业务名称
domain: 待填写业务领域

在此描述业务逻辑的整体目标和上下文。

## @process replace-with-process-id
title: 待填写流程名称

### @claim source-observation
status: observed
source: path/to/source-file#PROGRAM-OR-METHOD
sourceLanguage: COBOL
sourceRevision: replace-with-source-revision

在此记录源码直接观察到的流程行为；补充精确的 sourceRange 或 Source Mapping 列属性。

### @claim documented-requirement
status: documented
document: path/to/business-specification.pdf#page=1

在此记录业务文档明确描述的流程要求。

## @rule replace-with-rule-id
title: 待填写规则名称
objective: 待填写规则目的

### @claim inferred-rule
status: inferred

在此记录推断规则、推断理由和待确认问题。不得在 Markdown 中声明 confirmed。

## @calculation replace-with-calculation-id
title: 待填写计算名称
status: unknown

在此记录公式、精度、舍入和边界条件。正文只是业务规格，不会被自动执行。
