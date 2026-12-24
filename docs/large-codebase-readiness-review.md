# 大型遗留系统适配性审查：当前配置、Sub-agent 与 Advisor

- 审查日期：2026-12-20
- 源码基准：53ea104a965c84967f3ea24242f2278f96107674
- 仓库规模：61 个 src 文件、32 个测试文件、193 个 docs 文件、331 个 Git blob。
- CI 基准：[Run 50589161848](https://github.com/saga/legacy-to-new/actions/runs/50589161848)：build 成功，107 passed / 0 failed / 0 skipped。
- 图示：[当前架构图](architecture/legacy-to-new-current-architecture.md)；[关键时序图](architecture/legacy-to-new-sequence-diagrams.md)。

## 1. 结论

**当前版本具备大型仓库的分片静态分析基础，但还不能承诺几十万至百万行老项目的完整业务理解、完整依赖图和高质量 Advisor 全量审查。**

要区分三个层次：

1. **源码清点与 AST 静态分析：具备扩展基础，但容量未经压测。** shard 路径默认清点 100,000 个文件、目录深度 24，每片 500 个 AST 源文件、4 个并发分片；可配置到 1,000,000 个文件、最大 8 个分片并发。分片具有输入哈希、解析器指纹、输出哈希和 checkpoint；首次失败后停止领取新分片并 drain 已启动 worker。
2. **Business Function 级业务语义抽取：已具备索引规划、有界批量调用和单元 checkpoint。** 规划阶段改为预建 EntityGraph / SemanticGraph / 文件路径索引；模型请求最多 4 个单元一批，仍逐单元校验和持久化；Business Function 并发跟随 routing 配置。10,000 单元硬上限仍在；超长单元按物理行切片，分段结果标为 partial，单行超限仍 skipped-large。
3. **Assessment / Advisor：具备有界 Specialist 与分批 Advisor 审查。** Specialist memo 的字段、数组和摘要均有预算；Advisor 每批最多 50,000 字符、单项最多 18,000 字符，默认每个 profile 最多 300 批，记录批次覆盖、请求模型与服务端实际返回模型。它仍不是全仓库语义审查器，也没有跨批次最终 challenge synthesis。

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
| Business Function LLM 并发 | routing.maxParallelAgents | 默认 3，最大 8 | 批次 worker pool 受 workspace routing 控制；无全局跨 workspace RPM/TPM 预算 |
| Business Function 批量 | 最多 4 units / request | 估算批次字符上限 72,000 | 单元级来源校验与 checkpoint；明确合同错误回退单元请求 |
| Assessment Specialist | 4 roles | maxParallelAgents 默认 3，最大 8 | 最多 3 个同时请求；第 4 个等待空位 |
| Planning Specialist | 3 roles | 同上 | 默认 3 个并发 |
| Specialist 摘要长度 | 配置 12,000 chars | 1,000–20,000 | 结构化 memo 有 schema 限额，并应用字符预算 |
| Advisor 多视角 | 3 profiles / stage | 每批最多 50,000 chars；单项最多 18,000；最多 300 批/profile | 记录批次完成率；硬上限之外仍是 partial / decision required |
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

### 已修复 — Business Function 规划阶段的全局关系重复扫描

原实现曾在每个单元的规划循环中反复扫描全局 EntityGraph relations、SemanticGraph edges，并为每条语义边线性查找目标 node。

现在在规划开始时建立以下索引：
- file path → EntityGraph file entity ID；
- file entity ID → imported target paths；
- evidence path + source line → EntityGraph relations / SemanticGraph edges；
- evidence path + symbol line range → EntityGraph symbol interval index；
- node ID → SemanticGraph node；
- file path suffix → inventory path，用于解析 import specifier。

函数单元按源码行范围通过二分边界查询边和语义节点；EntityGraph 符号采用区间重叠查询，保留覆盖函数范围的父级符号。规划阶段不再逐单元扫描全局关系数组，也不再对每条命中边线性扫描全局节点数组。查询成本与该函数范围实际命中的局部证据量相关，而不是每次都遍历同一文件的全部证据。

边界：一个函数范围自身命中大量关系时，仍需要处理这些结果；全局 EntityGraph 仍在内存中完整构建，索引没有把整体图驻留内存的问题消除。不能据此推断所有图查询都是 O(1)。

### P0 — 10,000 单元硬上限和超长单行未覆盖仍然存在

当前每个发现文件都可能形成 module-context 单元；AST 还会额外提供函数/方法/paragraph 单元。单元数并非文件数，也不等于 LOC。达到 10,000 时会明确停止。

待处理单元现在按最多 4 个单元一组提交模型请求，估算批次输入不超过 72,000 字符，并按单元独立校验、写入 checkpoint。对超过 48,000 字符的函数或模块，按物理行边界生成独立片段 ID、指纹和来源行范围；只要存在片段单元，整个 Business Function manifest 保持 partial。单行本身超过限制时仍是 skipped-large。这样减少小函数场景中的请求数量，但分段抽取不等于 AST 语句块拆分，也不还原片段之间的完整控制流。

Business Function 并发数现在跟随 agent-routing.json.maxParallelAgents（1..8）；结构化 Provider 请求对明确的 429/瞬时网络/部分服务端错误有限重试。当前仍没有跨 workspace 的全局 RPM / TPM / token / 成本预算，也没有分布式 worker queue。

### P1 — Shard 能复用 AST，但全局图仍然整体重建

runShardedAnalysis() 会复用 AST shard checkpoint，并将各 shard 的 EntityGraph checkpoint 缓存读取、校验后通过 mergeEntityGraphs 合并为内存中的全局图；Semantic 阶段也会再次校验源码输入哈希、AST / 图缓存哈希、parser / graph / resolution fingerprint 后重组。根目录不再写入完整 `entities.json`，只持久化 CodeEvidenceGraph；分片缓存仍是内部实现细节。

这意味着：
- AST 重算量可以减少；
- 全局 EntityGraph 的构建和驻留内存仍随全仓库实体/关系规模增长；
- SemanticGraph 更没有 shard checkpoint，semantic 命令会按完整 snapshot / AST 单次构建；
- 当前不是流式图计算，也不是持久化图索引。

对几百万符号、千万级关系的项目，应引入按 shard 分区的图存储或可增量合并的持久化索引，避免每次完整物化在一个 Node.js 进程中。

### 已修复 — shard worker 失败后的 drain

src/discovery/shards.ts 的 worker pool 现在在首个异常后停止领取新分片，等待所有已经启动的 worker 收敛，再向调用方抛出首个错误。这样避免调用方进入失败清理时仍有后台 shard 写入。整轮失败后可重新运行，并通过输入指纹校验已有 shard cache。

### P1 — Advisor 已支持分批，但缺少跨批次最终综合

Advisor 输入现在先脱敏，再切成单项最多 18,000 字符、每批最多 50,000 字符；每个 profile 按顺序审查所有批次，默认最多 300 批。review record 记录总批次数、实际提交数、每个 profile 完成批次数、输入 digest 和请求/实际 worker model。超过硬上限时设置 contextTruncated 并要求人工处置，不会静默通过。

源批次全部完成且未达到输入硬上限时，当前会先按每 20 批形成 digest group；digest group 超过 1 时分别执行组级综合，最后再对所有组结果执行 cross-batch synthesis。源批次 findings 会保留，最终 recommendation 使用保守聚合，不能用 accept 覆盖 reject / insufficient_information / revise。若任何源批次失败或触及硬上限，则不执行完整综合，并记录 synthesis coverage 与人工处置门禁。

仍没有将 Claim 关系、交易族、作业依赖图自动构造成语义 review batch，也不能把静态 Claim 列表等同于运行时业务覆盖。

### P1 — Advisor 模型多样性可按角色配置，但仍取决于服务端

客户端现在可以分别设置 ADVISOR_WORKER_MODEL_DOMAIN、ADVISOR_WORKER_MODEL_ARCHITECT、ADVISOR_WORKER_MODEL_SECURITY、ADVISOR_WORKER_MODEL_CRITICAL_REVIEWER 和 ADVISOR_WORKER_MODEL_ENGINEERING。未配置时回退到全局 ADVISOR_WORKER_MODEL。review record 分别保存 requestedWorkerModels 和服务响应中的 actualWorkerModels。

客户端只负责传递 profile 和 workerModel；具体 provider、模型家族、模型版本及供应商隔离仍由 Advisor service 实际实现决定。若服务端没有返回实际 model ID，客户端会记录为空，不会把请求模型当成实际模型证据。

### P1 — Specialist 摘要预算仍需按完整 finding 边界裁剪

SpecialistMemoSchema 现在对 summary、findings、risks、evidence 条数、字段长度、unknowns 和 followUpEvidence 都设置了 schema 上限；generateForPurpose() 对结构化输出使用 boundedStructuredSummary()，优先裁剪 evidence 和低优先级数组，再缩短长字段，保持 JSON 可解析，并通过 _summaryBudget 记录各字段省略数量。输入/输出 digest 仍由 Agent request 日志保存。当前缺少更细的 token 预算和对遗漏内容的独立摘要，但不再从 JSON 中间做字符截断。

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

截至本次加固提交，CI 的 121 个测试通过；覆盖类型、单元、workspace 并发、COBOL 语料、分段来源行范围、批量 Business Function checkpoint、Advisor 分批 / 429 retry / profile 模型选择和硬上限 fail-closed。虽然仓库已增加 100k / 500k / 1M LOC 合成基准工具，但尚未执行并归档这些容量结果；仍没有百万函数单元性能测试、千万关系边内存测试、长时间 Provider 限流/恢复测试或真实 Advisor 大输入覆盖率测试。当前没有测得的 throughput / peak RSS / cost-per-function 指标，不能根据 121 个单测通过推断百万行吞吐能力。

## 4. Sub-agent 与 Advisor 的能力判断

| 机制 | 当前表现 | 能否承担百万行全项目审查 |
|---|---|---|
| AST shard workers | 4 并发、每片 500 文件、checkpoint | 可承担分片静态解析；需压力测试图合并与 worker 失败恢复 |
| Business Function unit workers | 每批最多 4 units、routing 并发、逐单元 checkpoint、瞬时错误重试 | 具备有界增量抽取基础；10k 单元硬上限和单行超限仍需覆盖核对，容量未经压测 |
| Assessment Specialists | 4 个角色、最大并发 3、独立 prompt / evidence pack | 可提供有界独立分析，不是完整源码审阅 |
| Planning Specialists | 3 个角色、最大并发 3、独立 prompt / evidence pack | 可做迁移波次、验证和运维挑战；证据来自采样 |
| Advisor Multiple-Eyes | 3 个 profile 并行、最多 300 批/profile、组级与最终跨批综合、双层覆盖记录 | 可覆盖有界输入；超限仍 fail closed；尚无交易族语义分组 |
| Workspace Task / Lease | 任务心跳、短事务锁、单机 run lock | 同一工作区单机安全；不是多主机分布式 Agent Scheduler |

**当前 Sub-agent 架构的优点**是角色隔离、独立请求、有限并发、结构化输出、失败传播和综合阶段明确区分 deterministic evidence 与模型备忘录。它避免了多个 Agent 共用长对话历史、互相污染上下文的问题。

**当前架构的不足**是 Agent 只在单个阶段调用中并行，不是跨模块、跨仓库的持久化任务图；缺少分布式 claim / lease / fencing、provider-aware backpressure、跨批次记忆与分片完成度协议。不能将 maxParallelAgents=8 理解为可启动 8 个机器、数百个 Agent 的集群。

## 5. 对几十万 / 百万行项目的可用性判断

| 项目规模/阶段 | 当前判断 | 前置条件 |
|---|---|---|
| 几十万 LOC：discovery / shard / AST | 可作为试点 | 使用 shard；核对文件数量、AST coverage、排除项和语法支持 |
| 几十万 LOC：Business Function | 有条件可用 | 单元数低于 10,000；检查 partial 单元和 Claim coverage；监控模型成本与限流 |
| 百万 LOC：discovery / shard / AST | 技术上有入口，未证明吞吐 | 分片、内存、全局图重建、运行时间和缓存命中需基准测试 |
| 百万 LOC：Business Function | 当前不应承诺全量完成 | 仍受 10k units 限制；分段只提供局部语义；需压力测试和更强图/任务持久化 |
| Assessment / Planning | 可做 preliminary / hypothesis | 使用系统/模块/交易族摘要，不应将抽样综合标为 complete |
| Advisor | 可对有界、分批输入进行 multiple-eyes 和跨批综合 | 300 批硬上限、交易族语义分组和服务端实际模型可验证性仍需持续核对 |

“几十万/百万行”不能作为唯一压测输入。基准数据至少要记录：扫描文件数、解析源码文件数、函数/过程数、module-context 数、AST symbols、calls、imports、EntityGraph nodes/edges、SemanticGraph nodes/edges、超长单元数量、业务 Claim 数、模型请求数、prompt/output tokens、缓存命中率、总耗时和峰值 RSS。

## 6. 建议的整改顺序

### P0：进入大型项目试点之前

1. **已完成：修复 Business Function planner 的重复全图扫描。** 预建 path→EntityGraph relations、path→SemanticGraph edges、nodeId→node 和 import suffix index。
2. **已完成：有界批次 + 单元级 checkpoint。** 每批最多 4 个单元；逐单元来源校验、稳定 ID、缓存指纹和 checkpoint 保留；结构化 Provider 瞬时失败有限重试。
3. **部分完成：超长单元切分。** 已按物理行边界切分并保留来源行；这不是 AST 子节点切分，跨片段控制流不完整，整体保持 partial。
4. **已完成：修复 shard 并发池失败后的 drain。** 首错停止新领取，等待已启动 worker 收敛。
5. **工具已提供、实际基准待执行：** scripts/benchmark-large-repository.ts 可生成 100k / 500k / 1M LOC 合成 TypeScript 仓库并测量 scanner / AST / shard / EntityGraph / cache / RSS；尚未在目标机器上跑出并归档三档结果，也尚无高函数密度、超大关系图和主机语言真实语料基准。

### P1：让多个 Agent 和 Advisor 真正适合大规模工作

1. Business Function 并发已跟随 maxParallelAgents，并支持有限退避重试；**provider-wide RPM/TPM、token 和成本预算仍未实现**，需要明确跨 workspace 的预算协调方式。
2. 为 shard、Business Function、module/transaction family 建立持久化任务队列、可恢复 lease 和 fencing token；本机工作区锁继续保留为单机保护，但不能承担多机协调。
3. Advisor 已按字符预算分批、记录 source/synthesis coverage，并执行组级与最终跨批综合；仍需模块/交易族语义分组和更细的遗漏 Claim 追踪。
4. Advisor 支持 role-specific requested worker model，并记录实际返回模型；provider/model family/version 的真实隔离与证明仍依赖 Advisor service。
5. SpecialistMemo 已增加 schema 数量/字段上限，并按结构边界裁剪为合法 JSON；_summaryBudget 记录字段省略数量，仍可增加 token 级预算和遗漏摘要。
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
- 不能验证 Advisor 服务端是否真正按请求 profile/model 路由到独立 provider 或模型家族；客户端只记录请求模型和服务端返回的 actual model；
- 不能把 AST / SemanticGraph 候选边当作生产调用、数据流或运行时血缘事实。

**最终判断：** 当前版本已补上大仓库分析中的 planner 重复扫描、有界批量抽取、长单元局部切分、shard worker drain、结构化输出预算、Advisor 分批审查和跨批综合等工程缺口；但 10k 单元硬上限、整图内存物化、无分布式任务队列、无 provider-wide RPM/TPM/成本预算，以及未完成的端到端行为基线/验证流程仍然存在。百万 LOC 的可扩展性必须以容量基准和真实主机项目验证为依据，不能仅凭单元测试宣称完成。


## 2026-12-20 加固实施状态

本轮改动已修复本报告中的部分实现缺口：Business Function 规划改为预建关系索引，超长模块和函数支持按源码行边界切分，分段结果保留精确行范围并强制保持 partial；shard worker 首次失败后等待在途任务收敛；Business Function 并发读取 workspace routing；Specialist Memo 受 schema 与摘要预算约束；Advisor 改为多批次输入并记录每个视角的批次覆盖和服务实际返回模型。

这些改动改善了工程边界，但不构成百万 LOC 容量验证。单行超大源码仍会保留为 skipped-large；分段抽取不代表跨片段控制流还原；Advisor 批次数受硬上限约束；当前仍不是分布式 durable queue。容量结论以[加固记录](large-codebase-hardening.md)和[ADR-0016](adr/0016-large-codebase-bounded-planning-and-review.md)中的验证边界为准。


## 2026-12-21 证据图、调用解析与缓存一致性补充

本次代码审计新增并验证了以下静态分析能力（具体 CI 验收以当前 main 对应 workflow run 为准）：

- EntityGraph calls 不再统一指向无类型的外部占位：同文件、词法作用域兼容且唯一的目标标记为 resolved；直接导入文件中的唯一名称匹配标记为 inferred；多候选标记 ambiguous 并保留候选节点；其它情况继续 unresolved。
- C/C++ 双引号 include 按包含文件目录进行本地路径解析；系统头文件不冒充仓库内依赖。Copybook 唯一文件名匹配仍标记 inferred，因为尚未应用编译器 SYSLIB 搜索顺序及 COPY REPLACING。
- CodeEvidenceGraph 把 unresolved / ambiguous 明确映射为 UNKNOWN evidence；候选 target ID 进入 evidence packet。
- 图查询具有 maxDepth、maxNodes、maxEdges、maxVisitedNodes、maxVisitedEdges 和 maxPaths 预算，结果包含截断/访问计数。
- shard 缓存区分 AST/parser fingerprint、EntityGraph builder fingerprint、repository resolution fingerprint。源码/语法变化才重新解析 AST；图规则或路径清单变化可复用 AST 并刷新图。
- 本次审计没有发现能证明百万 LOC 全链路通过的实际测量。全局 EntityGraph / CodeEvidenceGraph 仍在内存合并，SemanticGraph 仍非 shard 持久化；F-02/F-05 和真实主机语料验证仍 open。

这次审计仍不能把上述有限规则绑定称为完整语言级 call graph。宏、重载解析、模板实例化、函数指针、虚派发、动态注册、模块别名、完整导出可见性，以及 COBOL/JCL 动态入口仍需要编译器、构建矩阵、调度器和运行时证据。
