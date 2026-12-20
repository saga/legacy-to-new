---
name: transform-track
description: 在已完成业务反向工程的基础上，有界地改造遗留模块，并尽可能保留已确认和已观察的行为。
metadata:
  kind: capability
---

# 保真转换 / 模块改造路径

业务理解是本路径的强制前置条件。即使目标只是 1:1 语言转换，也必须先完成并审核 BUSINESS_CONTEXT.md、BUSINESS_LOGIC.md、BUSINESS_TRACEABILITY.json、BUSINESS_SCENARIOS.md 和 BUSINESS_GAPS.md。不得以 ProgramIR、Clang、AST 或编译结果替代这些 artifacts。

保真转换不要求把整个系统每一条 Claim 都提升为 confirmed；它要求当前转换模块的关键行为、数据语义、场景和副作用经过审核，并对相关缺口作出明确处置。ADR-0008 的 `validateForGeneration()` 适用于从业务规格直接生成实现，不应误作 ProgramIR 保真转换的全局门禁。关键缺口未处置时不得进入生产发布门禁。

1. 选择一个有界模块，引用其业务能力、业务 ID、关联 Claim、输入 / 输出契约、数据对象、外部调用和已知副作用。
2. 对照 BUSINESS_TRACEABILITY.json，确认源码、数据、接口、作业和测试证据覆盖；未映射区域必须登记，不能假设不存在业务行为。
3. 使用 BUSINESS_SCENARIOS.md 建立或补充特征测试，覆盖正常、拒绝、异常、空值、精度、排序、时间边界、重试、恢复和副作用。
4. 修改前在未修改的旧模块上运行测试，并在隔离副本中用可逆故障证明测试灵敏度。
5. 使用 ProgramIR、Tree-sitter、必要时 Clang / 编译器证据理解程序结构和语言语义；明确 unsupported 节点、编译器检查缺失及无法保真的行为。
6. 编写模块计划并取得人工批准；机械编辑优先使用 AST codemod。
7. 保留新旧实现并行及等价测试工具，对相同受控输入比较输出、数据状态和外部副作用。
8. 业务规格与实际旧代码行为不一致时，先记录到 BUSINESS_GAPS.md 并由责任人决定：保留兼容行为、确认旧行为为缺陷并允许改变，或继续调查。不得擅自把“看起来像 bug”的行为修掉。
9. 每个有意差异都需负责人确认；每个试点都需独立架构审阅。
10. 只有试点通过业务场景验收、等价验证和回滚检查后，才能处理下一个依赖就绪模块。

输出模块说明、业务追踪映射、特征测试、等价证据和可审阅差异。受控执行阶段未启用前，不得修改用户源码。
