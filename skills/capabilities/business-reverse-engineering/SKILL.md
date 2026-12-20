---
name: business-reverse-engineering
description: 对遗留系统执行必需的业务与领域需求反向工程，为保真转换、业务重写和混合现代化建立统一的可追踪业务基线。
metadata:
  kind: capability
---

# 业务需求反向工程

## 目标

从真实系统证据中恢复系统解决的业务问题、业务能力、参与者、流程、规则、数据语义、外部契约和可观察行为。此能力对所有现代化路径强制执行，不因选择 1:1 转换而省略。

业务反向工程不是把类名、注释或变量名重新组织成说明文档。必须结合源码、数据定义、数据库、作业配置、接口、测试、历史文档和可获得的运行证据，说明结论来自哪里、覆盖了什么，以及还有什么不知道。

对于业务专家已经离开组织的长期运行系统，优先恢复 AS-IS 行为。当前稳定生产行为默认就是事实上的业务需求和保真基线，不要求已离职的业务负责人重新确认每条规则。将 runtime-observed、source-derived、test-observed、documented、inferred、conflict 和 unknown 分开标记。源码分支没有运行时证据时，标记为 source-derived，不得伪装成生产已执行；但在没有明确批准的情况下仍按保真候选处理。疑似缺陷先记录，Phase A 不顺手修复。

## 执行顺序

0. 在模型抽取前运行 deterministic legacy hazard audit，检查死代码候选、宏/条件编译、文档漂移、重复源码、共享数据与图关系热点。把 `LEGACY_HAZARDS.json` 当作候选证据，不能把它当作删除许可或业务事实。
1. 固定仓库 / 系统版本、分析范围、模块边界和证据快照；记录未纳入的源码、外部系统和运行环境。
2. 阅读 INTENT、PREFLIGHT、系统文档、接口契约、数据字典、运维资料和已有测试，形成初始业务上下文；文档陈述不得直接当作当前实现事实。
3. 结合 discovery、AST、EntityGraph、SemanticGraph、ProgramIR 及可用的编译器 / LSP / 运行时证据定位入口、调用链、数据读写、作业、消息、文件交换和外部副作用。
4. 按业务能力、交易 / 作业族、数据边界和模块分片。每个分片同时检查调用方、被调用方、数据定义、配置、测试和跨模块依赖；不得只读取孤立函数或单个文件。
5. 调用业务规则抽取方法，识别流程、校验、计算、状态变化、权限、排序、重试、幂等、日期边界、数值精度、空值、异常、提交 / 回滚和恢复语义。
6. 将业务描述与实现证据双向关联：既要找到每项业务规则的实现证据，也要识别没有业务映射的代码、数据对象和外部调用。
7. 对关键结论安排独立质疑，寻找反例、冲突来源、遗漏分支和未覆盖边界。不得让第二轮只复述第一轮结论。
8. 生成五项必需 artifacts，并生成或更新分片证据和覆盖报告。
9. 由项目 / 系统负责人、现代化架构师和 QA 审核关键 AS-IS Claim、证据、覆盖、冲突和未决问题；业务专家可获得时再邀请其参与。不得要求已离职的原业务负责人重新确认每条历史行为。模型不得生成 confirmed 状态或 Review 记录。偏离当前稳定生产行为的例外必须另行审批。
10. 完成审核后，才允许最终评估选择保真转换、业务重写或混合路径。

## 补充审计产物

- `LEGACY_HAZARDS.json`：结构化遗留风险候选与证据指纹。
- `LEGACY_HAZARDS.md`：可人工审阅的审计报告。

它们不是五项业务 artifacts 的替代物，但属于 business 审批必须审阅的输入。

## 强制交付物

所有文件都必须存在于目标工作区的 `.legacy-modernization/` 中。可以按项目和模块组织；大型系统必须保留模块级文件和汇总索引。

### 1. BUSINESS_CONTEXT.md

至少包括：
- 系统目的、业务能力和主要业务结果；
- 参与者、业务角色、关键旅程和触发事件；
- 系统边界、上下游系统、外部接口和责任边界；
- 关键数据对象、业务标识和领域词汇；
- 业务时间、日历、金额 / 数量单位、精度和时区等基础约束；
- 当前文档与实现之间已发现的差异。

基础设施、框架、批处理调度器或工具类模块也必须说明其服务的业务能力、外部契约或可观察系统行为。确实没有业务语义时，给出证据和审核后的 not applicable 结论，不得仅凭命名跳过。

### 2. BUSINESS_LOGIC.md

使用项目内嵌的 Enhanced Markdown 和 BusinessLogicDefinition。覆盖适用的：
- `@process`：业务流程与处理顺序；
- `@rule`：条件、校验、资格、权限和业务约束；
- `@calculation`：公式、精度、舍入、币种、日期和数值边界；
- `@state`：状态及状态转换；
- `@entity`：实体、字段语义、关系和不变量；
- `@scenario`：正常、边界、拒绝和异常场景。

每个关键结论必须拆为独立 Claim，并关联 Evidence。Evidence kind 必须尽可能区分 source、document、data、test、runtime、interface 和 job。source 只能证明源码中存在该逻辑；只有 runtime Evidence 才能把它描述为生产运行中实际观察到。保留 observed、documented、inferred、conflict、unknown 和 confirmed 等状态差异。模型不能自行确认 Claim。

### 3. BUSINESS_TRACEABILITY.json

这是机器可读的追踪与覆盖登记。至少关联：
- 业务能力、流程、规则、计算、状态、实体和场景的稳定 ID；
- 源文件、symbol、行范围、语言及源码修订版本；
- ProgramIR / EntityGraph / SemanticGraph 中的实体或关系 ID（可用时）；
- Copybook、表、字段、SQL、API、消息、文件、JCL / Job、配置和外部契约；
- 现有测试、基线样例和可获得的运行时证据；
- 覆盖状态、证据类型、置信度 / Claim 状态和未解析原因。

必须记录双向缺口：业务条目没有找到实现证据，以及源码 / 数据 / 接口没有找到业务映射。静态候选、模型推断和运行时事实必须区分。

### 4. BUSINESS_SCENARIOS.md

把业务规格落实为可复核行为场景。至少按适用情况覆盖：
- 正常路径、拒绝路径和边界值；
- 空值、精度、日期 / 时区、排序和权限边界；
- 异常、部分失败、重试、幂等、重启、补偿和恢复；
- 数据库前后状态、文件输出、消息、外部调用和其它可观察副作用。

每个场景使用 Given / When / Then 或等价结构，记录来源测试、源码证据、输入输出、关键数据变化和当前覆盖状态。未知结果必须标记未知，不得伪造预期值。

### 5. BUSINESS_GAPS.md

登记所有影响业务理解或迁移决策的：
- 未知规则、缺失来源和未分析范围；
- 来源冲突、实现与文档不一致；
- 尚未确认的推断和模型候选；
- 未覆盖的边界、数据副作用和恢复行为；
- 待业务负责人、系统负责人或外部系统所有者回答的问题。

每项记录稳定 ID、影响模块、证据引用、影响、责任人 / 待确认角色、状态，以及对保真转换、重写和验收的限制。未知不能通过删掉条目来消失。

## 证据和质量要求

- 固定源码修订版本；每份 artifact 记录分析范围、生成时间、输入证据版本和覆盖限制。
- 来源引用必须可复查。源码引用至少有 path 与 symbol 或行范围；数据、接口、作业、测试和运行证据使用稳定对象标识。
- 对每项关键业务规则做独立反例检查，重点检查调用方前置条件、数据更新顺序、异常处理、隐式默认值、精度和外部副作用。
- 区分 observed、documented、inferred、conflict、unknown 和人工 confirmed。不得将模型置信度转换成人工确认。
- 如果证据不充分，五项 artifacts 仍必须生成，并明确 partial / unknown / conflict / not assessed；不得把缺文件视为无业务逻辑。
- 审核人审核的是 AS-IS 行为是否被证据忠实表达、覆盖是否充分以及差异风险；项目 / 系统负责人和技术负责人可以审核保真基线。偏离当前行为的业务例外需要有权决策人批准。
- 源码、Schema、配置、接口契约、测试或运行证据变更后，必须重新评估相关 Claim、追踪映射、场景和审批。

## 与不同现代化路径的关系

### 保真 1:1 转换

业务 artifacts 是行为保护和验收基线。还必须使用 ProgramIR、编译器 / Clang 证据和特征测试理解实现语义。发现旧代码与业务文档不一致时，不得擅自修复或照搬；必须记录差异并由责任人决定应保留的兼容行为。

### 业务驱动重写

已审核的业务 Claim 和场景作为目标规格输入。关键 Claim 未确认、来源冲突未处理或场景不足时，不得进入生产实现 / 发布门禁。

### 混合现代化

每个模块都必须完成相同的反向工程，然后按证据决定保真、重写或保留兼容边界。不能只分析计划重写的模块。

## 输出

强制输出：
- `BUSINESS_CONTEXT.md`
- `BUSINESS_LOGIC.md`
- `BUSINESS_TRACEABILITY.json`
- `BUSINESS_SCENARIOS.md`
- `BUSINESS_GAPS.md`

可同时输出 `BUSINESS_RULES.md`、`DATA_OBJECTS.md` 和 `shards/business-rules/` 下的分片记录。后者不能替代五项强制 artifacts。

## 当前实现状态

本 Skill 已接入 CLI 的 business 阶段。命令生成五项 artifacts、校验 BUSINESS_LOGIC.md 的 Enhanced Markdown 结构、校验来源路径 / 行号，并为源文件及五项 artifacts 生成 SHA-256 manifest。approve business 绑定审批摘要；assess、plan 和 transform 都会核验业务产物、输入指纹和审批新鲜度。当前模型上下文仍有固定摘录和记录数量上限，大型系统需要继续增强按业务分片的增量提取与完整覆盖验证；不能把单次模型输出称为全量业务理解。


## 文档与注释漂移

- 逐项核对源码注释、README、设计/接口文档、数据字典和 runbook 与当前实现；冲突必须同时引用双方路径和行号。
- 历史文档常会滞后，但不能假设源码自动正确。缺少生产/测试证据时标记 conflict / unknown。
- 只登记 documentation-drift candidate，不自动改写注释和文档。


## Business Function 增量提取

正式业务综合之前，先将 AST 可识别的 function / method / COBOL paragraph / section / procedure 切分为独立单元，并为每个文件保留函数范围之外的 module-context 单元。每个单元单独生成结构化业务 Claim，源码引用必须限制在对应单元范围内；跨文件调用作为依赖边界，不得复制或猜测调用目标的实现。

单元抽取由确定性引擎按输入指纹复用 checkpoint。函数源码、模块残余上下文、导入与可解析调用依赖、函数范围内的 EntityGraph / SemanticGraph 证据变化时，才重新提取受影响单元。失败重试应保留已完成单元结果。函数级明细和状态保存在 `BUSINESS_FUNCTIONS.json` 与 `shards/business-functions/`；全局综合只负责上下文、场景、逻辑组织和缺口叙述，不得重新生成或覆盖函数级 businessItems。

删除或重命名的函数只形成 candidate；AST 无法解析的旧单元标记 unresolved。两者都不能自动当成 dead code。超长单元、AST 不支持和静态依赖不完整必须反映在 coverage / BUSINESS_GAPS 中。完整函数级索引必须纳入 Advisor business review 和人工 business approval。详见 [ADR-0015](../../../docs/adr/0015-business-function-incremental-extraction.md)。
