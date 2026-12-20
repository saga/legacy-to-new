# 大型遗留系统适配性审查：当前配置、Sub-agent 与 Advisor

- 审查日期：2026-12-20
- 源码基准：53ea104a965c84967f3ea24242f2278f96107674
- 仓库规模：61 个 src 文件、32 个测试文件、193 个 docs 文件、331 个 Git blob。
- CI 基准：[Run 50589161848](https://github.com/saga/legacy-to-new/actions/runs/50589161848)：build 成功，107 passed / 0 failed / 0 skipped。
- 图示：[当前架构图](architecture/legacy-to-new-current-architecture.md)；[关键时序图](architecture/legacy-to-new-sequence-diagrams.md)。

## 1. 结论

**当前版本具备大型仓库的分片静态分析基础，但还不能承诺几十万至百万行老项目的完整业务理解、完整依赖图和高质量 Advisor 全量审查。**

要区分三个层次：

1. **源码清点与 AST 静态分析：具备扩展基础。** shard 路径默认清点 100,000 个文件、目录深度 24，每片 500 个 AST 源文件、4 个并发分片；可配置到 1,000,000 个文件、最大 8 个分片并发。分片具有输入哈希、解析器指纹、输出哈希和 checkpoint。
2. **Business Function 级业务语义抽取：有增量机制，但尚未达到百万行项目的可扩展门槛。** 每个函数/模块独立 checkpoint 是正确方向；但最多 10,000 个单元、每个单元最多 48,000 字符、固定 3 个模型请求并发，而且规划阶段存在重复扫描全局关系图的复杂度问题。
3. **Assessment / Advisor：适合作为有界的独立挑战者，不是全仓库审查器。** Specialist 只看到按角色采样和裁剪的证据；Advisor 证据总预算 60,000 字符，超预算只会标记需要人工处置，并不会自动继续分批审查。

因此，几十万行代码可以作为受控试点开始；百万行项目可以执行 shard / AST 这一层的结构分析，但在 Business Function 和 Advisor 两层完成扩展前，不应把结果称为全量业务理解或完整架构审查。代码行数不是唯一负载指标，函数数、文件数、符号数、关系边数、最大单元大小和模型供应方 token / RPM 限制更直接决定工作量。

## 2. 当前配置能力核对

| 能力 | 当前默认值 | 可配置上限 / 约束 | 审查判断 |
|---|---:|---:|---|
| shard 文件清点 | 100,000 files | 1,000,000 files | 有大仓库入口，但不是 LOC 性能承诺 |
| 目录深度 | 24 | 64 | 可覆盖深层目录 |
| 单文件大小 | 5 MiB | 固定 | 超大文件被排除，不会解析 |
| AST 分片大小 | 500 files | 2,000 files | 默认 500 对单次 AST 的 2,000 文件上限留有余量 |
| AST 分片并发 | 4 | 8 | 单机有限并发，不是分布式队列 |
| AST 单次文件上限 | 2,000 | 固定 | shard 默认分片 500；直接 discover 不是大仓库路径 |
| Business Function 单元数 | 无外部默认 | 10,000 hard limit | 超过即停止，需要拆范围 |
| Business Function 单元字符数 | 48,000 chars | 固定 | 超长单元标记 skipped-large，不自动拆子单元 |
| Business Function LLM 并发 | 3 | 当前代码固定 | 不跟随 agent-routing.json 的 maxParallelAgents |
| Assessment Specialist | 4 roles | maxParallelAgents 默认 3，最大 8 | 最多 3 个同时请求；第 4 个等待空位 |
| Planning Specialist | 3 roles | 同上 | 默认 3 个并发 |
| Specialist 摘要长度 | 配置 12,000 chars | 1,000–20,000 | 结构化 memo 当前绕过该截断预算，配置效果不完整 |
| Advisor 多视角 | 3 profiles / stage | 每份最多 20,000 chars，总计 60,000 chars | 大型索引不可能整体送审 |
| Agent 单次 timeout | 180 sec | 1,000–1,800,000 ms | 单次请求超时，不是整阶段执行预算 |
| Advisor timeout | 180 sec | 1,000–1,800,000 ms | 同样是每次咨询超时 |
| 并发写工作区 | 1 个 mutating CLI | 本机文件系统锁 | 多进程同工作区安全；不支持多主机共享目录的分布式执行 |

配置来源：src/discovery/scanner.ts、src/discovery/ast.ts、src/discovery/shards.ts、src/modernization/business-function-extraction.ts、src/modernization/service.ts、src/modernization/advisor-review.ts、src/workspace/store.ts、src/storage/workspace-lock.ts。

### 一个容易误用的入口差异

大型项目必须使用：

npm run dev -- shard /path/to/repository

不要把 discover 当成同一个入口。discover 使用 scanner 默认 3,000 文件、深度 12，并且直接调用 AST 分析；shard 才显式使用 100,000 文件、深度 24、500 文件分片和增量 checkpoint。

### 当前模型档位不等于真实推理强度

工作区默认 routing 中，strong / balanced / economy 的 profile 内容为空。若没有配置 TENCENT_MODEL_STRONG、TENCENT_MODEL_BALANCED、TENCENT_MODEL_ECONOMY 或 profile-specific model，三个档位最终会回落到相同的 TENCENT_MODEL（示例为 hy4flash）或 Copilot 默认模型。档位名称本身不会让模型变强。

此外，当前 Tencent Provider 固定设置 thinking: disabled 和 effort: low。这意味着即使角色映射到 strong，也不代表 Tencent 请求会使用更高 reasoning effort。模型路由可以区分角色，但默认模板没有真正建立模型多样性。

## 3. 主要发现：影响大型项目的技术瓶颈

### P0 — Business Function 规划阶段存在高成本全图扫描

src/modernization/business-function-extraction.ts 的 planUnits() 对每个单元计算依赖指纹时，会在单元循环内执行：
- 对整个 entities.relations 过滤当前文件的 imports；
- 对整个 semanticGraph.edges 过滤当前文件的边；
- 对每条语义边再从 semanticGraph.nodes 查找目标节点。

这使规划成本接近：

O(U × (E_entity + E_semantic + M_semantic × N_semantic))

其中 M_semantic 是某个单元命中的语义边数；每条命中边都可能再次线性扫描全局节点数组。

其中 U 为 Business Function / module-context 单元数，E 为全局关系边数，N 为语义节点数。代码已经建立了按 path 的 GraphEvidenceIndex，但依赖指纹计算仍有全局关系扫描路径，没有复用完整的 path/source adjacency index。

**这比把并发从 3 调到 8 更优先。** 对高扇出的大型系统，这部分可能在任何模型请求启动前就变成主要耗时或内存压力。应先对 EntityGraph relation、SemanticGraph edge 和 node 建立一次性索引，再按文件/函数范围做邻接查询。

### P0 — 10,000 单元硬上限与“一单元一次模型请求”不适合无界增长

当前每个发现文件都可能形成 module-context 单元；AST 还会额外提供函数/方法/paragraph 单元。单元数并非文件数，也不等于 LOC。达到 10,000 时会明确停止；超长单元超过 48,000 字符会被标记为 skipped-large。

每个待处理单元单独请求模型，默认只有 3 个并发。对于大量 COBOL paragraph、C++ 小函数或细粒度 Java 方法，这可能形成数千到上万次网络调用。当前没有批量 Claim 抽取、请求速率预算、整阶段 token / 成本预算或分布式 worker queue。checkpoint 解决的是失败恢复和增量复用，不等于吞吐量扩展。

建议保留“单元独立指纹和 checkpoint”，但把执行粒度提升为**有界批次**：按模块/业务功能批量提交一组单元，结果仍按单元拆分、验证和落 checkpoint；对超长函数做 AST 子节点/代码块切片，并保留父子来源关系。并发应受 provider RPM、TPM、429 和成本预算动态控制。

### P1 — Shard 能复用 AST，但全局图仍然整体重建

runShardedAnalysis() 能复用 AST shard checkpoint。完成后它仍会把所有 shard AST 汇集到内存，并调用 buildEntityGraph(snapshot, mergedAst) 重建完整全局 EntityGraph。各 shard 的 entities.json checkpoint 目前用于缓存校验，但没有直接用于全局图增量合并。

这意味着：
- AST 重算量可以减少；
- 全局 EntityGraph 的构建和驻留内存仍随全仓库实体/关系规模增长；
- SemanticGraph 更没有 shard checkpoint，semantic 命令会按完整 snapshot / AST 单次构建；
- 当前不是流式图计算，也不是持久化图索引。

对几百万符号、千万级关系的项目，应引入按 shard 分区的图存储或可增量合并的持久化索引，避免每次完整物化在一个 Node.js 进程中。

### P1 — 分片任务出错后，未 drain 其他 worker

src/discovery/shards.ts 的 runWithConcurrency() 使用 Promise.all(workers)。其中一个 worker 失败时，调用方会立即收到 reject，但其他 worker 不一定停止；它们仍可能继续写 AST、EntityGraph 和 checkpoint。

Business Function 的并发池已经采用“首错后停止领取新任务、等待在途任务结束”的做法；Shard 并发池还没有相同的 drain 语义。长时间大仓库分析失败时，可能出现命令已回到失败状态、其他 shard 仍在写盘的窗口。应统一并发池取消、drain、失败聚合和 checkpoint 原子提交语义。

### P1 — Advisor 的 60,000 字符预算是“按输入顺序前缀裁剪”

Advisor 收到的输入先脱敏，然后按输入列表依次分配总计 60,000 字符预算，每项最多 20,000 字符。超过时会设置 contextTruncated 并要求人工处置，这是 fail-closed 保护；但它不会：
- 自动拆分 BUSINESS_FUNCTIONS.json；
- 根据 critical / high 风险优先选择内容；
- 按模块或交易族多轮审查；
- 汇总每个分片的 review coverage，证明全量索引已经被审查。

所以“Advisor 已运行”不等于“Advisor 看完了全项目”。当前 business Advisor 更适合挑战摘要中的重点，不应被理解为对完整函数索引逐条审查。

### P1 — 三个 Advisor profile 不保证三个独立模型

客户端对 business 传 domain、architect、critical-reviewer；assessment / plan 传 architect、security、critical-reviewer，并发执行三个独立请求。但同一阶段使用同一个 ADVISOR_WORKER_MODEL 作为 workerModel。profile 会改变角色提示和服务端 profile 路由，但客户端配置不保证不同 provider、不同模型家族或独立供应方。

要获得真正的模型多样性，需要 Advisor 服务端明确 profile→model/provider 映射、记录各 profile 实际使用的模型 ID，并把该信息写回 review record。否则应称为“多视角 / 多角色审查”，而不是已经保证了模型独立性的 Multiple Independent Models。

### P1 — Specialist 的 maxSummaryChars 当前不能约束结构化 Memo

service.ts 的 generateForPurpose() 对带 output schema 的响应直接返回完整 JSON；boundedSummary() 只用于非结构化输出。Assessment / Planning 的 Specialist 都使用 SpecialistMemoSchema，而该 schema 没有 findings / risks / unknowns 的数组上限。因此 routing 中的 maxSummaryChars 对这些结构化 memo 不构成有效的硬预算。

应给 schema 增加可验证的条目数和字段长度上限，并在综合前使用 token/byte budget 做 memo 裁剪，同时保留被省略的数量和内容 digest。

### P1 — 当前工作流仍缺少完整端到端现代化闭环

Workflow 中以下重要步骤仍是 disabled：
- system-mapping；
- baseline-capture；
- transform-characterization；
- controlled-execution；
- independent-verification；
- version-delta-analysis 等。

因此当前项目已经能做较完整的只读发现、业务反向工程、初步评估、计划和受限代码转换，但还不能声称已覆盖生产行为基线、完整模块拓扑、受控执行和独立等价验证。对于百万行系统，这些正是进入批量现代化前必须补齐的证据。

### P2 — 测试数量不是容量测试

当前 CI 的 107 个测试全部通过，说明类型、单元、工作区并发、COBOL 语料和相关流程回归通过；没有看到 100k / 500k / 1M LOC 的合成仓库压力测试、百万函数单元性能测试、千万关系边内存测试、长时间 Provider 限流/恢复测试或 Advisor 大输入覆盖率测试。当前没有测得的 throughput / peak RSS / cost-per-function 指标，不能根据 107 个单测通过推断百万行吞吐能力。

## 4. Sub-agent 与 Advisor 的能力判断

| 机制 | 当前表现 | 能否承担百万行全项目审查 |
|---|---|---|
| AST shard workers | 4 并发、每片 500 文件、checkpoint | 可承担分片静态解析；需压力测试图合并与 worker 失败恢复 |
| Business Function unit workers | 每单元独立模型请求、并发 3、checkpoint | 不建议直接用于百万行全量；先修 planner 复杂度、批处理和请求预算 |
| Assessment Specialists | 4 个角色、最大并发 3、独立 prompt / evidence pack | 可提供有界独立分析，不是完整源码审阅 |
| Planning Specialists | 3 个角色、最大并发 3、独立 prompt / evidence pack | 可做迁移波次、验证和运维挑战；证据来自采样 |
| Advisor Multiple-Eyes | 3 个 profile 并行、60k 字符预算、输入哈希和人工处置 | 可审查摘要和重点 Claim；需要分片/Claim 级 review coverage 后才能扩大覆盖 |
| Workspace Task / Lease | 任务心跳、短事务锁、单机 run lock | 同一工作区单机安全；不是多主机分布式 Agent Scheduler |

**当前 Sub-agent 架构的优点**是角色隔离、独立请求、有限并发、结构化输出、失败传播和综合阶段明确区分 deterministic evidence 与模型备忘录。它避免了多个 Agent 共用长对话历史、互相污染上下文的问题。

**当前架构的不足**是 Agent 只在单个阶段调用中并行，不是跨模块、跨仓库的持久化任务图；缺少分布式 claim / lease / fencing、provider-aware backpressure、跨批次记忆与分片完成度协议。不能将 maxParallelAgents=8 理解为可启动 8 个机器、数百个 Agent 的集群。

## 5. 对几十万 / 百万行项目的可用性判断

| 项目规模/阶段 | 当前判断 | 前置条件 |
|---|---|---|
| 几十万 LOC：discovery / shard / AST | 可作为试点 | 使用 shard；核对文件数量、AST coverage、排除项和语法支持 |
| 几十万 LOC：Business Function | 有条件可用 | 单元数低于 10,000；无大量超长单元；先修 O(U×E) 扫描并监控 Provider 限流 |
| 百万 LOC：discovery / shard / AST | 技术上有入口，未证明吞吐 | 分片、内存、全局图重建、运行时间和缓存命中需基准测试 |
| 百万 LOC：Business Function | 当前不应承诺全量完成 | 先做批量抽取、子单元拆分、持久化任务队列、provider budget 和跨分片聚合 |
| Assessment / Planning | 可做 preliminary / hypothesis | 使用系统/模块/交易族摘要，不应将抽样综合标为 complete |
| Advisor | 当前只能做摘要级 multiple-eyes | 分片/Claim 级 review coverage、模型差异和缺口汇总尚需补齐 |

“几十万/百万行”不能作为唯一压测输入。基准数据至少要记录：扫描文件数、解析源码文件数、函数/过程数、module-context 数、AST symbols、calls、imports、EntityGraph nodes/edges、SemanticGraph nodes/edges、超长单元数量、业务 Claim 数、模型请求数、prompt/output tokens、缓存命中率、总耗时和峰值 RSS。

## 6. 建议的整改顺序

### P0：进入大型项目试点之前

1. **修复 Business Function planner 的重复全图扫描。** 建立 path→EntityGraph relations、path→SemanticGraph edges、nodeId→node 的全局索引，规划阶段不得对每个单元重新遍历全局关系数组。
2. **把抽取执行从“每单元一次请求”改成“有界批次 + 单元级 checkpoint”。** 模型批次失败可重试，批次内每个单元仍分别校验、持久化、保留稳定 ID。
3. **超长单元递归拆分。** 以 AST 子函数、段落和语句块为依据拆分，不能只把大于 48,000 字符的函数记为 skipped-large。
4. **修复 shard 并发池失败后的 drain。** 首错停止领取新 shard，等待在途任务结束，再统一报告失败。
5. **增加可复现性能基准。** 至少覆盖 100k / 500k / 1M LOC 三个等级，并额外覆盖高函数密度、超大关系图和主机语言项目。

### P1：让多个 Agent 和 Advisor 真正适合大规模工作

1. Business Function worker 并发改为可配置，并增加 provider RPM / TPM、429、成本与整阶段预算控制；不只是把固定 3 改成 8。
2. 为 shard、Business Function、module/transaction family 建立持久化任务队列、可恢复 lease 和 fencing token；本机工作区锁继续保留为单机保护，但不能承担多机协调。
3. Advisor 按模块 / 交易族 / Claim 批次审查；每批记录输入 digest、审查覆盖和遗漏项，最终做跨批次 challenge / synthesis。
4. Advisor profile 与实际模型绑定，review record 记录实际 provider/model/version，避免同一 workerModel 被误解为模型独立性。
5. 给 SpecialistMemo 增加 schema 数量上限，并让 maxSummaryChars / token budget 真正约束结构化 memo。
6. 开启并实现 system mapping、baseline capture、characterization tests 和 independent verification；完整现代化路径必须有旧系统行为证据，而不只是静态源码结构。

### P2：图和语言适配能力

1. 为全局 EntityGraph 提供 shard graph 的增量合并，避免每轮完整重建。
2. SemanticGraph 改为按模块/证据源增量构建并持久化；编译器/LSP 索引纳入版本与构建变体。
3. COBOL / JCL / CICS / IMS / Assembler 等主机证据继续提升为语义前端；当前 regex 候选不能代替完整 JCL 调度、COPY 展开、动态 CALL 和数据布局语义。
4. 跨分片图不只汇总 imports，还要按来源置信度保留调用、数据读写、作业前后置和运行时边。

## 7. 审查覆盖与不能据此推断的事项

本次核对覆盖了仓库树、主要运行路径和配置入口，包括 scanner、AST、shards、EntityGraph、SemanticGraph、Business Function、Provider、routing、Specialist orchestration、Advisor、workspace locks、workflow enablement 和现有测试。未在真实 100k/1M LOC 仓库上执行基准测试，也未连接用户的 Advisor 服务或实际模型账户。因此：

- 不能据此声称百万行项目已经跑通；
- 不能推算真实运行成本、tokens/second 或总时间；
- 不能验证 Advisor 服务端 profile 是否会选择独立模型；客户端没有提供这一保证；
- 不能把 AST / SemanticGraph 候选边当作生产调用、数据流或运行时血缘事实。

**最终判断：** 当前版本适合作为大型遗留系统的只读发现与分片静态分析起点；Business Function 增量机制是必要基础，但 planner 复杂度、批量抽取和 Advisor 分片审查是进入百万行生产级现代化工作流前必须解决的门槛。


## 2026-12-20 加固实施状态

本轮改动已修复本报告中的部分实现缺口：Business Function 规划改为预建关系索引，超长模块和函数支持按源码行边界切分，分段结果保留精确行范围并强制保持 partial；shard worker 首次失败后等待在途任务收敛；Business Function 并发读取 workspace routing；Specialist Memo 受 schema 与摘要预算约束；Advisor 改为多批次输入并记录每个视角的批次覆盖和服务实际返回模型。

这些改动改善了工程边界，但不构成百万 LOC 容量验证。单行超大源码仍会保留为 skipped-large；分段抽取不代表跨片段控制流还原；Advisor 批次数受硬上限约束；当前仍不是分布式 durable queue。容量结论以[加固记录](large-codebase-hardening.md)和[ADR-0016](adr/0016-large-codebase-bounded-planning-and-review.md)中的验证边界为准。
