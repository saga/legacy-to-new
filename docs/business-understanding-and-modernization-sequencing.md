# 遗留系统业务理解与分阶段现代化：行业实践、研究证据和项目改进建议

- 类型：技术研究与架构建议
- 更新日期：2026-12-20
- 适用范围：COBOL / Mainframe、C++、大型企业遗留应用和长期运行的核心业务系统
- 相关 ADR：[ADR-0010](adr/0010-mandatory-business-reverse-engineering.md)、[ADR-0011](adr/0011-renovate-before-replatform.md)

## 结论

遗留系统翻新必须先恢复并保存系统已有的业务知识。无论选择 1:1 保真转换、模块重构还是重新实现，都不能把现代化简化为语法转换、类和数据结构映射。

本项目还采用一项更具体的风险控制原则：

> 当熟悉系统业务的人已经离开组织，现有系统的稳定生产行为就是最可信、最可操作的业务需求基线。第一阶段默认保留它，而不是借现代化重新定义业务。先完成应用翻新，使系统在原有平台和运行边界内能够稳定使用；第二阶段再独立评估和实施 re-platform。

这不是说旧系统绝对没有缺陷，也不是说源代码中的每条路径都已在生产环境发生。它是面对知识流失和高风险核心系统时的默认保真策略。只有经过证据支持、并由有责任的决策人批准的例外，才能在第一阶段改变现有行为。

## 1. 为什么业务理解必须先于任何转换

遗留系统的业务知识可能同时存在于程序分支、计算、状态变化和错误处理；Copybook、数据库 Schema、SQL、存储过程和数据文件布局；CICS 交易、JCL、调度作业、消息、队列、API 和文件交换；批处理顺序、重跑、恢复、幂等、补偿和人工操作；当前生产数据、运行轨迹、操作手册、测试和历史文档。

这些材料的完整性并不相同。文档可能没有更新，原开发者可能已经离职，测试可能只覆盖常见路径。因此，业务理解需要把不同来源关联起来，指出每项业务行为的证据、来源版本、覆盖范围和未知项。

对 1:1 转换而言，业务理解不是为了重新设计业务，而是回答“究竟需要保留什么”。如果只将语法树映射成另一种语言，容易遗漏金额精度、日期边界、数据提交顺序、外部副作用、批处理重跑和错误恢复等真正决定业务结果的行为。

## 2. 行业实践和产品路线

### AWS Transform

AWS Transform 的主机现代化工作流先分析代码库并建立 Business Function Catalog。业务功能不是单个源文件或程序，而是从业务触发点到可度量结果的数据路径；路径可以跨越批处理作业、CICS 交易、屏幕、队列和共享数据存储。

在选定业务功能后，AWS Transform 执行 Business Logic Extraction，并在其上生成需求。需求按 Estate、Domain、Business Function 和 Requirement 组织；Requirement 具有唯一标识，并追踪到提取它的源码。AWS 将业务功能作为拆分和选择现代化范围的依据。

参考：
- [Transformation of mainframe applications](https://docs.aws.amazon.com/transform/latest/userguide/transform-app-mainframe-workflow.html)
- [Supported languages for business rules extraction](https://docs.aws.amazon.com/transform/latest/userguide/transform-app-mainframe-reimagine-supported.html)
- [AWS Transform FAQ](https://aws.amazon.com/transform/faq/)

对 legacy-to-new 的启示：
- 分析粒度应优先是 Business Function / 交易族 / 作业族，而不只是文件。
- 业务规则抽取必须能追溯到源码和数据路径。
- 同一业务功能可能跨越多个程序、Copybook、表、队列和作业。
- 业务理解产物要能为后续验收和现代化工作包提供输入。

AWS 的产品流程同时支持 refactor 和 reimagine 等现代化模式；它证明业务理解是重要输入，但不证明所有项目都必须采用同一种部署顺序。

### Google Cloud Mainframe Assessment Tool

Google Cloud 的 Mainframe Assessment Tool 能分析 COBOL、PL/I、JCL、Copybook 和数据库资产，建立程序与数据依赖，并提取嵌入代码的业务规则。其现代化流程把 reverse engineering 和 forward engineering 分开：先理解代码和业务规则，再形成 PRD、数据模型和目标实现。

Google 文档明确建议在生成现代应用之前提取并验证关键业务规则。工具可以将规则导出成 Gherkin 风格的可读场景；业务分析师和相关负责人可以审查并确认这些规则。Google 还提供 Dual Run，在切换前并行执行旧、新工作负载，验证数据一致性和功能等价。

参考：
- [Mainframe modernization overview](https://docs.cloud.google.com/docs/migration/overview/mainframe-modernization-overview)
- [Extract business rules](https://docs.cloud.google.com/mainframe-assessment-tool/docs/business-rules-extraction)
- [Mainframe application refactoring](https://docs.cloud.google.com/docs/migration/scenarios/mainframe-refactor)

对 legacy-to-new 的启示：
- 业务规则应可导出、可审核、可映射到行为场景。
- 规则提取需要结合程序依赖和数据资产，而非只读取孤立函数。
- 保真验证应覆盖业务结果和数据一致性，而不仅是目标语言编译。
- 当业务负责人不可获得时，必须明确保留当前行为的默认政策，不能假装模型已经获得业务确认。

### IBM watsonx Code Assistant for Z

IBM watsonx Code Assistant for Z 的 Understand 能力分析应用结构、程序关系和应用蓝图；Z Understand 还支持通过变量使用和代码追踪识别业务规则，并以自然语言描述。IBM 的应用发现实践也将关系分析和业务服务识别用于大型 COBOL 应用的分解和改造。

参考：
- [About watsonx Code Assistant for Z](https://www.ibm.com/docs/en/watsonx/watsonx-code-assistant-4z/2.x?topic=welcome-overview-watsonx-code-assistant-z)
- [Identifying business rules](https://www.ibm.com/docs/en/watsonx/watsonx-code-assistant-4z/2.x?topic=application-identifying-business-rules)
- [Solution architecture](https://www.ibm.com/docs/en/watsonx/watsonx-code-assistant-4z/1.x?topic=welcome-solution-architecture)

对 legacy-to-new 的启示：
- 业务规则分析应沿变量、调用和数据流追踪。
- 业务规则提取适合从一个业务功能和有限程序范围开始，再扩大到系统级。
- 工具可以帮助恢复知识，但不能仅凭自然语言描述就断言覆盖完整。

## 3. 标准与研究证据

### ISO/IEC/IEEE 29148：需求工程的信息项和追踪

[ISO/IEC/IEEE 29148:2018](https://www.iso.org/standard/72089.html) 规定系统和软件生命周期中的需求工程过程，以及这些过程产生的信息项及其内容。ISO 当前页面显示该版本在 2024 年重新确认，仍为现行标准。

该标准支持需求发现、分析、文档化、验证和管理，以及从需求来源到下游设计和实现的追踪。它支持结构化需求工件和追踪的必要性，但不规定本项目必须采用五个特定文件名。

### Business Process Archaeology / MARBLE

研究 [Business process archeology using MARBLE](https://doi.org/10.1016/j.infsof.2011.05.006) 指出，长期演进的遗留系统可能包含其它工件中不存在的业务知识。研究提出从遗留系统恢复业务流程的方法，并通过案例研究验证。后续 [MARBLE case studies](https://doi.org/10.1016/j.jss.2012.01.022) 讨论了多个工业现代化项目中的流程恢复实践。

这些研究直接支持一个关键判断：遗留系统不是纯技术负担，它也是组织业务知识的载体。现代化之前，需要先恢复这些知识。

### COBOL 业务规则恢复

Sneed 和 Verhoef 的 [From COBOL to Business Rules](https://doi.org/10.1007/978-3-030-26574-8_14) 讨论了一个约 640 万行 COBOL/IMS/DB2 汽车租赁系统的反向工程。先前自动转换和标准软件替换尝试未成功；后续方案选择基于现有代码恢复规格和处理规则，再用于重新实现。

2025 年 EASE 论文 [LLM Vs Rule-Based — The COBRAIN Tool](https://conf.researchr.org/details/ease-2025/ease-2025-research-papers/57/LLM-Vs-Rule-Based-A-Tool-and-Empirical-Study-on-Extracting-Business-Rules-from-COBO) 比较了 LLM 与规则方法提取 COBOL 业务规则的效果。研究报告的结果表明，LLM 可改善规则可读性和相对于规则基线的提取效果，但 recall 和人工 ground truth F1 仍存在明显缺口。

这意味着：
- LLM 适合提出业务规则候选和解释。
- 静态分析、数据流、编译器、运行时证据和测试仍然重要。
- 覆盖率、遗漏、冲突和未知必须成为显式工件。
- 模型输出不能被当成完整、已确认的业务需求。

### 保真重新实现

Sneed 和 Verhoef 的 [Re-implementing a legacy system](https://doi.org/10.1016/j.jss.2019.05.012) 将 re-implementation 作为自动转换与完全重新开发之间的一种路径：技术架构和代码可以更换，但功能架构和用例需要保持。这为“先恢复业务行为，再选择如何重实现”提供了研究依据。

## 4. 本项目的重要决策：现有生产行为默认就是保真需求基线

许多长期运行的遗留系统已经失去最初的业务分析师、系统设计者和开发者。历史文档可能不再可靠，而当前系统是组织仍然能够取得的最可靠业务事实。

在这种条件下，要求每条规则重新获得原业务负责人确认，实际不可执行，也会把现代化项目变成一次隐含的业务重新设计。

因此，legacy-to-new 采用以下默认判断：

**在保真翻新阶段，当前稳定生产系统所表现出的业务行为，被视为事实上的需求基线（de facto requirements）。**

这不是“旧系统没有缺陷”的断言，而是明确的风险政策：没有证据时，不推测新的业务意图，不主动改变既有结果。

证据按强度和性质区分：
- **runtime-observed**：在固定环境中由运行记录、受控测试或脱敏生产样例观察到的行为；
- **source-derived**：从源码控制流、数据流和程序结构恢复的行为，尚未证明该分支实际发生；
- **test-observed**：由现有测试明确表达的输入、输出和边界；
- **documented**：历史规格、操作手册和接口契约的记载；
- **inferred / unknown / conflict**：推断、未知和冲突，不得伪装为运行事实。

源码分支没有运行时证据时，仍需记录并默认保护其可观察语义；但不得将其描述成已经在生产中验证。历史文档与当前稳定生产行为冲突时，默认先保护当前行为并登记冲突。

不要求已离职的业务负责人重新确认每条历史规则。审核重点是证据来源、覆盖范围、场景和差异；项目 / 系统负责人、现代化架构师和 QA 可以审核保真基线。疑似缺陷先记录，不能在 1:1 翻新时顺手修复。任何偏离当前行为的改变都必须有明确证据或有权决策人批准。

## 5. 本项目的两阶段现代化策略：先翻新，再 re-platform

### Phase A：应用翻新与行为保真

目标是让系统在当前平台和运行边界内重新变得可维护、可构建、可测试、可运行。

本阶段可以包括代码整理、模块化、受限语言转换、技术债治理、构建工具链修复、测试补足和必要的最小运行时兼容调整。

本阶段不与整体 re-platform 合并，不同时进行：
- 从 Mainframe 到云的整体迁移；
- 数据库平台替换；
- 存储、消息平台或交易管理平台替换；
- 大规模接口协议和数据格式改变；
- 重新划分业务边界并改变业务流程；
- 一边重写业务实现、一边改变运行平台和部署拓扑。

保留现有平台不等于禁止必要的编译器或语言版本升级。若 Phase A 确实需要改变运行时或基础依赖，必须把这些变化限制在最小范围，单独列出风险和兼容验证；不能顺便把整个 re-platform 纳入同一交付。

Phase A 完成标准：
- 固定版本的旧系统和翻新版本有可复现的行为基线；
- 关键业务场景、数据变化和外部副作用通过新旧对照；
- 已知差异都有证据、原因和批准记录；
- 构建、部署、回滚和运维过程可重复；
- 翻新版本已经在目标生产运行边界内成功部署，并经过约定的稳定运行周期；
- 重要缺口和未覆盖行为被明确接受或列入后续工作。

### Phase B：独立 re-platform

只有 Phase A 的应用已经稳定、业务行为基线已经建立，才启动 re-platform 评估与实施。

Phase B 可以独立考虑 z/OS 到云或其他平台、数据库和数据存储迁移、网络和消息平台变化、文件交换和外部接口调整、容器化和调度器替换、高可用和灾备架构变化，以及经过批准的业务服务边界调整。

Phase B 必须以 Phase A 的稳定版本和行为基线作为输入，重新评估平台、数据和运行环境风险。旧平台与新平台之间可以采用 Dual Run、并行核对、金丝雀、分批切换和回滚等方法，但这些属于单独的迁移计划。

### 为什么不建议将两者合并

同时改变应用代码、运行时、数据平台、接口和部署环境，会让回归失败的原因难以隔离。出现差异时，很难判断它来自业务代码变化、语言语义、数据库行为、数据迁移、运行环境、调度或网络。

分阶段并不能消除迁移风险，但能缩小每次变化的变量集合，改善故障归因、行为比对和回滚边界。对缺少原始业务专家的系统，这种可诊断性尤其重要。

**该两阶段策略是本项目的风险控制默认值，不宣称是所有厂商或所有现代化场景的强制行业标准。** 若法规、安全或平台终止支持迫使两个阶段部分重叠，必须新增 ADR，证明无法分阶段的原因，并提供额外的并行验证、回滚和风险隔离措施。

## 6. 对 legacy-to-new 的增强建议

### 6.1 将业务理解实现为 AS-IS Behavior Baseline

五项强制 artifacts 保留，但需要在内容中区分当前行为、证据类型和处置政策。每个业务 Claim 应具有稳定 ID、业务功能 / 交易 / 作业范围、AS-IS 行为描述、行为证据类型和引用、来源版本及源代码位置、preserve-by-default / approved-change 等处置状态、对应场景和测试、缺口和审核记录。

不要要求每项观察到的行为都由已离职的业务负责人重新确认。审核人要确认的是分析是否忠实于证据、范围是否完整，以及是否存在未经批准的行为偏离。

### 6.2 建立 Behavior Baseline，而不只是业务规则文档

需要将业务场景转成可复现的行为测试：输入和前置条件、数据初始状态、输出和数据库前后状态、文件与消息等副作用、日期和精度边界、异常处理、重试、重启、幂等、补偿和恢复、批处理顺序和事务提交点。

没有测试的旧系统，应优先把现有生产观察、脱敏样例、历史报表和实际接口结果转化为 characterization / golden-master tests。不能为了填充测试而捏造预期值。

### 6.3 按业务功能而非源码文件分片

大系统应按 Estate → Domain → Business Function → Program / Transaction / Job / Data Object 组织：
- 一个业务功能可以跨多种语言、多程序、作业、表和消息；
- 一个程序可能服务多个业务功能；
- Traceability 必须支持多对多关系；
- 项目级汇总必须能追到模块和源码级证据。

### 6.4 管理现有行为与已批准例外

为每个行为差异建立独立条目：已知缺陷但暂时保留、已知缺陷并获准修复、法规或安全要求迫使改变、历史逻辑已经废弃、未观察到的源码分支、无法获得足够证据的行为。没有明确批准的差异都按保真处理，不能由 Agent 自行“优化”。

### 6.5 建立两组独立门禁

Phase A：业务反向工程 artifacts、AS-IS 行为基线、翻新计划审批、新旧行为对照、目标平台内稳定运行验收。

Phase B：新的 re-platform 目标与 ADR、平台 / 数据 / 网络 / 运行环境映射、双运行和一致性验证、独立切换和回滚审批。

Phase A 的批准不能自动授权 Phase B。

### 6.6 当前实现缺口

| 缺口 / 能力 | 当前实现状态 | 仍需增强的能力 |
|---|---|---|
| 业务反向工程 CLI | **已实现第一版**：`business` 命令调用结构化模型输出，生成五项 artifacts，并校验 Enhanced Markdown、来源路径和行号 | 从单次有限上下文提取升级为按 Business Function / shard 增量提取、归并和独立质疑 |
| 业务 artifacts 与 manifest | **已实现**：五项文件、`BUSINESS_ARTIFACTS.json`、分析输入指纹、源码文件 SHA-256 和 artifact SHA-256 | 增加 schema 版本迁移、跨分片稳定 ID 冲突检测及可增量更新 |
| 业务审核审批 | **已实现**：`approve business` 绑定 manifest 与五项 artifact 摘要；`assess`、`plan`、`transform` 核验审批及证据新鲜度 | 目前 actor 仍是 CLI 自报字符串；后续需宿主身份认证 / 授权，并将差异例外审批结构化 |
| 工作区迁移 | **已实现**：v2–v4 工作区显式 `migrate` 到 v5，新增业务、风险登记和 Advisor 检查，并使旧评估和计划失效 | 对未来 workflow/schema 变化建立可测试的逐版本迁移链 |
| 工作区并发与长任务 | **已实现单机版**：mutating CLI run lock、短事务锁、canonical workspace-state.json revision、task lease/PID/host/token、heartbeat、异常进程恢复；动态转换任务先注册再执行 | 当前锁依赖单机本地文件系统；多主机 / 共享文件系统需要数据库租约和 fencing token；应继续增加 kill -9、锁竞争和跨进程故障注入测试 |
| 风险与不确定性审计 | **已实现第一版**：RISK_REGISTER.json、UNCERTAINTY_REGISTER.json、稳定 ID、证据指纹、状态、处置理由、history、AUDIT_TRAIL.jsonl；critical/high 风险未处置会阻止业务审批 | 需要正式的 preservation exception / approved-change schema，并将每项行为偏离与业务 Claim、测试差异、授权人和有效范围绑定 |
| Advisor multiple-eyes review | **已实现 HTTP 接入**：business / assessment / plan / transform 使用独立 profile 并行审查；报告、输入 SHA-256、usage、findings、recommendation、confidence 和人工处置均持久化 | 仍需在部署环境提供 Advisor service、模型对策略和 host authorization；CLI actor 尚未接企业 IAM |
| 业务证据追踪 | **部分实现**：稳定业务 ID、Claim/Evidence、源码行号、文件级映射、unmapped / unknown 清单 | 补足多对多程序 / 数据表 / 字段 / SQL / API / JCL / Job / 测试 / 运行证据映射，支持跨 shard 合并 |
| 业务分析覆盖 | **部分实现且明确标记 partial**：manifest 记录源码摘录、AST、实体图、语义证据覆盖；不完整时任务为 partial，评估强制 preliminary | 当前单次模型请求仍受上下文和记录数上限约束；需要真正的 shard 级分析、合并、全量覆盖核算与缺口回扫 |
| 业务行为测试 | **尚未实现**：目前生成 `BUSINESS_SCENARIOS.md`，没有从场景生成可执行特征测试 | 将场景映射到 characterization / golden-master / differential tests，保存输入、数据前后状态和副作用 |
| 业务知识流失策略 | **已写入 ADR / AGENTS / Skill / Prompt**：当前稳定生产行为作为默认保真基线，原业务专家不在场不阻断工作 | 将 preserve-by-default 与 approved-change 例外做成机器可验证的差异登记和审批对象 |
| 两阶段工作流 | **已写入 ADR-0011、架构文档和 Skill**：Phase A 先翻新稳定，Phase B 再独立 re-platform | 当前还是文档 / Skill 约束，CLI 尚未将 Phase A / Phase B 建成独立计划对象和执行门禁 |
| 生产行为基线 | **尚未实现完整采集**：现有 BASELINE 模板和行为场景还未接上生产 / 脱敏运行证据 | 采集固定环境的脱敏运行样例、数据库前后状态、文件 / 消息副作用、批处理重跑和恢复行为 |
| 证据新鲜度 | **部分实现**：业务 manifest 对扫描文件做内容 SHA-256；输入 artifact 与五项业务文件都有摘要；旧审批会失效 | discovery 全局快照仍有 mtime / size 机制，后续应统一为内容指纹和稳定 source revision |
| 1:1 转换能力 | **仍为受限试点**：COBOL 平面 01 级数据记录到 Java record，C++ class / struct 数据成员到 Java/Python | 扩展控制流、调用、异常、事务、批处理语义和目标运行时适配，逐项建立等价证据 |
| Re-platform 能力 | **尚未实现为独立执行工作流**：目前有两阶段原则和迁移建议 | 单独处理数据、接口、批处理、平台双运行、一致性核对、切换、回滚和稳定运行验收 |

### 已实现的强制门禁

- 工作流 v5 将风险登记、不确定性登记和 Advisor 多视角审查设为业务、评估和计划阶段的必需产物 / 检查项。
- 现有 v2–v4 工作区必须显式运行 `migrate` 升级到当前 v5；迁移使旧评估和计划审批失效。
- `business` 生成五项业务文件和 manifest；无效 DSL、越界路径或行号、源内容变化会阻止产物通过验证。
- `approve business` 对 manifest 和五项业务文件做摘要绑定。
- `assess`、`plan`、`transform` 都要求业务 artifacts 完整且审批新鲜。
- 业务来源证据或静态分析输入变化后，相关业务产物、评估和计划会失效。
- 业务分析上下文或静态证据抽样时，manifest / task 会标记 partial；最终评估被强制为 preliminary。
- 写入型 CLI 通过本机 run lock 串行化；任务 lease 与 heartbeat 支持同机异常进程恢复，但不能当成分布式锁。
- business 生成风险和不确定性登记；critical/high 风险必须显式处置，人工决策与 Advisor 报告绑定 SHA-256。
- business / assessment / plan / transform 执行多视角 Advisor 审查；未完成、不可用、非 accept、关键 findings、保留问题或截断上下文均要求人工处置。

## 7. 后续实现顺序

1. 将当前单次业务抽取升级为真正的 shard / Business Function 级提取、跨分片合并、去重、独立质疑和覆盖回扫。
2. 实现可执行 Behavior Baseline：场景到特征测试、输入输出、数据库状态、文件 / 消息副作用以及重试 / 恢复验证。
3. 将 preserve-by-default / approved-change 例外登记做成独立 schema 和人工审批对象，避免仅存在于 Markdown 文字中。
4. 将 Phase A / Phase B 实现为独立计划和门禁；Phase A 稳定验收之前不生成可执行 Phase B 计划。
5. 完善 C++ / COBOL 程序控制流、调用与数据语义转换，逐步超出当前数据结构试点。
6. Phase A 在现有运行边界内稳定后，再构建独立 re-platform 工作流。

## 8. 参考资料

1. AWS Transform, [Transformation of mainframe applications](https://docs.aws.amazon.com/transform/latest/userguide/transform-app-mainframe-workflow.html).
2. AWS Transform, [Supported languages for business rules extraction](https://docs.aws.amazon.com/transform/latest/userguide/transform-app-mainframe-reimagine-supported.html).
3. Google Cloud, [Mainframe modernization overview](https://docs.cloud.google.com/docs/migration/overview/mainframe-modernization-overview).
4. Google Cloud, [Extract business rules](https://docs.cloud.google.com/mainframe-assessment-tool/docs/business-rules-extraction).
5. Google Cloud, [Mainframe application refactoring](https://docs.cloud.google.com/docs/migration/scenarios/mainframe-refactor).
6. IBM, [Identifying business rules](https://www.ibm.com/docs/en/watsonx/watsonx-code-assistant-4z/2.x?topic=application-identifying-business-rules).
7. ISO, [ISO/IEC/IEEE 29148:2018](https://www.iso.org/standard/72089.html).
8. [Business process archeology using MARBLE](https://doi.org/10.1016/j.infsof.2011.05.006), Information and Software Technology, 2011.
9. [A family of case studies on business process mining using MARBLE](https://doi.org/10.1016/j.jss.2012.01.022), Journal of Systems and Software, 2012.
10. Sneed & Verhoef, [Re-implementing a legacy system](https://doi.org/10.1016/j.jss.2019.05.012), Journal of Systems and Software, 2019.
11. Sneed & Verhoef, [From COBOL to Business Rules](https://doi.org/10.1007/978-3-030-26574-8_14), Springer, 2020.
12. Chiranjeevi B. S. & Chimalakonda, [LLM Vs Rule-Based — The COBRAIN Tool](https://conf.researchr.org/details/ease-2025/ease-2025-research-papers/57/LLM-Vs-Rule-Based-A-Tool-and-Empirical-Study-on-Extracting-Business-Rules-from-COBO), EASE 2025.


### 并发和 Advisor 的实现边界

当前工作区采用 single-writer command 模型：同一仓库的一次写入型 CLI 命令持有 run.lock，状态提交使用独立的短事务锁。评估与计划内部仍可以用 maxParallelAgents 并发启动独立 Specialist；每个 Specialist 只获得其职责所需的证据，最终由协调器汇总并写入。不要通过同时启动多个 CLI 来并行处理同一个工作区。

workspace-state.json 是 canonical context + task 快照，revision 单调递增；context.json / tasks.json 仅为兼容镜像。任务 lease 包含 token、PID、host、attempt、heartbeat 和 expiry。发现同机执行进程已退出后可以恢复；对其他主机的 lease 保守阻断。本实现不是 NFS / 共享文件系统 / 多主机锁服务。

Advisor 使用 @saga/advisor-service 的 /v1/consult，每个高影响阶段并发调用三个独立 profile。输入先脱敏、限制长度并绑定 SHA-256。auto 是默认模式；服务没有配置时写入 unavailable 报告而不是伪装为通过；required 在任一视角不可用时阻断；off 仍写入 disabled 报告并显式经过人工例外处置。风险、不确定性或业务材料变化后，旧 Advisor 报告失效，可执行 review advisor <stage> 重新审查。Advisor accept 不替代人工阶段审批。
