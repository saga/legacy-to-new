# Legacy-to-new：静态分析、代码知识图谱与低成本语义预分析 Action List

- 基准分支：`main`
- 基准提交：本轮以 `main` 最新提交为审计基准；本 Action List 持续更新，不再固定到旧基准 SHA。
- 建立日期：2026-12-20
- 目标：在任何高成本 LLM 业务分析之前，尽可能通过确定性分析建立可追踪的代码事实与关系；仅将静态分析无法解决的语义问题交给低成本模型；强模型处理跨模块业务理解和高风险决策。
- 实现约束：**不依赖 Graphify 运行时、包或服务**。研究其公开实现所采用的 AST、关系图、索引和检索方法，在本项目内部实现等价能力；复用现有 Tree-sitter、SQLGlot 和 Clang 语义 builder，不为追随工具而推倒重写。复用代码时遵守原项目许可证并保留必要归属。
- 统一图边界：`code-evidence-graph.json` 是工作区根目录唯一持久化关系图；EntityGraph 只在内存构建，分片缓存保存在 `shards/<id>/entities.json` 并在使用前校验；根目录不写 `entities.json`。SemanticGraph 仅在内存构建，结果并入统一图的 `semantic` 区域。

## 状态定义

- [x] **Done**：代码已实现，并有针对性测试或可验证运行证据。
- [~] **Partial**：已有部分实现，但覆盖、集成、规模或正确性仍有明确缺口。
- [ ] **Open**：尚未实现，或只有设计/文档，没有可执行代码证据。
- [!] **Blocked**：依赖外部环境、数据或权限；当前无法完成验证。

不能仅因 README、ADR 或架构图写有某能力就标记 Done。每个 Done 必须有代码入口、测试或真实运行产物。

## A. 现状基线核对

- [x] A-01 文件清点、排除项、截断与覆盖信息：Scanner 已实现。
- [x] A-02 分片 AST、缓存指纹、checkpoint 和失败 drain：Shard / Tree-sitter 已实现。
- [~] A-03 AST 解析文件、符号、导入和语法调用点：已实现；EntityGraph 进一步对有限范围进行保守绑定，但不等于编译器/语言服务器确认的完整调用图。
- [x] A-04 EntityGraph：已实现文件、符号、包/外部引用、contains/imports/depends_on/calls 关系及别名索引；只作为内存中间图，分片缓存按片保存，统一查询和下游持久化由 CodeEvidenceGraph 承担。
- [~] A-05 SemanticGraph builder：已有 COBOL/JCL、SQL、编译器/LSP/运行时等证据导入能力；SemanticGraph 仅在内存构建，`semantic` 命令将全部补充信息写入 CodeEvidenceGraph 的 `semantic` 区域。外部证据覆盖仍受导入数据和源码 revision 限制。
- [x] A-06 Legacy Hazard Audit：business 在模型业务反向工程之前执行；已有宏条件、有限 dead-code/dead-module 候选、文档结构漂移、TODO/FIXME、重复源码、高耦合、共享表和覆盖缺口检查。
- [~] A-07 风险候选与证据治理：已有稳定 ID、证据位置、置信度、保留策略和风险登记；但动态可达性、全构建矩阵和生产行为仍不完整。
- [~] A-08 Business Function 规划使用预建图/路径索引，且按函数范围查询局部证据；但模型上下文仍有采样预算，不能等同全仓库语义覆盖。
- [x] A-09 Business Function 单元缓存、输入指纹、逐单元 checkpoint 和有界批量请求：已实现。
- [x] A-10 Advisor 分批、覆盖记录和跨批综合：已实现；其输入是已构造的审查材料，不等于独立构建完整代码知识图谱。

## B. 统一代码证据图（Graphify 方法的项目内实现）

- [x] B-01 已完成 CodeEvidenceGraph 统一查询契约和首批下游消费者迁移；EntityGraph / SemanticGraph 保留为内部构建模型，不再分别作为下游关系输入。
- [~] B-02 已统一 repository/file/symbol/package/external/service/table/database/file_resource/queue/job/program/copybook 等节点类型；module/type/function/variable/column/API 的独立节点提取仍未实现。
- [~] B-03 已统一 contains/references/calls/imports/depends_on/inherits/implements/reads_data/writes_data/publishes/subscribes/schedules/triggers 等关系类型；defines/data-flow/controls/configured-by 尚缺可靠提取器。
- [x] B-04 CodeEvidenceGraph 为节点/边保存原始来源 record ID、解析器/证据类型、路径/行号、resolver、revision、置信度及 EXTRACTED/RESOLVED/INFERRED/RUNTIME_OBSERVED/UNKNOWN 分类；unresolved/ambiguous 保留原始候选和 UNKNOWN 状态。源码 revision/hash 的完整绑定和运行时观察窗口元数据仍待补齐。
- [~] B-05 已提供邻居遍历、最短有界路径和入向影响范围查询；查询有 maxDepth/maxNodes/maxEdges/maxVisitedNodes/maxVisitedEdges/maxPaths 预算，返回 truncated 与访问计数，避免高扇出图无界展开。模块级子图、持久化查询索引和真实大图性能验证仍待补齐。
- [~] B-06 已实现同文件、词法作用域兼容且唯一的保守 call binding；直接导入文件中的唯一同名顶层符号标记 inferred；多候选标记 ambiguous 并携带候选 ID；无法确定的保留 unresolved。重载声明现在按源码位置保留独立节点，不再同限定名覆盖；调用仍保留 ambiguous，未实现基于参数类型的重载选择。已支持 C/C++ 双引号 include 本地文件解析，Copybook 唯一名称匹配仍为 inferred。尚未实现导入 alias/export 可见性绑定、namespace / template / macro、函数指针、虚派发、动态注册和外部入口；当前不是完整语言级调用图。
- [~] B-07 已为 COBOL 增加 01/02–49/77/78/88 数据声明节点与 contains 层级；对同文件唯一声明的简单 MOVE/COMPUTE/ADD/SUBTRACT/MULTIPLY/DIVIDE 和简单 IF/EVALUATE 条件生成字段级 reads_data/writes_data/data_flow 候选，边携带操作行，置信度不高于 medium；未声明/重名字段进入 unresolved。尚未实现 COPY 展开/REPLACING、qualified names/alias、REDEFINES/OCCURS DEPENDING ON、复杂/多行表达式、参数/返回值传播、SQL column lineage、跨段落/跨程序传播及消息/文件端到端 lineage。
- [x] B-08 已生成稳定排序、schema version 固定的 `.legacy-modernization/code-evidence-graph.json`，作为唯一持久化关系图，导出邻居/路径/影响范围查询 API，并提供 `graph neighbors|impact|path` CLI 查询命令。
- [~] B-09 分片缓存持久化并复用每个 shard 的 AST/EntityGraph。现已拆分 AST/parser、EntityGraph builder、repository resolution 三种 fingerprint；builder 规则变更需同步 bump `ENTITY_GRAPH_FINGERPRINT_BASE`。源码或 AST 解析规则变化才重解析 AST；图规则或全仓库路径清单变化时复用 AST、刷新 EntityGraph 与 checkpoint。已覆盖新增跨分片 import 目标、graph builder 版本变化的回归测试。仍未做到单文件级关系增量与模块边界变化下的最小重分片。
- [~] B-10 已按 shard 持久化 AST 与 EntityGraph，并在运行时合并缓存图；根目录只写统一 CodeEvidenceGraph，不再落盘全局 EntityGraph。最终统一图仍在内存构建后整体写盘，尚未达到百万级节点/千万级边的流式查询与持久化验收。
- [x] B-11 当前 package.json 无 Graphify 依赖，代码不调用其 CLI/服务；本项目实现为内部代码，不复制 Graphify 源文件。第三方镜像和内部参考资料已在 `docs/third-party-notices.md` 记录来源、固定版本和适用许可。

## C. 确定性前置分析与遗留风险考古

- [~] C-01 Dead code / dead module：已有有限范围静态候选；补充导出符号、链接器 map、构建入口、插件注册、函数指针、反射、JCL/调度器、跨仓库和运行时入口证据。
- [~] C-02 条件编译：已有 compile_commands 宏候选；补充多 profile/平台/客户构建矩阵与预处理结果。单一 compile_commands 不得代表所有生产配置。
- [ ] C-03 控制流与路径条件：提取分支、循环、异常/返回路径、状态转换和关键条件；对不可判定表达式标记 unknown，不强行求值。
- [ ] C-04 变量/字段级数据流：追踪输入、转换、计算、持久化和输出；尤其处理 COBOL PIC/USAGE、REDEFINES、88-level、packed decimal、EBCDIC 和 SQL 字段映射。
- [~] C-05 文档漂移：已有链接/符号结构检查和模型对已提供摘录的定性核对；扩展为独立的全量文档索引与逐项 source/doc 双边证据，不将正则检查称为语义验证。
- [~] C-06 SQL/数据存储：已有 SQLGlot/语义证据入口；补齐表/列级 lineage、存储过程、触发器、动态 SQL、权限和跨程序读写聚合。
- [ ] C-07 重复业务规则候选：从控制流、表达式、字段读写和常量组合产生候选；相似代码只能作为候选，需保留差异和来源。
- [ ] C-08 架构耦合分析：模块依赖环、扇入/扇出、变更共现、共享状态、跨层调用和数据耦合；区分结构事实与风险判断。
- [ ] C-09 运行时证据接入：导入脱敏 OpenTelemetry/trace、批处理调度、数据库审计、消息和文件事件；把观察窗口与覆盖范围作为证据属性。
- [x] C-10 已新增统一 `coverage-ledger.json`、`coverage <repo>` 与 `coverage <repo> --files` CLI：记录 inventory、排除/截断原因、逐文件 parsed/syntax_error/parser_error/not_analyzed/unparsed_source/not_ast_source 状态、语言/扩展名统计、统一图节点/关系/resolution 计数及 semantic 区域 coverage/gap list；semantic 命令更新同一账本。模块级/符号级/运行时观察窗口、所有业务报告引用同一 manifest 仍待补齐。

## D. Haiku 语义预分析与模型路由

- [~] D-01 已建立确定性语义候选队列，收集 unresolved、ambiguous、inferred、语法调用和 unknown 节点；ambiguous 候选节点 ID 会一并进入 evidence packet。模块归属、业务规则分类、重复规则语义、文档/代码冲突仍待扩展。
- [x] D-02 已为候选构建有界 evidence packet，包含局部节点/关系、来源行号、脱敏源码片段和未知项；单包 12k 字符、队列 1.5M 字符上限，并批量送入 economy pre-analysis；尚未纳入完整静态规则报告。
- [x] D-03 已将 `semantic.pre-analysis` 路由到独立 `economy` profile，可通过 `COPILOT_MODEL_ECONOMY` / `TENCENT_MODEL_ECONOMY` 或 `agent-routing.json` 指定 Haiku/Luna 等低成本模型；使用严格 Zod schema 批量分类候选。
- [~] D-04 pre-analysis 输出已校验 nodeId/edgeId/source path+line 必须来自对应 packet；非法引用降级为 failed，不写入缓存。Business Artifact Manifest 已绑定 pre-analysis artifact digest；跨 packet 结果和业务 Claim 引用校验仍待完善。
- [~] D-05 每个 packet 已计算 `requiresStrongReview`；unsupported/ambiguous/conflict/unknown、非 high 置信度和失败项会进入升级候选，并以压缩摘要交给 Business Advisor。跳过项保留 pending，不会全部升级。尚未实现独立 strong-model 二次判断和跨模块风险聚合。
- [~] D-06 已按 packet 内容 hash + prompt version + provider/model 建立持久缓存；重复执行跳过命中 packet。缓存清理策略、跨版本迁移和并发 lease 仍待补齐。
- [~] D-07 单批模型失败、schema/引用校验失败时记录 failed/unknown，不阻断 business 流程；当前批次内其它 packet 仍独立记录。
- [~] D-08 pre-analysis prompt 明确只做静态候选分类，不复述 AST、不重做静态检查、不确认生产事实；Business synthesis 仅压缩有精确引用的 high-confidence supported 调用摘要，原始图 artifact 保留。强模型升级策略仍待实现。
- [~] D-09 `SEMANTIC_PREANALYSIS_ENABLED=false` 可禁用；未配置显式 economy model 时默认跳过，不阻断业务流程并保留静态候选。每个 skipped packet 记录原因；项目级配置文件开关待补。

### Economy model 配置

默认不会擅自调用与 Business 主模型相同的模型。需要显式指定 economy model 后，Business 阶段才会运行语义预分析：

```bash
# 使用 Copilot provider 支持的 Haiku / 低成本模型 ID
COPILOT_MODEL_ECONOMY=<model-id>

# 或使用 Tencent provider 支持的低成本模型 ID
TENCENT_MODEL_ECONOMY=<model-id>

# 显式禁用
SEMANTIC_PREANALYSIS_ENABLED=false
```

也可以在 `.legacy-modernization/agent-routing.json` 的 `profiles.economy` 中指定 provider/model。模型 ID 由当前 provider 支持情况决定；不在代码中硬编码某个 Haiku/Luna 版本。

## F. SpannerCG 方法吸收（2026-12-23）

- [x] F-01 Repository Census 已在现有 Scanner 上增加 source / test / fixture / generated / configuration / resource / legacy-artifact / unknown 角色分类；仅 Fixture 和生成代码提供排除建议，不自动跳过。
- [x] F-02 Coverage Ledger 记录角色计数、路径样例和排除建议；inventory digest 纳入角色分类，分类变化会改变清单摘要。
- [x] F-03 已增加 SCIP JSON Adapter，消费 `scip print --json`；对 SCIP 覆盖文件中的引用，仅在唯一仓库定义位置成立时建立 compiler 边。
- [~] F-04 SCIP Adapter 尚未在真实 Java / Python / Go / Rust / C++ 多语言索引样例上完成准确率和完整覆盖验收；不读取原始 Protobuf `.scip`。
- [~] F-05 已增加受限 Dynamic Resolution：C/C++ 文件内函数指针候选、TypeScript / JavaScript 常见回调注册候选；跨文件别名和控制流尚未覆盖。
- [ ] F-06 C++ 虚函数派发、模板实例化、宏展开、跨翻译单元及 COBOL 动态 CALL 的完整解析仍待专门语义前端和基准语料。
- [x] F-07 已新增固定夹具的关系 precision / recall / F1 计算、耗时和 RSS 记录；这些小型夹具指标不代表大型仓库容量或模型成本收益。
- [x] F-08 不引入 SpannerCG / Graphify 运行时依赖、Spanner 数据库或远程代码图服务；复用现有 SemanticGraph 与 CodeEvidenceGraph。
- [~] F-09 已把 Clang AST 报告中的继承与成员结构导入 SemanticGraph，并记录翻译单元覆盖；尚未导出编译器精确调用边或虚函数最终派发目标。

## E. Token 与模型成本治理

- [~] E-01 semantic pre-analysis 已记录模型、任务、真实 usage（若 provider 返回）、字符/4 估算、repair 次数、缓存命中和 packet cache key；尚未统一覆盖全部模型调用与费用估算。
- [~] E-02 Business Function 抽取和 Business 全局 synthesis 均使用 CodeEvidenceGraph 局部图证据；high-confidence supported 且有精确引用的调用点可从全局 evidence packet 压缩为 economy 摘要，并记录移除字符数/4 估算；估算不等于净 token 节省。尚未比较 token/function。
- [~] E-03 semantic pre-analysis 已按最多 8 个 packet/批和 28k 输入字符预算批处理；单包/总队列预算由 deterministic queue 限制。
- [ ] E-04 强模型升级必须记录原因：cross-module、low-confidence、conflict、high-risk、unsupported-language 或 reviewer challenge。
- [ ] E-05 通过相同固定语料进行 A/B：现有流程 vs 静态图+Haiku；比较 Claim precision/recall、未解析率、人工修正量、输入/输出 token、总成本和耗时。
- [~] E-06 pre-analysis artifact 同时记录 provider usage；Business 记录统一图 evidence packet 摘要移除字符数/4 粗估，不代表净 prompt 节省。当前尚未进行固定语料 A/B，不能宣称净 prompt 节省。

## F. 大仓库与多语言能力验证

- [~] F-01 提供 100k/500k/1M LOC 合成基准脚本与手动 workflow；脚本存在，但尚无本次 main 的归档基准结果。
- [ ] F-02 执行并归档 100k、500k、1M LOC 冷缓存/热缓存基准：吞吐、峰值 RSS、实体数、关系数、缓存复用率。
- [~] F-03 已修复 C++ 文件 inventory：支持 `.cxx/.hh/.hxx/.ipp/.tpp/.inl/.cppm/.ixx` 与大写 `.C/.H`，并注册对应 C++ Tree-sitter adapter；真实 compile_commands、多 TU、宏 profile、模板、虚调用、函数指针、插件和链接器 map 语料仍未完成。
- [ ] F-04 增加真实 COBOL/Mainframe 语料：COPY/REPLACING、CALL 静态/动态、PERFORM THRU、JCL PROC/符号参数、DB2/CICS/VSAM/MQ、调度依赖。
- [ ] F-05 增加关系图规模测试：百万级节点/千万级边的内存、查询延迟、增量重建和缓存回放。
- [ ] F-06 增加长任务恢复测试：进程中断、provider 429、部分 shard 失败、checkpoint 恢复、重复执行幂等性。
- [~] F-07 已对静态 inventory / AST / CodeEvidenceGraph 提供 Coverage Ledger 和 unresolved/ambiguous 统计；semantic 区域保留语义覆盖和 gap；`unparsed_source` 与 `not_ast_source` 分开计算。真实项目 unknown list、模块/符号级覆盖、运行时观察窗口和端到端覆盖核验仍未完成。

## G. 治理与验收

- [x] G-01 模型产物与确定性证据分离；LLM 输出不能自动把 Claim 标记为 confirmed。
- [x] G-02 风险候选默认 preserve-until-verified，不自动删除或修改遗留代码。
- [~] G-03 Advisor 多视角审查和跨批综合已有实现；静态 Coverage Ledger 已提供，后续应基于图分组、业务模块和 coverage gaps 生成 review batches。
- [~] G-04 AST/parser、EntityGraph builder 和 repository resolution fingerprint 已写入 shard manifest/checkpoint；CodeEvidenceGraph 保存 schemaVersion 和 provenance；pre-analysis cache key 绑定 prompt、provider/model 和 packet digest。仍需将 semantic rule set、CLI/build、完整源修订 SHA 与所有 artifact 统一纳入单一分析 manifest。
- [ ] G-05 建立端到端验收：静态分析先运行；Haiku 只处理 unresolved/semantic queue；strong model 输入显著减少；证据引用可验证；所有 unknown 和 coverage gap 可审计。
- [ ] G-06 文档、CLI help、架构图、ADR 和实际实现同步；任何能力变更都更新本 Action List 的状态和证据。

## H. 本轮执行与验证

- [x] H-01 检查 main 的 README、ADR-0014、ADR-0017、ADR-0018、风险清单、架构图、EntityGraph、SemanticGraph、Business Function 和 Advisor 实现。
- [x] H-02 确认已有确定性扫描、AST、两类关系图、前置 Legacy Hazard Audit 和局部证据索引。
- [x] H-03 已新增独立 economy semantic pre-analysis 阶段：由静态候选队列生成 evidence packet，按 economy profile 批处理、校验引用并缓存；未配置低成本模型时默认跳过。
- [x] H-04 确认 EntityGraph 与 SemanticGraph 仍是不同的内部构建 schema；下游统一读取 CodeEvidenceGraph，且 EntityGraph 目前不包含完整变量/字段级 data-flow graph。
- [x] H-05 检查 main CI run 50628755106：build 成功，测试 71 项中 69 项通过、2 项失败；失败为 Advisor transform snapshot 测试 JSON fixture 换行错误，以及 batch audit 测试把字面反斜杠-n 当作换行分隔符。
- [x] H-06 修复上述两个测试 fixture（仅修正测试中的换行字面量，不改变生产逻辑）。
- [x] H-07 本 Action List 与测试修复提交到 main（commit `eeeaef081a5466e2d52e174d147b345a0dc4819a`）。
- [~] H-08 统一图路径/CLI、分片图合并、语义队列、economy pre-analysis、Advisor handoff 和上下文压缩通过 CI #644–#675；缓存指纹分离和图缓存刷新通过 #673；架构文档/Action List/测试策略/审计报告通过 #674–#682；Coverage Ledger 源码与 `unparsed_source` 分类及默认回归通过 #686/#687；C++ template/module/uppercase extension inventory 通过 #688；源码安全读取 helper 通过 #690/#691；COBOL 局部数据流候选与回归通过 #692；Skill symlink hardening 通过 #676；统一 Provider 响应上限通过 #677；重载符号独立身份与 ambiguous call regression 通过 #678；统一响应 Contract 默认测试通过 #679。此前 #669–#685 的部分失败均已由后续 main 修复；旧失败 commit 不代表当前 main 失败。
- [ ] H-09 真实仓库运行静态分析+Haiku 前置分析 A/B，量化 token/成本与业务识别质量。
- [x] H-15 修复 C++ inventory 对 `.cxx/.hh/.hxx/.ipp/.tpp/.inl/.cppm/.ixx` 与大写 `.C/.H` 后缀的遗漏；同步注册 C++ parser adapter、unparsed-source fallback 与 AST parser fingerprint，避免将未发现的文件误判为仓库中不存在。回归与完整 CI 由 #688 通过。
- [x] H-16 新增统一 safe-read helper，限制源码读取在 canonical workspace root 内，拒绝 symlink/非普通文件，预检与读取后校验大小，并在平台支持时用 O_NOFOLLOW 打开最终文件；用于 SemanticGraph、Semantic Queue、Business Function 和 Advisor review。包含路径越界、文件/目录 symlink、大小上限回归；CI #690/#691 通过。
- [x] H-18 收敛图持久化：移除根目录 `entities.json` 和模板文件；分片 EntityGraph 缓存校验源码输入、AST / 图哈希及 parser / graph / resolution fingerprint；工作流 v7 显式迁移旧工作区，默认回归覆盖缓存重组与损坏拒绝。
- [~] H-17 为 COBOL 添加同文件数据声明层级和受限字段读写/data_flow 候选：简单 MOVE/COMPUTE/算术语句与条件读取；未解析/重名字段保留 unresolved。默认回归 CI #692 通过；跨过程、COPY/REPLACING、REDEFINES、OCCURS DEPENDING ON、SQL 列血缘和参数/返回传播仍未完成。
- [x] H-11 已完成全仓库文件清单、第一方主代码路径、默认/扩展测试、CI、Skills、架构/运行手册和主要 ADR 一致性审计；发现项与未完成项见 `docs/project-audit-2026-12-21.md`。第三方研究材料与上游参考镜像按源快照保留，未当作本项目实现代码改写；完整 npm license inventory/SBOM 仍作为后续供应链任务。
- [x] H-10 已实现 AST / parser、EntityGraph builder、repository resolution 三层缓存指纹，并新增跨 shard unresolved→resolved 与 graph builder version refresh 回归测试；代码与回归测试由 CI #673 验证通过。
- [~] H-12 已为 Copilot/Tencent/WorkBuddy 建立 4 Mi 字符公共响应上限；Tencent 在流式累积时提前拒绝，Copilot 在返回前拒绝，公共 Zod Contract 最终兜底。公共 Contract 默认测试由 CI #679 通过；WorkBuddy SSE 超限回归位于扩展测试目录，尚未执行完整扩展套件；Copilot SDK 在 `sendAndWait` 返回前仍会物化其响应，不能称为传输层增量截断。
- [x] H-13 修复 EntityGraph 重载符号身份覆盖：节点 ID 纳入 kind 与 source range；相同 qualifiedName 的声明保留为独立节点，只有唯一、范围匹配的调用者归属才绑定到 caller symbol；多个同名目标仍保留 ambiguous。专项回归由 CI #678 通过，尚未实现参数类型驱动的 overload resolution。

## 本轮审计结论

当前可以确认的已实现基础：Scanner、AST shards、EntityGraph 内部构建、SemanticGraph 内存构建、单一持久化 CodeEvidenceGraph、Coverage Ledger、Legacy Hazard Audit、Business Function 统一图索引/增量抽取、风险登记、Advisor 分批审查。

当前不能宣称完成：完整语言级调用图、变量/字段级数据流、模块/字段 lineage、百万级图的流式持久化、真实 Haiku/Luna 模型质量验证、强模型升级策略、模型 token 成本 A/B、百万 LOC 容量验证、完整运行时/调度器/构建矩阵覆盖。分片缓存已避免 inventory-only 变化触发 AST 全量重解析，但图合并仍是全量内存操作。economy semantic pre-analysis 的代码路径已接入 Business 流程，但尚未在真实大型仓库上验证质量与成本。

**完成标准不是“加一个图模块”或“加一个 Haiku 调用”，而是能证明：模型收到的是由静态分析筛选出的最小证据；模型只解决静态分析不能解决的问题；结果可回溯、可缓存、可增量更新；同一固定语料上 token 和质量都有可比较的数据。**
