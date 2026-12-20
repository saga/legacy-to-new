# 大仓库工作流加固记录

日期：2026-12-20

本次改动针对大仓库 Business Function 分析和并发失败边界，不等同于已经验证百万行仓库的端到端吞吐能力。

## 已落实的代码修正

### Business Function 规划

- EntityGraph 文件实体 ID、按文件导入目标、SemanticGraph 节点 ID 与按证据路径的边索引在规划开始时一次性建立。
- 单元规划阶段不再逐单元扫描全局 EntityGraph relations，也不再对每条 semantic edge 线性查找目标 node。
- 导入 specifier 通过预建路径后缀索引解析，不再为每个单元遍历整个文件清单。
- 仍需注意：单个文件中拥有大量函数和大量局部关系时，范围过滤仍会随该文件局部证据规模增长；动态调用、反射、函数指针和外部作业调度不在静态图的完整保证范围内。

### 超长单元

- 模块上下文和函数源码大于单次模型输入上限时，优先按物理行边界切分。
- 每个片段使用独立稳定 ID 和指纹，来源行范围与片段对应；引用校验不能越过片段边界。
- 片段提示明确禁止将部分函数体推断为完整函数业务行为。
- 存在分段单元时，Business Function 覆盖状态保持 partial。
- 单行本身超过输入上限时仍保留为 skipped-large；不会任意切字节或字符破坏源代码坐标。
- 分段抽取不等同于跨片段控制流还原。片段结果只能作为局部证据，不能视为完整业务语义。

### 并发和覆盖状态

- shard worker 首次失败后不再领取新分片，但会等待所有已启动 worker 收敛，再将首个错误抛给调用方，防止后台 checkpoint 写入与失败处理竞态。
- inventory 被截断时，合并后的 AST coverage 和 truncated 状态保持 partial。
- Business Function worker concurrency 使用 workspace 的 agent-routing.json.maxParallelAgents，不再固定为 3。
- Specialist Memo schema 对摘要、数组、字段长度和证据条数设定上限；maxSummaryChars 对 structured memo 同样生效。

### Advisor multiple-eyes review

- 原先单轮 60k 字符预算改为有界分批审查：单条证据片段不超过 18k 字符，每批不超过 50k 字符。
- 每个 profile 按批次顺序审查；不同 profile 仍可并行。
- 逐批聚合 findings、assumptions、alternatives、unresolved questions 和最保守 recommendation。
- 记录总批次数、提交批次数、各 profile 完成批次数和服务实际返回的 worker model。
- 默认最多 300 批；超限时显式标记 contextTruncated，保留 decisionRequired，不能将不完整审查解释为通过。
- 实际模型记录只来自 Advisor 服务响应。若服务不返回实际 model，记录为空，不用配置值冒充运行事实。

## 验证边界

CI 单元测试覆盖 worker 失败收敛、长单元切分及来源行范围、Advisor 分批字符覆盖。CI 通过不等于百万 LOC 性能认证。

仍需单独完成并运行 100k / 500k / 1M LOC synthetic workload、混合语言主机程序语料和真实大型仓库试验，至少记录：
- discovered files / AST functions / graph nodes / graph edges / Business Function units；
- planner wall time、peak RSS、缓存命中率；
- 模型请求数、输入/输出 tokens、429 重试和总费用；
- Advisor 批次数、每视角完成率和失败率。

在这些数据形成前，容量承诺仍应限定为大仓库分片清点和增量静态分析，而不是百万行端到端业务语义完整性。


## 后续可靠性补强

- 结构化模型调用现在只对明确的瞬时网络/服务端错误执行有限指数退避；429/5xx 不会被误识别为 JSON 格式错误而触发 repair prompt。认证、超时、取消和 schema 错误仍不做传输重试。
- Advisor HTTP 429、425、500、502、503 和明确的瞬时网络错误执行最多三次有限重试；遵守合法的 Retry-After，单次延迟有上限。
- Advisor 支持按 profile 指定 worker model：ADVISOR_WORKER_MODEL_DOMAIN、ADVISOR_WORKER_MODEL_ARCHITECT、ADVISOR_WORKER_MODEL_SECURITY、ADVISOR_WORKER_MODEL_CRITICAL_REVIEWER、ADVISOR_WORKER_MODEL_ENGINEERING。未设置时回退到 ADVISOR_WORKER_MODEL。
- Advisor 报告同时记录请求模型和服务响应中的实际模型。若服务端不返回 model，实际模型字段为空；不能把请求值冒充实际执行值。
- 回归测试覆盖 429 重试、profile 模型选择、批次硬上限 fail-closed，以及结构化输出请求的 429 / 401 重试差异。

## Specialist memo 结构预算

- SpecialistMemoSchema 对 summary、findings、risks、evidence 数量、字段长度、unknowns 和 followUpEvidence 设定 schema 上限。
- maxSummaryChars 不再从序列化 JSON 中间截断。boundedStructuredSummary() 优先移除多余 evidence 和低优先级数组项，再缩短过长字段；输出仍是可解析 JSON。
- 裁剪结果附带 _summaryBudget，按字段记录省略的数组项数量和字符串字符数；Agent request 日志同时保留原始输出与摘要输出的 digest。
- 回归测试确认超预算输出不超过配置字符数、仍可 JSON.parse，并带有明确的省略元数据。

## Advisor 跨批次综合与容量基准

- 每个 Advisor profile 必须先完成全部源证据批次；只有覆盖完整且没有达到输入硬上限时，才进入跨批综合。
- 源批次摘要每 20 批分组；分组超过 1 时先做组级综合，再做最终跨组综合。单个 digest group 则直接做最终综合。
- 最终报告分别记录 source context batch 与 synthesis batch 的完成数量。源批次失败时不执行“完整综合”，保留 decisionRequired。
- 最终综合只增加跨批模式、冲突和系统性风险；源批次 findings 保留，recommendation 使用保守规则，reject / insufficient_information / revise 不会被 accept 覆盖。
- 增加 scripts/benchmark-large-repository.ts 与 npm run benchmark:large-repo，生成 100k / 500k / 1M LOC 合成 TypeScript 仓库，测量 scanner、AST shard、全局 EntityGraph、缓存回放和 RSS。该工具尚未替代真实主机语料、LLM / Advisor 成本及端到端容量测试。

## 可重复执行的容量基准

- 新增 GitHub Actions 手动工作流 Large Repository Capacity Benchmark，提供 100k / 500k / 1M LOC 选项，以及 files / shard size / concurrency 参数。
- 基准输出包含机器资源、扫描与 AST / graph 指标、缓存回放和执行耗时；工作流将 JSON 结果作为 90 天 Artifact 保存，并记录 commit / OS / architecture / Node 版本。
- 此工作流不会在普通 push CI 自动执行，避免将 1M LOC 压力测试变成每次提交的固定开销。尚未实际运行并归档 100k / 500k / 1M 三档结果，不能据此宣称已验证容量。