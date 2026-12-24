# 全仓库设计与实现清理计划

- 审计基准：`62ae073226cab77bb6e7c5451c9f2a8a1de8010f`（`main`）
- 日期：2026-12-23
- 基准 CI：[51327917049](https://github.com/saga/legacy-to-new/actions/runs/51327917049)
- 基准结果：159/159 默认测试通过；`evaluate:analysis`、`evaluate:frontends` 和 CLI 帮助检查通过
- 状态：阶段 0 已完成；阶段 1 已完成统一图信息保真、主要消费者迁移并停止 semantic-graph.json 重复持久化，旧图产物退出仍待完成；阶段 4 已完成一个死配置清理和状态文档修正；阶段 8 已提升五类关键门禁至默认 CI。

## 1. 目标

本轮不是重写架构，也不是机械减少文件数或代码行数。目标是降低实现和维护成本，减少重复的数据模型、状态、流程和配置，同时保留保护正确性与安全性的机制。

清理完成后应达到：

1. 每类事实只有一个明确的权威来源；派生数据可以重建。
2. 每层只有清晰职责；语言、平台和模型供应商差异留在适配边界。
3. 当前可执行能力与未启用的路线图分离。
4. 模型调用与审查轮次有明确增量价值；默认流程不重复做同一判断。
5. 缓存、审批失效、覆盖率、安全读取和人工决策仍有可验证保护。
6. 构建与测试可复现；正常启动不隐式下载或生成解析器工具链。
7. 文档、Skill、模板、CLI 和实现只有一套当前事实说明。

**不以拆成更多小文件作为目标。** 只有独立职责、独立测试或独立替换边界才拆分；否则优先合并或删除重复层。

## 2. 审计发现

| 范围 | 当前观察 | 初步判断 |
|---|---|---|
| 仓库规模 | 63 个 TypeScript 源文件、72 个测试文件（44 个默认 + 28 个扩展）、19 份 ADR、44 份一方文档、20 个 Skill、14 个模板文件 | 文件数不等于复杂度，但权威来源和启用状态需要整理 |
| CLI | `src/cli.ts` 约 1,543 行，直接依赖多个核心域，兼任参数、命令分派、业务阶段、审批、转换和状态 | God module，应收敛为薄入口和少量命令域处理器 |
| 图系统 | AST、EntityGraph、SemanticGraph、CodeEvidenceGraph、Coverage Ledger、Semantic Queue 并存 | 需要确认哪些必须持久化，避免多份完整图重复保存和映射 |
| 模型流程 | Assessment 为 4 个 Specialist 加综合，Plan 为 3 个 Specialist 加综合；两者随后又运行 Advisor 多视角审查 | 审查轮次叠加，需用固定语料证明增量价值 |
| 工作区 | workspace-state.json 为权威快照，context.json/tasks.json 仍写兼容镜像；store.ts 与 templates 目录重复维护模板 | 同一状态和模板有多个事实源 |
| 并发与状态 | Run Lock、短事务 Workspace Lock、任务 lease 和 heartbeat 同时存在 | 可能重复保护，须先验证故障恢复边界 |
| 文件系统 | safe-read.ts 与 artifacts.ts 分别实现路径、符号链接和安全读写检查 | 可统一底层原语，不能削弱保护 |
| Parser 构建 | dev/build/test/start 均会 prepare；prepare 通过 npx/npm 下载固定版本工具或语法 | 构建不够明确、可复现、离线友好 |
| 语言覆盖 | 多个 grammar 已注册，但并非每种语言都有 tags 查询、符号提取、模块绑定或编译器语义 | 必须分级报告能力，不能把语法解析当完整语义支持 |
| Skill/测试 | 工作流有多个 disabled 阶段；44 个默认测试文件和 28 个扩展测试文件分开执行 | 运行态与路线图混杂；默认/扩展测试边界需重排 |
| 文档 | ADR、行动清单、Spanner 计划、历史审计、实验报告、架构 Markdown/HTML 有交叠 | 需要唯一当前入口，历史资料独立归档 |

### 2.1 已确认的重复点

- store.ts 内嵌 INTENT、PREFLIGHT、BASELINE、路由与空图模板，templates/working-folder 又有一套静态副本；当前代码没有把模板目录作为运行时来源。
- workspace-state.json 已是 canonical 状态，但 context.json/tasks.json 仍被重复写入；模板 README 仍称 tasks.json 是唯一任务状态来源。
- ARTIFACTS 中 migrationPlan 与 modernizationBrief 指向同一个 MODERNIZATION_BRIEF.md。
- Plan Advisor 输入清单重复列出 PRESERVATION_EXCEPTIONS.json。
- .gitignore 保留 Angular 遗留条目；COBOL 生成文件的忽略路径与实际嵌套目录不完全匹配。
- 架构图同时维护 Markdown 与 HTML；部分架构 README 仍为英文。
- project-audit-2026-12-21.md、REPORT1222.md 和 temp 中报告包含旧提交、旧测试数量和旧实现状态，应作为历史快照。
- docs/reference 中包含用户要求保留的第三方上游镜像和媒体资源；本轮不把它们当作自有实现删除或改写。

### 2.2 不能当作冗余删除的保护

- 符号链接拒绝、canonical root、普通文件检查、O_NOFOLLOW 和大小限制。
- 源码版本、文件指纹、缓存版本、证据新鲜度及审批失效。
- Coverage 对未支持、未解析、语法错误、截断和非 AST 文件的区分。
- unresolved/inferred/ambiguous/resolved 证据等级及 resolver provenance。
- 业务 Claim/Evidence、人工审批、保真例外和风险历史。
- 当前稳定生产行为优先、未授权不改变业务行为。
- 分片失败 drain、单写入者和可恢复任务状态。
- 不执行目标仓库脚本、不自动删除 dead-code 候选、不把静态候选伪装成运行时事实。

## 3. 清理后的目标边界

最少保留以下概念：

1. **Inventory + Coverage**：文件清单、类型、范围、未分析/排除/截断原因。
2. **AST**：Tree-sitter 原始语法事实和源码位置。
3. **Evidence Graph**：跨来源关系查询的统一视图；边保留来源、revision、resolution、confidence 和 resolver provenance。
4. **Language/Platform Adapters**：只负责将各自证据映射到统一图模型。
5. **Semantic Queue**：只存放确定性分析无法解决且确实需要模型判断的候选，不复制整图。
6. **Business Logic IR 与 Program IR**：分别表达业务规则和程序转换结构，二者职责不同，不强行合并。

目标是最多一个默认持久化、面向下游查询的完整关系图。AST 和 Coverage 仍然独立；CodeEvidenceGraph 是唯一根级持久化关系图。EntityGraph 仅保留为内存模型和按 shard 的内部缓存，SemanticGraph 仅保留为内存模型。

语言适配器负责语言语法、导入导出和模块定位；通用图解析器只处理绑定、可见性、候选和歧义。**不再继续扩张 Python 特例**；先审查当前 Python adapter 是否最小必要，再用 Java 或 Go 的真实模块场景验证通用契约。

模型流程目标是一次有结构化输入/输出的主分析，必要时再触发有限的独立质疑。Advisor 多视角审查保留给高风险或显式请求，不默认对每阶段、每分块重复审查。人工审批继续独立于模型。

## 4. 分阶段计划

### 阶段 0：建立基线与依赖地图（P0）

- [x] 2026-12-24 完成：CLI 命令入口、图与产物读写、状态权威来源、测试分层、Parser 构建和 CI 路径已记录，详见 [清理基线与依赖地图](cleanup-baseline-2026-12-24.md)。

- 为每条 CLI 命令建立入口、工作流步骤、服务函数、产物和审批依赖映射。
- 为每个图、索引、队列列出生产者、消费者、文件路径、缓存键、revision 和失效规则。
- 为 Workspace State、业务 artifacts、风险/不确定性、Advisor 和审批建立数据权威表。
- 将扩展测试分为唯一覆盖、与默认重复、外部环境依赖和慢速回归。
- 记录 parser 工具下载、生成资产、npm scripts 和 CI 实际路径。
- CardDemo 固定 commit 作为主回归基线；Bank of Z 历史报告只作为问题线索，重新验证后才认定为当前缺陷。

交付物：命令调用图、产物读写矩阵、测试覆盖矩阵、构建依赖清单和删除候选清单。每个删除候选都必须回答谁在使用、删除后影响什么、哪个测试证明不回归。本阶段不删代码。

### 阶段 1：统一数据和图模型（P0）

- [x] 2026-12-24 停止单独持久化 `semantic-graph.json`；`semantic` 命令写入 `code-evidence-graph.json`、`coverage-ledger.json` 和 Semantic Queue，并删除工作区旧语义图文件。

- [x] 2026-12-24 完成 Evidence Graph 信息保真：保留模块导出/绑定/resolver、显式解析状态、跨仓库身份、SemanticGraph unresolved/platform/COBOL findings/coverage；统一节点合并保留 AST 完整源码范围。
- [x] 2026-12-24 完成第一批消费者迁移：assess、plan、business 主模型、Business Function 行范围索引、legacy-hazards imports/热点/共享表查询改用 CodeEvidenceGraph；统一图 provenance 保留两类旧图的原始节点/边 ID。
- [x] 2026-12-24 收敛关系图持久化边界：删除根目录和工作区模板中的 `entities.json`；非分片 Semantic 从 AST 内存重建 EntityGraph，分片 Semantic 校验源码输入及缓存指纹后重组分片图；保留 `shards/<id>/entities.json` 作为内部增量缓存。工作流升至 v7，旧工作区显式迁移并重新执行图阶段。

- 确立一个默认持久化和查询的 Evidence Graph 契约。
- Tree-sitter、Clang、SCIP、COBOL/JCL 和 Runtime 适配器把证据映射到统一模型。
- 为 CodeEvidenceGraph、AST 与 Coverage Ledger 建立固定 golden corpus；继续验证跨分片合并、节点/关系精度与召回、resolution 分类和 coverage 一致性。
- Coverage 只负责文件覆盖；图只负责关系状态和来源，避免重复计数。
- Semantic Queue 变成图查询结果的轻量视图。
- 保留 AST 原始事实和源码位置。

验收：固定 golden 语料的节点/关系、精度/召回和 unresolved/ambiguous 不退化；缓存与分片合并正确；下游查询依赖一个稳定 API；旧工作区显式迁移且不丢失来源/审批。

### 阶段 2：收敛模块绑定和语言适配（P1）

- 检查 AstModuleBinding/AstImport 的 moduleLevel、moduleCandidates、exportPolicy、targetResolution、memberPath 的真实消费者。
- 删除无消费者或不能被第二种语言验证的字段与分支。
- Python 只保留必要 adapter；动态导出和运行时副作用不做静态猜测。
- 用一个真实 Java 或 Go 模块绑定场景验证通用契约；如果无法复用，缩小契约，不再增加语言 if/else。
- 把 grammar 可加载、语法解析、声明/调用点提取、模块绑定、compiler-grade semantics 分级展示。

验收：EntityGraph 核心不再按语言分叉；至少两种语言通过同一 contract；未知情况保留为 unresolved。

### 阶段 3：精简 CLI、Agent 与 Advisor（P1）

- CLI 收敛为参数解析、命令分派和统一错误处理；按少量领域处理器移动命令逻辑，不做微文件拆分。
- Service 中的证据压缩、Specialist 调用和文档渲染形成少量稳定边界。
- 对当前多角色+综合与精简主分析+一次独立质疑做固定语料 A/B，比较质量、人工修正、请求数、token 和耗时。
- Advisor 改为风险触发或显式启用；保留 unavailable/disabled 时的人工处置门禁。
- 删除重复证据输入、重复上下文读取、重复序列化和无用途摘要层。
- 保留结构化输出校验、来源摘要和审批哈希。

验收：默认模型请求与上下文大小下降；业务发现质量不退化；高风险门禁有效；产物可复核。

### 阶段 4：收敛工作区状态、模板和审批（P1）

- [x] 2026-12-24 删除无消费者的 `ARTIFACTS.migrationPlan` 别名，并修正模板 README 对 `workspace-state.json` 权威快照及 `context.json` / `tasks.json` 兼容镜像的描述；模板唯一来源仍待确定。

- workspace-state.json 继续作为唯一权威快照；context.json/tasks.json 作为有期限的兼容镜像，查明外部消费者后逐步退出。
- 选择唯一模板维护源。优先评估 templates/working-folder 为唯一模板源，由初始化过程加载；删除 store.ts 中重复模板常量。若打包条件不支持，则反向选择代码常量并删除静态副本，不能两边同时维护。
- 删除静态 tasks.json 中与 Workflow Skill 重复的整套任务定义；任务图由当前 Workflow Skill 生成。
- 统一模板 README、AGENTS、Skill 与 canonical state 的表述；工作流升级继续显式迁移。
- 审查 Run Lock、短事务 Lock、任务 lease/heartbeat；证明恢复边界后再删冗余层。
- 清理重复 artifact key 和重复 Advisor 输入。不同领域的 Claim 审核、Advisor 处置、风险决定和任务审批仍保留各自语义。

验收：一个状态权威源、一个模板权威源；迁移可回滚；并发与进程中断测试通过。

### 阶段 5：合并安全文件系统原语（P1）

- 将路径分段校验、canonical root、lstat、普通文件、O_NOFOLLOW、大小限制和原子写入收敛到共享底层原语。
- safe-read 与 artifacts 保留领域 API，但不再各自维护近似的安全实现。
- 重点审计 append、rename、remove 和 recursive delete 的 TOCTOU 边界。
- 区分短元数据事务锁和整个 mutating CLI 锁；只有证明重复后才删除锁层。

验收：符号链接、路径穿越、并发写入和崩溃恢复测试全部保留并通过。

### 阶段 6：Parser 构建与依赖管理（P1）

- 将 parser 生成从 dev/build/test/start 隐式前置行为改为显式准备/构建步骤。
- 将 Tree-sitter CLI 和 C++ grammar 纳入固定依赖/锁文件，或采用版本固定、内容可校验的生成资产。
- 普通 npm test 使用已准备的资产，不应无条件执行 npm install/npx；生产 start 不依赖 tsx 或 TypeScript compiler API。
- 修正 .gitignore 中 Angular 遗留规则及 COBOL 生成路径；明确 WASM/grammar/node-types 的源文件、生成件和缓存身份。
- 在干净 checkout、Node 26、Linux CI 和本机环境验证可复现与离线行为。

验收：锁文件安装、显式 parser setup、build、test、dist CLI 各自职责明确；重复运行不重建未变化资产。

### 阶段 7：整理 Skills、文档、ADR 和历史材料（P2）

- 建立唯一当前架构与运行手册入口；ADR 保留历史，不逐篇改写已接受决策。
- 将 Spanner 计划、静态分析 action list 与审计报告标注为当前状态或历史快照，避免重复维护能力状态。
- 未启用工作流阶段只保留简短路线图定义；有真实执行器和测试前，不为其长期保留完整运行时预留与冗长模板。
- 对工作流未引用且 CLI 也未加载的 Skill，先查调用再合并/归档/删除。
- 第三方 reference 与 research 原样归档；大体积媒体只有在确认引用价值和许可后才另行决定。
- 标记历史实验报告；修复自有文档语言和 HTML/Markdown 双维护问题。

验收：一份当前设计说明、一份当前状态入口、一条明确工作流入口；第三方来源与历史证据仍可追溯。

### 阶段 8：测试体系与真实项目验证（P0 持续门禁）

- [x] 2026-12-24 将 contracts、preflight、preservation-exceptions、behavior-baseline、legacy-hazards 五类关键门禁提升到默认 CI（49 个默认、23 个扩展、合计 72 个测试文件）。
- 对剩余 24 个扩展测试逐项分类；删重复断言，不删独立故障模式覆盖。
- 将状态机、审批失效、Coverage、安全读取、图缓存、分片失败 drain 和关键转换回归纳入默认 CI。
- 仅将确有外部环境/慢速原因的测试留在手动扩展套件。
- 默认 CI 保持 build、核心回归、评估脚本和 CLI 启动 smoke test。
- CardDemo 固定 commit 作为主回归；Bank of Z 问题经最小复现和当前代码验证后纳入 fixture。
- 真实大型仓库基准记录源码版本、配置、Node/runner、LOC、文件数、RSS、时间、图规模和缓存复用率；合成测试不能代替真实项目承诺。

验收：默认 CI 保护核心不变量；扩展测试有明确频率；性能和质量结论可复现。

## 5. 推荐顺序

| 优先级 | 阶段 | 原因 |
|---|---|---|
| P0 | 阶段 0 基线与依赖地图 | 先确认消费者与权威来源，避免误删 |
| P0 | 阶段 1 图与证据模型 | 重复图模型会向所有下游传播 |
| P0 | 阶段 8 测试门禁 | 为每次删减提供保护 |
| P1 | 阶段 3 CLI/Agent/Advisor | 主要代码复杂度和模型成本集中处 |
| P1 | 阶段 4 Workspace State/模板 | 消除多份状态与模板事实源 |
| P1 | 阶段 5 文件安全/锁 | 合并重复实现并保持安全边界 |
| P1 | 阶段 6 Parser 构建 | 去掉隐式下载和生成步骤 |
| P1 | 阶段 2 语言适配 | 用第二种语言验证通用契约 |
| P2 | 阶段 7 文档/ADR/Skill | 最后清除漂移，避免与代码同时变动 |

阶段 0 完成并冻结基线后，阶段 1 与 8 先开展；每个阶段单独提交和验收，不做一个巨大清理提交。

## 6. 删除与保留候选

| 候选 | 初步处理 | 删除前条件 |
|---|---|---|
| store.ts 与静态模板重复 | 保留一个模板源 | 初始化、打包、旧工作区迁移测试 |
| context/tasks 镜像 | 逐步退出，保留显式迁移 | 查明外部消费者并提供迁移周期 |
| 重复完整图产物 | 合并或改为内部输入 | 所有 CLI/Skill/业务消费者迁移 |
| 默认多轮 Advisor | 改为风险触发/显式启用 | 固定语料质量 A/B |
| 未启用阶段运行时预留 | 移至路线图 | 证明没有当前命令或测试依赖 |
| 无消费者的模块字段/Python 特例 | 删除/简化 | 第二语言验证统一 contract |
| Angular ignore 条目 | 删除 | 确认无残留构建依赖 |
| 重复 HTML 图/过期文档 | 生成或归档 | 建立唯一图源与历史入口 |
| 扩展测试重复项 | 合并 | 保留独立故障模式覆盖 |
| docs/reference 上游镜像 | 暂不删除 | 用户既有要求、引用价值和许可审查 |

## 7. 执行规则

1. 先查调用和产物消费者，再删除实现；不以代码行数下降作为成功指标。
2. 不改变 CLI 命令、工作区结构或 artifacts 名称，除非提供显式迁移策略。
3. 每次删减前保留或补充失败测试；不得放宽断言或降低 Coverage 门槛来让 CI 变绿。
4. 直接在 main 小批提交，不创建分支；每批提交后检查 GitHub Actions 实际结果。
5. 所有一方文档、Skill、模板、CLI 提示和注释使用简体中文。
6. 不清理目标遗留系统代码，不自动删除 dead-code 候选。

## 8. 当前建议

阶段 0、首批消费者迁移及根级 EntityGraph 持久化清理已完成，详见 [清理基线与依赖地图](cleanup-baseline-2026-12-24.md) 与 ADR-0020。下一步先冻结图模型 golden 语料和测试门禁，再推进语言级语义提取、容量验证及 CLI 收敛；保留 EntityGraph 分片内部缓存，不恢复根级整图产物。
