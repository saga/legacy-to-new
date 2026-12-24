# legacy-to-new 当前架构图

- 审查基准：2026-12-24 main（`243d263`）；该图反映当前已实现路径，不代表完整语言级调用图或百万级容量验收已完成。
- 范围：当前 `src/`、`skills/`、工作区存储、Agent 路由、审查/审批与 CLI 命令路径。
- 说明：这是**现有实现图**，不是目标架构图。虚线表示可选或尚未接入的证据来源；图中没有把未启用的工作流步骤画成已运行能力。

## 1. 系统上下文与组件架构

```mermaid
flowchart TB
  operator["架构师 / 操作人员"] --> cli["CLI 入口<br/>src/cli.ts"]
  cli --> runLock["工作区 Run Lock<br/>单机文件系统 / 单写入命令"]
  runLock --> workflow["Workflow + Capability Skills<br/>阶段依赖、检查项、规则"]

  subgraph evidence["确定性证据层"]
    scanner["Repository Scanner<br/>文件清点 / 排除 / 哈希前置"]
    sharder["Shard Planner<br/>目录/清单分组 + 路径哈希切片"]
    parser["Tree-sitter AST<br/>语言适配器 / 调用点 / 导入"]
    entity["EntityGraph（内存中间模型）<br/>非分片从 AST 构建；分片只保留校验缓存"]
    semantic["SemanticGraph（内存构建模型）<br/>COBOL/JCL、SQL、编译器/LSP/运行时证据"]
    unified["CodeEvidenceGraph（唯一持久化关系图）<br/>统一节点/边、原始来源 ID、provenance、resolution"]
    queue["Semantic Analysis Queue<br/>unresolved / ambiguous / inferred / syntactic"]
    ledger["Coverage Ledger<br/>inventory / AST / graph / semantic gaps"]
    economy["Economy Pre-analysis（显式配置时）<br/>有界 evidence packet / 缓存 / 引用校验"]
    clang["Clang C++ Frontend（手动指定 TU）<br/>compile_commands.json"]
    scanner --> sharder --> parser --> entity --> unified --> queue
    scanner --> ledger
    parser --> ledger
    entity --> ledger
    entity --> semantic
    semantic --> unified
    semantic --> ledger
    queue -. "显式配置低成本模型" .-> economy
    clang -. "独立命令生成编译器证据" .-> semantic
  end

  subgraph business["业务反向工程层"]
    hazard["Legacy Hazard Audit<br/>条件编译 / 未引用候选 / 文档漂移等"]
    planner["Business Function Planner<br/>预建 graph/path 索引 + AST 函数 + module-context"]
    unitPool["有界批量抽取池<br/>最多 4 units/request<br/>并发跟随 maxParallelAgents；瞬时错误退避重试"]
    unitCache[("Per-unit Function Checkpoints<br/>稳定 ID / 输入指纹 / 结果 digest<br/>shards/business-functions/")]
    merge["确定性合并<br/>稳定 BF ID / 来源范围校验"]
    synthesis["全局业务综合<br/>有界摘要，不重新生成 Function Claims"]
    outputs["业务产物<br/>5 项文档 + BUSINESS_FUNCTIONS.json<br/>BUSINESS_FUNCTIONS_REVIEW.md"]
    hazard --> planner
    economy -. "候选分类与引用提示；非确认事实" .-> planner
    unified --> planner
    planner --> unitPool
    unitPool <--> unitCache
    unitPool --> merge --> synthesis --> outputs
  end

  subgraph agent["模型与多视角分析层"]
    router["Agent Resolver<br/>purpose → profile → provider/model"]
    provider1["Microsoft Copilot SDK"]
    provider2["Tencent Agent SDK / WorkBuddy Local Proxy"]
    assessment["Assessment Specialists<br/>4 角色 + 1 综合"]
    planning["Planning Specialists<br/>3 角色 + 1 综合"]
    advisor["Advisor Service（外部 HTTP）<br/>profile-specific worker model<br/>50k chars/batch；18k/item；最多 300 batches/profile"]
    router --> provider1
    router --> provider2
    unitPool --> router
    synthesis --> router
    assessment --> router
    planning --> router
    assessment --> provider1
    assessment --> provider2
    planning --> provider1
    planning --> provider2
  end

  subgraph governance["证据、状态与治理层"]
    artifacts[("Workspace Artifacts<br/>.legacy-modernization/")]
    taskStore[("Workspace State / Tasks<br/>revision + leases")]
    logs[("JSONL Run Logs<br/>输入输出哈希 / span ID")]
    risks[("Risk / Uncertainty Registers")]
    human["人工审核与审批<br/>preflight / business / assessment / plan"]
    artifacts <--> taskStore
    cli --> artifacts
    cli --> taskStore
    cli --> logs
    outputs --> artifacts
    outputs --> risks
    risks --> human
    advisor --> artifacts
    human --> taskStore
  end

  cli --> scanner
  cli --> hazard
  cli --> assessment
  cli --> planning
  cli --> advisor
  unified --> hazard
  unified --> planner
  unified --> assessment
  outputs --> assessment
  assessment --> planning
  outputs --> human
  planning --> human
  human --> transform["Transform（受限试点）<br/>COBOL→Java Record / C++→Java/Python"]
  transform --> advisor
  advisor --> human
  transform --> artifacts
```

### 组件边界

| 层 | 主要实现 | 当前职责 | 当前限制 |
|---|---|---|---|
| CLI / 工作流 | `src/cli.ts`、`skills/workflows/legacy-modernization/SKILL.md` | 串联阶段、校验前置条件、持有工作区写锁 | 一次一个 CLI 写入命令；不负责跨主机调度 |
| 发现与分片 | `src/discovery/scanner.ts`、`shards.ts` | 清点、分片、增量 AST checkpoint、汇总覆盖 | 依据目录/manifest 与路径哈希切片，不是业务交易切片；C++ 扫描包含 `.cxx/.hh/.hxx/.ipp/.tpp/.inl/.cppm/.ixx` 与大写 `.C/.H` 后缀 |
| AST / EntityGraph | `src/discovery/ast.ts`、`entity-graph.ts` | AST 保存原始语法事实；EntityGraph 只在内存中构建与合并，分片缓存位于 `shards/<id>/entities.json` | 不在工作区根目录落盘；缓存校验失败时要求重新运行 shard；不作为业务阶段的权威关系输入 |
| SemanticGraph builder | `src/semantic/graph.ts` | 在内存中整合主机、SQL、编译器/LSP/运行时等证据 | SemanticGraph 不单独持久化；构建结果合并到 CodeEvidenceGraph 的 `semantic` 区域 |
| 统一证据图 / Coverage Ledger / Economy Queue | `src/discovery/evidence-graph.ts`、`coverage-ledger.ts`、`semantic-queue.ts`、`src/modernization/semantic-preanalysis.ts` | 下游唯一关系图、覆盖账本、语义候选包和缓存 | provenance 保留原始节点/边 ID、resolver、resolution、confidence；Coverage 仍独立负责逐文件覆盖和缺口，不是图副本 |
| Business Function | `src/modernization/business-function-extraction.ts`、`business-reverse-engineering.ts` | 预建关系索引、有界批量请求、逐单元来源校验与 checkpoint、增量业务综合 | 最多 10,000 个单元；最多 4 units/request；超长单元按行拆片但整体保持 partial；单行超限仍 skipped-large |
| Specialist Agents | `src/modernization/service.ts` | Assessment 4 角色、Planning 3 角色，各自独立请求后综合 | 输入为有界、按角色采样证据；不是全仓库代码审阅 |
| Advisor | `src/modernization/advisor-review.ts` | 多视角分批挑战、分组与最终跨批综合、记录覆盖和请求/实际模型、人工处置门禁 | 每批最多 50k 字符、单项最多 18k、默认最多 300 批/profile；跨批次分组与最终综合已实现；交易族语义分组仍需增强 |
| 工作区与治理 | `src/storage`、`src/workspace`、`src/modernization/audit-register.ts` | 原子产物、状态、lease、风险与审批哈希 | 锁是单机本地文件系统锁，不能当作分布式协调器 |

## 2. 运行时信任边界

- 目标仓库源码在发现和分析阶段只读；模型提供方通过受限 Provider 请求接收脱敏证据，不获得仓库工具执行权限。
- Copilot Provider 使用 empty mode、无可用工具；Tencent Provider 显式关闭工具、禁用持久会话。
- Agent 输出是分析候选，不是授权或人工审批。业务、评估和计划需要单独审核与 hash-bound approval。
- Advisor 建议不能批准代码执行、生产变更或业务规则偏离。
- 工作区 Run Lock 是单机文件系统协调；多主机共享工作区不受支持。

## 3. 大型遗留系统的正确执行入口

对几十万/百万行项目应使用 `npm run dev -- shard <repo>`，不要使用默认参数较低的 `discover` 路径：

- `shard` 默认清点上限 100,000 个文件、目录深度 24、每片 500 个 AST 源文件、分片并发 4；运行后产生 `coverage-ledger.json`，可用 `coverage` 子命令查询。
- 最大清点文件数 1,000,000，分片并发最大 8，单文件上限 5 MiB。
- 这些是**文件与任务参数上限**，不是百万 LOC 的性能承诺。真正的负载由文件数、符号/调用数量、依赖边数、Business Function 单元数和模型调用量共同决定。
- `discover` 使用 scanner 默认 3,000 个文件、深度 12，且 AST 直接分析最多 2,000 个文件；不应作为大型项目的标准入口。

## 4. 当前图中不代表已完成的能力

Workflow 中的 `system-mapping`、`baseline-capture`、`transform-characterization`、`controlled-execution`、`independent-verification` 等步骤仍为 disabled。当前有受限转换器，但没有完整的现代化执行、生产基线、端到端等价验证流水线。
