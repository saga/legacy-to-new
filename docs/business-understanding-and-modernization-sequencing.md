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

| 缺口 | 当前状态 | 应增强的能力 |
|---|---|---|
| 业务反向工程 CLI | 工作流 Skill 已定义，但 CLI 没有可运行的业务分析命令 | 结构化生成五项 artifacts，并验证 Markdown / JSON Contract |
| 业务 artifacts 模板和登记 | 初始化主要生成 INTENT、PREFLIGHT、BASELINE 和技术证据 | 生成五项业务文件、manifest、来源版本及输入指纹 |
| 业务审核审批 | approve 目前只处理 preflight、assessment、plan | 增加五项 artifacts 的整体审批，审核绑定各文件 digest |
| 业务证据追踪 | 有 Claim/Evidence IR，但没有端到端关联 discovery、AST、图、数据和测试 | 稳定 Business ID、多对多关系、未映射代码和无实现证据业务项 |
| 业务行为测试 | 场景文档和差分测试尚未形成完整可运行闭环 | 由 BUSINESS_SCENARIOS 生成可执行测试规格，保存输入输出和副作用证据 |
| 业务知识流失策略 | 目前偏重业务负责人确认关键 Claim | 以当前生产行为作为默认保真基线，由项目 / 系统负责人审核证据和例外 |
| 两阶段工作流 | 路径比较可能把 re-platform 与代码改造放进同一个计划 | Phase A 翻新与 Phase B re-platform 分开审批、单独建立计划 |
| 生产行为基线 | 当前基线能力仍禁用，且不只是测试结果 | 采集脱敏运行样例、数据状态、文件 / 消息副作用和批处理行为 |
| 证据新鲜度 | discovery 主要依赖文件大小和 mtime，不是完整内容哈希 | 对源码和业务 artifacts 引入内容哈希、固定 revision 和下游审批失效 |
| 覆盖完整性 | 上下文摘录和模型输入有限 | 按分片增量分析，记录 omitted / unsupported / unmapped，禁止将抽样描述为全量 |
| 1:1 转换能力 | 当前仍是受限数据记录转换试点 | 扩展控制流、调用、异常、数据语义和目标语言运行时适配，逐项建立等价证据 |
| Re-platform 能力 | 目前主要是路线建议，不是独立迁移工作流 | 单独处理数据、接口、批处理、并行运行、切换和回滚 |

优先级最高的是业务反向工程 CLI、artifact 完整性验证、业务审批和 assess / plan / transform 执行门禁。两阶段流程和行为基线是其上层产品约束。

## 7. 建议的执行顺序

1. 固化 ADR-0010 与 ADR-0011 的业务理解和两阶段决策。
2. 实现业务反向工程命令、五项 artifacts、manifest 和摘要校验。
3. 让业务审批绑定五项文件的内容哈希，并在来源变化时使下游评估和计划失效。
4. 将 AS-IS 行为保护规则加入业务分析、评估、计划和转换 Skill。
5. 建立行为场景到特征测试和差分验证的映射。
6. 先在一个有界模块完成 Phase A，证明工作流与验收契约。
7. Phase A 已稳定后，才另行研究和启动 re-platform 能力。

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
