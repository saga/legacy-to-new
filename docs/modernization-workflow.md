# Legacy Modernization Workflow

## 1. 产品边界

本项目把现代化拆分成四个能独立交付的能力：

| 能力 | 输入 | 输出 | 当前状态 |
|---|---|---|---|
| System Discovery | Git 工作树、构建清单、源码和配置 | 仓库地图、语言与构建系统清单、证据快照 | 已实现基础扫描 |
| Modernization Assessment | 发现快照、有限源码 / 文档摘录、目标约束 | 差距、风险、未知项和路线建议 | 已实现 AI 评估 |
| Migration Planning | 已审阅评估、目标平台和约束 | 依赖顺序、工作包、验收和回滚条件 | 已实现 AI 计划 |
| Autonomous Execution | 已批准任务、隔离工作区、基线和验证 Judge | patch、测试证据、PR 和未完成事项 | 尚未开放 |

不能将“读取一个仓库并让模型重写全部代码”当成可验收的迁移方案。没有真实的遗留源码和业务资料时，只能建立工具链，不能声称已经完成某个业务应用的迁移。

## 2. 推荐交付阶段

### Phase 0 — Intake and Scope

记录业务目标、源系统 owner、目标平台、运行环境、语言和版本、数据分类、外部依赖、停机窗口、回滚约束与验收责任人。选定一个可测量的垂直场景作为 pilot。

### Phase 1 — Discovery

1. 固定 Git commit / branch，记录工作树是否干净。
2. 识别语言、框架、构建系统、依赖、模块、入口和部署配置。
3. 分析 API、消息、数据库访问和跨模块依赖。
4. 重要发现必须带文件路径 / 符号 / 行范围；启发式关系标记为 heuristic。
5. 产出系统地图、依赖图、问题清单和发现覆盖率。

当前 CLI 扫描器只负责文件 / 构建清单层级，不会宣称完成 AST、调用图、数据流或业务规则分析。

### Phase 2 — Baseline and Judge

在原环境中独立构建和测试，记录：

- 可重复的构建命令、依赖版本和退出码；
- 单元、集成、契约和端到端测试结果；
- 关键 API 行为、批处理输出和数据样本；
- 关键业务不变量、性能基线和已知缺陷；
- 测试覆盖缺口、无法复现的外部依赖和人工验收项。

迁移前必须定义 parity judge：哪些输入 / 状态需要新旧行为一致，哪些变化是已批准的目标差异。测试全绿不等于生产环境无回归。

### Phase 3 — Assessment and Target Architecture

按运行时 / 语言升级、框架迁移、依赖治理、代码重构、架构现代化、平台迁移和数据现代化分类。每一项路线建议要注明证据、假设、风险、成本驱动因素和待业务 owner 确认的问题。

目标架构由架构师和业务负责人批准。Agent 不应自行决定拆分多少服务、改变事务边界或重定义业务规则。

### Phase 4 — Migration Planning

将工作拆成小而可验证的任务，并建立依赖 DAG。每项任务至少包含：

- 目标与明确的非目标；
- 输入文件 / 模块 / API / 数据对象；
- 前置任务和可并行边界；
- 迁移规则及例外；
- 预期 patch 范围；
- 构建、测试、契约和行为验收；
- 回滚 / 恢复策略；
- 风险等级与审批人。

规则应先经小范围 pilot / stress test 验证，避免错误规则在大批文件上放大。

### Phase 5 — Controlled Execution (future)

未来执行层应使用独立 worktree / 容器，限制网络、文件系统和凭据范围。默认禁止写生产系统。机械可重复的迁移优先采用 codemod；Agent 只修改已批准的文件集合。

每次 Agent 运行均需保存 prompt / model / SDK version / changed files / patch / command / exit code / logs / test reports。独立 Reviewer 应与实现 Agent 分开。超时或取消必须实际中断运行并回收工作区。

### Phase 6 — Verification and Rollout (future)

按风险逐级验证：编译、静态检查、单元测试、契约测试、集成测试、端到端测试、数据一致性、性能、安全扫描和运行时观测。需要时采用双跑、canary 或分批切流。最终 sign-off 必须基于可复核制品，而不是 Agent 的自然语言总结。

## 3. Agent Runtime 边界

### Microsoft Copilot SDK

- 通过 `@microsoft/copilot-sdk` 的 `CopilotClient` 建立短期 session。
- 客户端使用 `mode: "empty"`；session 不提供工具，避免自动访问工作区或执行命令。
- 通过 `sendAndWait` 执行一次文本任务，支持 timeout / AbortSignal。
- 需要增加工具时，必须单独设计 tool allowlist、`onPermissionRequest` / hook 策略、主体授权和审计；不能使用全量自动批准。

### Tencent Agent SDK

- 通过 `@tencent-ai/agent-sdk` 的 `query()` API 执行一次性文本任务。
- 默认 `settingSources: []`、`persistSession: false`、`maxTurns: 1`、`allowedTools: []`、`permissionMode: "plan"`。
- 对所有 `canUseTool` 请求 fail closed。
- 显式处理中断、流消费、超时和 iterator cleanup。
- 不把 query session ID 当成业务流程 checkpoint；持久化业务状态属于宿主应用。

两个 Provider 只实现统一的文本生成 contract。评估、任务 DAG、审批、存储和验证由应用本身负责，避免把某一个 SDK 的会话模型当成业务模型。

## 4. 下一阶段工程入口

真正开始某个业务系统迁移前，必须提供真实源仓库 / 本地工作树、固定 commit、构建测试说明、目标平台版本、业务不变量和验收责任人。当前仓库只有现代化工作流工具，没有被迁移的业务应用源码。
