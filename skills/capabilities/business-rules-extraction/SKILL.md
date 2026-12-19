---
name: business-rules-extraction
description: 从遗留源码、数据定义和测试中抽取可验证的业务规则，并进行独立质疑。
metadata:
  kind: capability
---

# 业务规则抽取

## 目标

恢复系统必须保留的可观察行为。业务规则来自源码、数据定义、配置、测试和运行文档，不能从类名或注释中凭空推断。

## 方法

1. 在有界分片中同时检查调用方、被调用方、数据定义、配置和测试。
2. 识别校验、计算、状态变化、权限、排序、重试、幂等、日期边界、精度、空值和异常行为。
3. 区分源码直接实现的规则与推断规则。
4. 每条规则必须包含稳定 ID、名称、Given / When / Then、正向 / 反向 / 边界条件、精确 path:line-line、影响旅程和数据对象、优先级、置信度、现有测试覆盖和负责人问题。
5. 独立复核人员必须对照调用方、测试和相邻规则提出反例，不能只复述第一轮结果。
6. 按稳定规则 ID 合并分片，保留差异条件和拒绝 / 未决结论。
7. 从结构化记录生成 BUSINESS_RULES.md 与 DATA_OBJECTS.md。

## 主机系统

COBOL 需检查 PROGRAM-ID、CALL、PERFORM、GO TO、IF / EVALUATE、COPY / REPLACING、数据级别、PIC / USAGE、REDEFINES、OCCURS、88 条件名、DB2、CICS、MQ、VSAM、文件状态、提交 / 回滚和重启语义。

JCL 需检查 JOB、EXEC、DD、PROC、符号参数、DISP、COND、条件步骤、调度日历、前后置依赖和重跑语义。

内置 COBOL/JCL 模式只是低置信度候选，不会展开 Copybook、不解析动态 CALL、不计算业务表达式，也不会解释 packed decimal / EBCDIC。关键规则需借助主机解析工具、Copybook 和实际元数据核验。

## 输出

BUSINESS_RULES.md、DATA_OBJECTS.md，以及 shards/business-rules/ 下的结构化分片 / 合并记录。规则未经业务负责人确认不得标记为已接受。
