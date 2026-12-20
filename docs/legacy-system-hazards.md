# 遗留系统常见风险与证据化审计方法

## 1. 遗留问题不只是“代码太旧”

遗留系统最危险的地方，通常不是语法或框架年代，而是系统已经形成一套未被完整记录的运行契约。业务规则可能藏在宏、部署参数、JCL、数据库触发器、外部调度器、文件格式或人工操作里。维护多年以后，源码、注释、设计文档、构建方式和生产行为可能分别代表不同时间点。

以下问题应作为现代化前的检查清单。并不是每项都能从仓库静态证明。

## 2. 典型风险分类

| 风险类别 | 常见表现 | 为什么容易被忽略 | 主要证据 |
|---|---|---|---|
| Dead code / dead module | 无调用函数、孤立模块、废弃分支、旧实现仍保留 | 函数指针、宏、反射、插件注册、链接脚本、JCL、外部调度器可能形成动态入口 | 完整构建矩阵、编译器引用、链接符号、调度清单、运行覆盖 |
| 条件编译与配置分支 | C/C++ `#if`、`#ifdef`、Feature flag、客户专属宏 | 仓库里的某一个配置不代表所有客户、平台和发行版本 | compile_commands、构建流水线、配置中心、部署清单、预处理结果 |
| Comment / document drift | 注释说 A，代码做 B；设计图和接口文档落后；旧 API 名称仍被引用 | 文档可能比源码晚，也可能源代码本身是错误实现 | 源码行、提交历史、测试、生产观察、文档所有者确认 |
| 隐式/动态依赖 | 运行时加载、反射、回调、函数指针、DLL/SO、汇编、存储过程 | 静态 import/call 图看不到全部绑定关系 | 编译器/LSP、链接器 map、插件注册、运行时 trace、部署配置 |
| 架构腐化 | 循环依赖、跨层调用、共享全局状态、God module、高扇入/扇出 | 单个模块看起来合理，跨模块变更才暴露耦合 | 依赖图、变更共现、代码所有权、运行时调用图 |
| 重复业务逻辑 | 多个程序复制同一规则，但舍入、边界或默认值已分叉 | 文件相似度无法证明业务语义相同 | Claim/Evidence、规则对照、同输入差异测试、数据样例 |
| 共享数据与隐式契约 | 多个程序直接读写同一表/文件；触发器暗中改值；字段含义不一致 | 数据库变成没有显式 API 的共享集成层 | DB catalog、权限、SQL/Copybook、触发器、运行时审计、数据所有者 |
| 批处理和时间耦合 | Job 顺序、文件到达、日终窗口、重启点、补跑规则、人工介入 | 单个 Job 看起来独立，整条批链才体现真实业务过程 | Scheduler/JCL、作业依赖、操作手册、历史运行轨迹、重启演练 |
| 错误处理和事务语义 | 隐藏异常、吞错、部分提交、重试重复入账、补偿不完整 | 代码路径存在不代表故障时的副作用顺序已被理解 | 事务日志、失败注入、重试/幂等测试、账务对账 |
| 数据语义漂移 | 精度、舍入、溢出、EBCDIC/ASCII、定长字段、空值、时区、排序规则 | 技术上“成功转换”不代表结果相同 | 数据字典、Copybook/PIC、数据库定义、真实边界样例、差异测试 |
| 构建/环境/依赖漂移 | 不同编译选项、手工步骤、旧编译器、运行库 EOL、隐式依赖 | 开发机能构建不代表生产构建可重现 | Build manifest、CI 日志、SBOM、工具链版本、镜像和制品哈希 |
| 安全与供应链风险 | 过时组件、弱加密、硬编码权限、遗留认证、过宽 DB 账号 | 系统长期稳定运行容易让已知风险被习惯化 | 组件清单、漏洞情报、权限审计、配置扫描、威胁建模 |
| 可观测性缺失 | 无业务级指标、日志无法关联 Job/交易、缺少失败样例 | 运行正常时看不出来，故障时只能靠经验猜测 | Trace/Log/Metrics、批次控制表、审计日志、事故记录 |
| 运维知识流失 | 只有少数人知道补跑、回滚、对账、紧急处理 | 操作知识散落在脚本、工单和个人经验中 | Runbook、事故记录、值班交接、恢复演练、责任人确认 |

架构腐化、模块依赖和技术债不是只靠“代码质量分数”就能确定。SEI 的案例研究指出，模块间隐式依赖、循环关系、接口不稳定等结构问题，可能要结合变更历史和架构关系才能识别。遗留系统评估也应把用户手册、系统文档、接口协议、外部依赖、数据字典、构建脚本和未记录特性一起纳入检查。

## 3. Dead code：不能用“没找到调用点”下结论

### 3.1 需要区分的状态

- `unreferenced-candidate`：当前可见的静态引用分析没有找到调用点。
- `configuration-dependent`：是否编译取决于宏、编译选项或 feature 配置。
- `disabled-in-observed-build`：在某一个明确的构建配置下被预处理器排除。
- `runtime-not-observed`：在给定观察窗口和覆盖范围内没有观察到执行。
- `confirmed-dead`：只有在构建矩阵、动态绑定、调度/部署入口和足够的运行覆盖都核验后，才允许由授权人员给出这个结论。

这些状态不可互换。特别是 `runtime-not-observed` 不等于 `confirmed-dead`。

### 3.2 为什么宏和配置尤其棘手

例如，代码可能由 `-DPRODUCT_A`、`-DREGION_JP`、Debug/Release、客户配置或编译器内置宏决定是否进入二进制。仓库里只有一份源文件，并不表示只有一套行为。

`compile_commands.json` 可以提供已收集的翻译单元和编译参数，但它不一定覆盖所有历史发行版、客户构建和生产平台。构建矩阵必须从 CI、发布流程和部署配置补齐。单个 compile database 的结论必须限定在它实际包含的配置内。

### 3.3 删除门槛

删除候选代码之前至少核验：

1. 所有仍受支持的平台、客户配置、编译宏和发行分支。
2. 编译器引用、链接器 map、导出符号、函数指针、回调、反射和插件注册。
3. 外部调度器、JCL、脚本、数据库存储过程、消息订阅及跨仓库调用。
4. 足够长的生产/试点观察窗口和业务周期覆盖，包括月末、年末、闰年、灾备和补跑。
5. 数据/文件/消息副作用与回滚方式，并保存删除前的行为基线。

上述条件不能完成时，保留代码、将其标为候选并记录未知项，通常比直接删除安全。

## 4. Comment / document drift：不默认文档错，也不默认代码对

应按证据时间和可靠性核对，而不是简单地“注释永远服从代码”。

- 注释/文档落后于已验证的当前行为：先标记为文档漂移，更新说明需要引用代码和行为证据。
- 当前代码与稳定生产行为不同：可能是生产配置、运行时数据、存储过程或外部组件造成的差异。不能仅凭源码覆盖生产行为基线。
- 代码和文档都无法解释观察结果：标为 conflict / unknown，继续采集证据。
- 只有旧文档说明、没有当前执行证据：可以作为历史线索，不能作为当前行为真值。

文档检查可以先自动处理失效链接、代码格式引用的符号缺失、过期 TODO/FIXME 和版本/接口引用；Business 反向工程也会对实际提供给模型的源码摘录、注释和文档做定性对照，并要求双方路径/行号；但这不是对全仓库自然语言语义的形式化证明，结果仍需 Advisor 和人工结合测试/运行观察确认。

## 5. legacy-to-new 的证据分层

本项目把“能看到什么”分成不同证据等级：

| 证据 | 能说明什么 | 不能说明什么 |
|---|---|---|
| Inventory / AST | 文件、语法结构、定义和语法调用点 | 完整可达性、生产执行、动态绑定 |
| Entity / Semantic Graph | 静态关系和导入的编译器/LSP/运行时关系 | 未采集关系不存在 |
| compile_commands | 被收集的翻译单元和编译参数 | 所有历史/客户/生产构建都已覆盖 |
| Business Claim + Evidence | 当前业务理解、来源和未知项 | 模型输出自动成为事实或审批 |
| Runtime / Test observation | 在固定版本、环境和观察窗口内发生的行为 | 观察窗口外没有其他行为 |
| Behavior baseline comparison | 固定输入下导入结果的差异 | 未采集的数据、副作用和时间语义等价 |

每个自动发现项均保存稳定 ID、证据路径/行号、规则、严重性、置信度、建议验证和 `preserve-until-verified` 处置。当前分析不具备授权删除源代码或修改业务行为的能力。

## 6. 当前实现覆盖范围

执行 `business` 时，在模型反向工程之前自动生成：

- `LEGACY_HAZARDS.json`：机器可读审计报告。
- `LEGACY_HAZARDS.md`：供架构师和审核人查看的报告。

当前静态规则覆盖：

- C/C++ 字面值关闭分支、互斥嵌套宏分支、被当前 compile profile 排除的分支和依赖未知构建宏的分支。
- `compile_commands.json` 中收集到的 per-file 编译宏（`-D` / `-U`、MSVC `/D` / `/U`）。
- 有限范围内未发现引用的 C/C++ `static` 函数候选，以及无静态导入方、非已知入口模块候选。
- 文档本地失效链接、代码格式引用但源码中找不到的标识符、TODO/FIXME/XXX/HACK/DEPRECATED 标记；Business 模型对所提供源码摘录与注释/文档执行定性一致性核对，差异进入 BUSINESS_GAPS 和不确定性登记。
- 完全相同的源码文件、语义依赖图高连接度节点、多个程序访问的共享表。
- 静态扫描/AST 覆盖缺口。

报告与 discovery、AST、EntityGraph、SemanticGraph 以及源码文件内容绑定 SHA-256。Business manifest 也记录 legacy hazard 报告指纹；审批时重新校验。遗留风险发现会自动进入 `RISK_REGISTER.json` 和 `UNCERTAINTY_REGISTER.json`，证据变化会使旧处置重新打开。

当前实现**没有**证明函数或模块死亡，没有自动理解自然语言文档与代码的语义矛盾，也没有自动采集全部构建矩阵、生产运行轨迹、外部调度器、存储过程、交易副作用、EOL/漏洞情报。它将这些缺口保留为待验证项，不伪造“已完成”。

## 7. 后续扩展顺序

1. 为 GCC/Clang/MSVC 和 COBOL 编译配置导入多 profile 构建矩阵；对每个翻译单元保存预处理条件与构建指纹。
2. 导入 linker map、符号表、跨仓库引用、插件注册和外部 Job/Scheduler 清单，建立更可靠的可达性证据。
3. 使用 Git 历史生成变更共现/模块耦合证据；把“从未改动”与“未被执行”分开。
4. 将文档/注释的语义差异作为独立 Advisor review 输入，要求逐条引用代码范围、测试和运行证据。
5. 针对数据库、批处理、文件、消息和交易定义可重放的 characterization / differential test adapters。
6. 导入 SBOM、组件版本、漏洞和 EOL 情报；此类时效信息不从代码注释推断。

## 参考资料

- [CMU/SEI：A Survey of Legacy System Modernization Approaches](https://www.sei.cmu.edu/library/a-survey-of-legacy-system-modernization-approaches/)
- [CMU/SEI：A Case Study in Locating the Architectural Roots of Technical Debt](https://www.sei.cmu.edu/blog/a-case-study-in-locating-the-architectural-roots-of-technical-debt/)
- [CMU/SEI：A Four-Pillar Framework for Complex System Modernization](https://www.sei.cmu.edu/blog/a-four-pillar-framework-for-complex-system-modernization/)
- [OWASP Component Analysis](https://community.owasp.org/Component_Analysis)
- [OWASP Top 10:2025 — Software Supply Chain Failures](https://top10.owasp.org/2025/A03_2025-Software_Supply_Chain_Failures/)
- [OWASP Software Component Verification Standard — Inventory](https://scvs.owasp.org/scvs/v1-inventory/)
- [CMU/SEI：Information Technology Systems Modernization](https://sei.cmu.edu/blog/information-technology-systems-modernization/)（死代码、死表、死字段、重复属性、克隆代码和实时流量）
- [CMU/SEI：Missed Architectural Dependencies](https://sei.cmu.edu/library/missed-architectural-dependencies-the-elephant-in-the-room/)（不同架构视图之间遗漏的依赖）
- [CMU/SEI：Congressional Report on Software Technical Debt](https://insights.sei.cmu.edu/documents/5806/Congressional_Report_Sect835_Tech_Debt_CMU-SEI-2023-TR-003.pdf)（技术债分类、聚类和静态工具误报噪声）
