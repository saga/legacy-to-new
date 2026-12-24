# 全仓库清理基线与依赖地图

- 基线分支：`main`
- 基线提交：`e7c52e9ca6eb58013a861f0bddc627fabf043653`
- 建立日期：2026-12-24
- 对应计划：`cleanup-plan-2026-12-23.md`
- 范围：只审计工具仓库；不涉及被分析的遗留系统源码。

## 1. 仓库结构

| 项目 | 当前值 |
|---|---:|
| Git 跟踪文件 | 415 |
| TypeScript 源文件（`src/**/*.ts`） | 63 |
| 默认测试文件（`test/*.test.ts`） | 44 |
| 扩展测试文件（`test/extended/*.test.ts`） | 28 |
| 测试文件合计 | 72 |
| Node.js 要求 | 26+ |
| 默认分支 | `main` |

原清理计划中的 73 个测试文件为统计误差，按当前 Git tree 重新统计后修正为 72 个执行套件文件。另有 6 个 `docs/reference/claude-plugins-official/code-modernization/tests/` 上游镜像测试文件，不属于项目 npm 测试脚本的执行范围，因此全仓库 `.test.ts` 文件总数为 78。

## 2. CLI 命令依赖

| 命令 | 主要入口 / 服务 | 关键输入与门禁 | 主要结果 |
|---|---|---|---|
| `help` / `status` | `printHelp` / `printStatus` | 不执行工作区变更 | 帮助或状态摘要 |
| `init` | `loadWorkflowSkill`、`initializeWorkspace` | 目标仓库路径 | 工作区状态、初始文件 |
| `migrate` | `migrateWorkspace` | 既有工作区、工作流版本 | 更新任务定义；旧评估和计划审批失效 |
| `discover` | `runDiscovery` | 目标仓库只读扫描 | discovery、AST、内存 EntityGraph、CodeEvidenceGraph、Coverage、Semantic Queue；根目录不写 EntityGraph |
| `shard` | `runShardedDiscovery`、`runShardedAnalysis` | 清点结果、分片预算 | 分片 manifest、portfolio 和分片结果 |
| `semantic` | `runSemantic`、`buildSemanticGraph` | discovery、AST；存在分片 manifest 时校验并重组分片 EntityGraph，否则从 AST 内存重建 | 内存 SemanticGraph、CodeEvidenceGraph、Coverage、Semantic Queue |
| `business` | `runBusinessReverseEngineering` | preflight 审批；CodeEvidenceGraph、Semantic Queue 与业务输入 | 业务主 artifacts、函数清单、风险登记、保真例外、Advisor 审查 |
| `assess` | `runAssessment` | preflight、business 审批、Advisor 处置 | `ASSESSMENT.md` 与 Advisor 审查 |
| `plan` | `runPlan` | assessment、business 审批、Advisor 处置 | `MODERNIZATION_BRIEF.md` 与 Advisor 审查 |
| `approve` | `recordApproval` / Advisor 处置 | 人工 actor、comment、阶段文件哈希 | 阶段审批或 Advisor 人工处置 |
| `transform` | `runTransform` | migration plan、business 审批及任务状态 | IR、spec、change set、validation、目标源码 |
| `cpp-semantic` | `runCppSemantic`、Clang frontend | compile database 或显式编译参数 | Clang 语义证据 |
| `graph` / `coverage` | 图查询 / Coverage Ledger | 图或 coverage 产物 | 邻居、影响、路径或覆盖摘要 |
| `baseline` | `importBehaviorRun` / `compareBehaviorRun` | 行为运行数据；比较要求业务产物 | 行为基线、差异报告、审计登记 |
| `decision` / `review` / `exception` | audit register、Advisor review、preservation exceptions | 人工 ID、状态、说明及审批 | 风险历史、审查记录、人工例外 |

所有写入型命令由 `main()` 外层的 `withWorkspaceRunLock` 串行化；help/status 不获取该运行锁。阶段内 Agent 并发与多个 CLI 同时写同一工作区是不同问题。

## 3. 图与产物的生产者、消费者

| 产物 | 生产者 | 主要消费者 | 当前定位 |
|---|---|---|---|
| `discovery.json` | discover / shard | semantic、business、assess、plan | 仓库清点快照、源码版本和文件清单 |
| `ast.json` | discover | business、assess、plan、转换分析 | Tree-sitter 语法事实和源码位置 |
| `shards/<id>/entities.json` | shard | semantic 通过 manifest 重新装载 | 每片内部 EntityGraph 缓存；按源码输入哈希、AST / 图哈希及 parser / graph / resolution fingerprint 校验 |
| `code-evidence-graph.json` 的 `semantic` 区域 | semantic | graph、coverage、queue、business、assess、plan、legacy-hazards | 在统一节点/边之外保留 unresolved、platforms、COBOL findings、原始来源 ID、stats 和 coverage；不再单独写 semantic-graph.json |
| `code-evidence-graph.json` | discover / semantic | graph、coverage、Semantic Queue、所有下游阶段 | EntityGraph 与 SemanticGraph 的归一化完整关系视图；semantic 补充信息内嵌 |
| `coverage-ledger.json` | discover / semantic | coverage 与工作流审阅 | 文件覆盖、解析状态、关系状态和缺口 |
| `semantic-analysis-queue.json` | discover / semantic | business 的 Economy 预分析 | 有界候选和证据片段，可从 Evidence Graph 重建 |
| `shards/manifest.json`、`shards/portfolio.json` | shard | 分片恢复、项目级汇总 | 分片任务及汇总状态 |
| 五项业务主产物 | business | 审批、assess、plan、transform | 业务事实、Claim/Evidence、场景和缺口 |
| `BUSINESS_FUNCTIONS.json`、review、manifest | business | 增量抽取、人工审阅 | 函数索引及产物清单 |
| hazards、risk、uncertainty、preservation exceptions | business / decision / exception | Advisor、人工审阅和后续阶段 | 风险、未知项和人工决策历史 |
| `ASSESSMENT.md` | assess | approve、plan | 评估结论，审批绑定文件哈希 |
| `MODERNIZATION_BRIEF.md` | plan | approve、transform | 迁移计划，审批绑定文件哈希 |
| `evidence/ast/cpp-clang-semantic.json` | cpp-semantic / transform | C++ 转换 | Clang 证据 |
| transformations/<task-id> 下 IR、spec、change set、validation | transform | Advisor 与人工审阅 | 按转换任务隔离的结果 |

### 3.1 图模型边界

1. AST 是语法事实，不应由关系图替代。
2. EntityGraph 只在 discover/shard/semantic 路径中作为内存确定性中间模型；非分片流程从 AST 重建，分片流程只保留经过 checkpoint 与指纹校验的 `shards/<id>/entities.json` 缓存；工作区根目录不写 `entities.json`。SemanticGraph 只在 semantic builder 内存中构建。下游 business、assess、plan、Business Function extraction、legacy-hazards 统一读取 CodeEvidenceGraph。
3. CodeEvidenceGraph 是 EntityGraph / SemanticGraph 的归一化完整视图；graph、coverage、Semantic Queue、business、assess、plan、Business Function extraction 和 legacy-hazards 均以它作为下游关系证据输入。
4. Coverage Ledger 接收 DiscoverySnapshot、AST 和 CodeEvidenceGraph；它读取统一图的关系状态及 semantic 覆盖信息，但仍独立保存逐文件解析状态、排除和截断原因。
5. Semantic Queue 是 CodeEvidenceGraph 派生的有界候选视图，不是另一份完整图。

根目录 `entities.json` 已移除；分片缓存仅保存在 `shards/<id>/entities.json`，Semantic 阶段校验后在内存合并；非分片流程从 AST 构建 EntityGraph。`semantic-graph.json` 也不再持久化，其语义内容合并到 `code-evidence-graph.json` 的 `semantic` 区域。统一图 provenance 还保留 EntityGraph / SemanticGraph 的原始记录 ID，可从统一图追溯来源。下一步重点是建立固定 golden 语料，验证跨分片合并、精度/召回和 Coverage Ledger 一致性；再评估能否进一步消除 EntityGraph 的独立落盘。

## 4. Workspace State 与模板权威来源

| 内容 | 当前行为 | 结论 |
|---|---|---|
| `workspace-state.json` | 保存 schemaVersion、revision、context、tasks；persist 先写入 | 唯一 canonical 快照 |
| `context.json` / `tasks.json` | canonical 写入后写兼容镜像；快照不存在时作为旧工作区回退输入 | 非权威镜像，仍承担兼容读取 |
| Workspace Lock | `mutateLatestWorkspace` 短事务内重新加载最新快照并提交 | 保护状态 read-modify-write |
| Run Lock | 写入型 CLI 整条命令加锁 | 防止多个 CLI 并发覆盖工作区产物 |
| Task lease / heartbeat | `store.ts` 记录任务所有者、PID/host/token 与 heartbeat | 保护长任务所有权，不能与文件锁混为一谈 |

`ARTIFACTS.migrationPlan` 已删除；`modernizationBrief` 仍指向 `MODERNIZATION_BRIEF.md`。

`templates/working-folder` 当前不是初始化时的运行时读取源。初始化仍从 `store.ts` 内嵌的 INTENT、PREFLIGHT、BASELINE、agent-routing 模板和初始 entities 生成文件。静态副本与代码已漂移，例如 agent-routing 的 `maxSummaryChars` 分别为 6000 与 12000，agents/skills 条目也不同。`templates/working-folder/README.md` 仍称 `tasks.json` 是唯一任务状态来源，与 `docs/modernization-workflow.md` 中 canonical snapshot 的约定冲突。

删除任何模板副本前，必须确定唯一运行时来源，并验证源码运行、dist 运行、初始化和旧工作区迁移路径。

## 5. 文件系统与并发保护

| 模块 | 责任 | 保护 |
|---|---|---|
| `storage/safe-read.ts` | 安全根目录读取 | realpath、路径分段检查、逐级 lstat、符号链接拒绝、canonical root、O_NOFOLLOW、普通文件检查、字节上限 |
| `storage/artifacts.ts` | 工作区 / artifact 写、删、追加 | 路径分段、目录与文件 lstat、普通文件检查、临时文件 + rename；读取委托 safe-read |
| `storage/workspace-lock.ts` | 命名锁与 stale lock 回收 | open wx、owner token、PID/host、heartbeat、reclaim owner 校验 |
| `workspace/store.ts` | canonical 状态快照和任务 lease | revision、短事务锁、任务 lease 和 heartbeat |

safe-read 与 artifacts 在路径规范化、符号链接拒绝和根目录校验方面存在重复，但职责不完全相同。合并前必须覆盖 read、write、append、rename、remove、recursive delete 的 TOCTOU 边界；不得删掉 O_NOFOLLOW、大小限制或符号链接回归。

Run Lock、Workspace Lock、Task lease 分别作用于整条 CLI、短状态事务和长任务所有权。只有故障恢复测试证明语义等价后才允许合并。

## 6. 测试体系

| 套件 | 文件数 | 执行方式 | CI |
|---|---:|---|---|
| 默认 | 49 | `npm test` | 每次 push / PR |
| 扩展 | 23 | `npm run test:extended` | workflow_dispatch 手动触发 |
| 合计 | 72 | `npm run test:all` / `npm run verify:all` | 扩展 workflow |

扩展测试按文件名与默认套件存在同名情况，但同名文件仍有独立边界断言，不能按 basename 删除。已确认的扩展专项包括：

- artifacts：嵌套 shard 文件和路径穿越拒绝。
- audit-register：证据刷新后重新打开遗留风险决策。
- business-logic：代码围栏、非法源范围、CRLF 行号和属性大小写。
- business-reverse-engineering：超长多行模块上下文按行边界拆分。
- clang-frontend：编译数据库拒绝模糊变体和 Shell 运算符。
- config：Provider 默认值、共享模型覆盖、CLI 优先级和 fail-closed。
- contracts：Zod JSON Schema、一次格式修复、工作区 JSON 校验。
- language-adapters：语言/平台注册及扩展名冲突。
- mainframe-semantic：BMS、CSD、IMS、DCLGEN、MQ、JCL 续行与符号参数。
- modernization：截断覆盖、长上下文、Specialist 摘要预算和瞬时重试。
- preflight / preservation exceptions：未回答字段阻断审批、例外绑定证据并要求人工批准。
- retry-policy / routing / structured-output：瞬时错误重试、Profile 路由、结构化输出边界。
- run-logger / scanner / semantic / skills：敏感信息不落日志、主机源码扫描、多来源证据及 Skill 门禁。
- tencent：WorkBuddy 本地代理认证、流式输出限制和统一字符预算。
- transformation-cobol-java / cpp / validation：数据布局 fail-closed、共享 IR、多目标适配及目标语法校验。
- workspace：任务恢复和显式版本迁移。

扩展目录中不少用例是独立故障模式，而不是重复快照。后续只可合并完全重复的断言；拒绝路径、迁移失效、安全边界和输入上限仍须保留。

默认 CI 使用 Ubuntu、Node.js 26、npm ci、固定 CardDemo commit（`59cc6c2fd7ebd7ef7925cad552a01a4b8b6e4d5e`），运行 verify、analysis/frontend evaluation 和 dist CLI help smoke test。扩展 CI 为手动 workflow，运行 verify:all。

### 6.3 基线后的测试门禁调整

2026-12-24 将 `contracts`、`preflight`、`preservation-exceptions`、`behavior-baseline`、`legacy-hazards` 五个测试文件从扩展套件迁入默认套件，未删除测试。当前执行套件分布为 49 个默认测试文件、23 个扩展测试文件，合计仍为 72 个；上面的 44/28 是建立基线时的初始分布。

## 7. Parser 构建路径

| 脚本 | 当前行为 |
|---|---|
| dev | 先运行 COBOL prepare，再用 tsx 启动 CLI |
| build | 先 prepare，再运行 tsc |
| test | 先 prepare，再运行默认测试 |
| test:extended | 先 prepare，再运行扩展测试 |
| start | 先 prepare，再以 Node 启动 dist CLI |
| verify | build + test，因此 prepare 执行两次 |
| verify:all | build + test:all，prepare 最多执行三次 |

`prepare.ts` 通过 `npx --yes --package=tree-sitter-cli@0.27.3` 下载 Tree-sitter CLI；C++ grammar 通过 `npm install --prefix .tmp/tree-sitter-cpp tree-sitter-cpp@0.23.4` 安装，复制 tags query 并生成 WASM。它们没有作为根 `package.json` 的直接依赖声明。普通 dev/build/test/start 可能触发网络下载，`npm ci` 本身不能保证 parser 准备过程离线可用。

`.gitignore` 仍有 Angular 遗留条目；COBOL 的 grammar.json 和 node-types.json 忽略路径与实际跟踪路径（`src/parsers/cobol/src/`）不一致。修复前应区分源文件、生成文件和当前跟踪资产，不可直接删掉语法元数据。

## 8. 下一阶段清理候选

| 候选 | 已确认现状 | 下一步 |
|---|---|---|
| CLI 巨型入口 | `src/cli.ts` 约 1543 行，混合参数、命令分派、审批和阶段流程 | 固定命令 contract 与回归后，按少数领域处理器收敛；不拆成微文件 |
| 多图持久化 | 根级 EntityGraph / SemanticGraph / CodeEvidenceGraph 历史上同时存在 | 已移除根级 EntityGraph 和独立 SemanticGraph；只保留 CodeEvidenceGraph，另有受校验的分片内部缓存 |
| 双份模板 | `store.ts` 内嵌模板与静态目录存在内容漂移 | 选定唯一运行时来源后删除另一份 |
| 状态兼容镜像 | context/tasks 仍写入，旧工作区回退读取仍存在 | 查明外部消费者并制定兼容退出周期；不可只删写入 |
| artifact 别名 | `migrationPlan` 只定义未使用 | 可在后续独立小提交删除 |
| 文件安全原语 | safe-read 与 artifacts 有重叠实现 | 先补跨 API 的 symlink、TOCTOU 和大小上限测试再抽共用底层 |
| Parser prepare | 启动、构建、测试隐式下载且重复执行 | 单独执行阶段 6，保证普通测试离线可复现 |
| Angular ignore | 当前 package 和源码树无 Angular 构建 | 进一步核对历史资产后清理规则 |
| 扩展测试 | 多数是独立边界测试 | 不按数量删减，只合并完全重复断言 |

明确保留：符号链接拒绝、canonical root、O_NOFOLLOW、文件大小上限、证据 provenance/revision、审批哈希失效、Coverage 缺口、人工处置、分片失败 drain、任务 lease 和单写入者约束。

## 9. 阶段 0 完成情况

阶段 0 的 CLI 命令入口、图与产物读写、Workspace State 权威来源、测试分层、Parser 构建和 CI 路径已建立基线。

下一批先执行阶段 1 与阶段 8：

1. 为 EntityGraph、SemanticGraph、CodeEvidenceGraph 和 Coverage Ledger 建立固定 golden 语料及节点、关系、coverage 指标。
2. 逐项迁移 business、assessment、plan、graph、coverage、queue 消费者到稳定 Evidence Graph 查询契约；AST 与 Coverage 保留独立职责。
3. 在不放宽断言的前提下，将独立故障模式纳入默认门禁；扩展套件只保留真实低频、慢速或外部环境场景。
4. 每次迁移一个消费者并验证，不一次性删除多个图文件。

本轮不继续扩张 Python 特例。Python adapter 只在阶段 2 对照通用模块绑定契约审查；没有第二种语言的真实 fixture 复用之前，不新增语言专用分支。
