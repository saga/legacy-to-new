# SpannerCG 分析方法吸收计划

- 项目：`legacy-to-new`
- 目标分支：`main`
- 建立日期：2026-12-23
- 参考项目：[cloudspannerecosystem/spannercg](https://github.com/cloudspannerecosystem/spannercg)
- 本计划基线：`legacy-to-new` main @ `bae0855c51afa0c2ebf09558233f36704d735ed3`
- 原则：只吸收适合遗留系统现代化的分析方法，不复制 SpannerCG 的产品形态、云端数据库或语言专属实现。

## 1. 目标与范围

在现有 `Scanner → AST → EntityGraph / SemanticGraph → CodeEvidenceGraph → Business Reverse Engineering` 架构上，增强大型遗留仓库的代码清点、跨语言语义解析、动态关系发现和 Agent 查询体验。

本计划不以重建一套通用代码图产品为目标。代码图是遗留系统反向工程的证据基础，最终必须服务于业务逻辑还原、数据依赖识别、运行行为理解、风险控制和现代化迁移。

### 1.1 设计原则

1. 确定性分析优先：文件清点、语法结构、符号位置和可证明的关系由扫描器、解析器、编译器及确定性规则提供。
2. 分层语义证据：Tree-sitter 提供结构事实；编译器 / LSP 提供更强的符号绑定；动态解析与静态模式只提供有明确来源和置信度的候选。
3. 不确定性必须显式：保留 `resolved`、`inferred`、`ambiguous`、`unresolved`；不得把未知解释为不存在，也不得将候选关系包装成已确认事实。
4. 统一查询、保留原始证据：CodeEvidenceGraph 是查询与证据组织层，不取代 AST、EntityGraph、SemanticGraph 及原始外部证据。
5. 受限与可审计：图遍历、上下文、模型输入、文件读取和结果数量均有上限；节点、边和 Claim 必须可追溯到源码位置、来源版本及分析器。
6. 业务优先：不得为了追求通用调用图覆盖率而牺牲 COBOL、Copybook、JCL、CICS、IMS、SQL、作业调度及业务数据血缘分析。
7. 不引入无必要的运行时基础设施：不引入 Graphify、SpannerCG CLI / MCP 服务或 Google Cloud Spanner 作为运行时依赖。

## 2. 当前能力核验（Done / Partial）

以下状态依据本计划基线的代码和文档核对，而不是仅根据 README 的功能宣称。

| 状态 | 能力 | 当前实现与核验位置 | 说明 |
|---|---|---|---|
| [x] Done | 仓库文件清点与安全排除 | `src/discovery/scanner.ts` | 已清点文件、语言、构建系统、入口、清单；排除凭据、私钥、依赖目录、超大文件和符号链接，并记录截断。 |
| [x] Done | Tree-sitter AST 与解析覆盖 | `src/discovery/ast.ts`、`src/languages/registry.ts` | 已记录逐文件解析状态、符号、导入、调用及不支持扩展名。 |
| [x] Done | EntityGraph | `src/discovery/entity-graph.ts` | 已建立文件、符号、包和外部引用等节点，以及 contains / imports / depends_on / calls 等关系。 |
| [x] Done | 统一 CodeEvidenceGraph | `src/discovery/evidence-graph.ts` | 已合并 EntityGraph 与 SemanticGraph 的查询视图，并保留来源、解析状态、置信度和源码位置。 |
| [x] Done | 有界图查询 | `src/cli.ts`、`src/discovery/evidence-graph.ts` | 已提供邻居、影响范围和最短路径查询；有遍历预算与截断信息。 |
| [x] Done | 统一覆盖率账本 | `src/discovery/coverage-ledger.ts` | 已覆盖 inventory、AST、图关系解析情况和分析缺口；支持摘要及逐文件查看。 |
| [x] Done | 分片缓存与指纹失效 | `src/discovery/shards.ts` 及相关 checkpoint 实现 | 已区分 AST / parser、EntityGraph builder、repository resolution 指纹，复用未变化分片。 |
| [x] Done | 外部语义证据导入 | `src/semantic/graph.ts`、`docs/semantic-evidence-and-outcomes.md` | 已提供规范化 compiler、LSP、runtime、跨仓库证据导入；导入 JSON 不代表工具已自动运行。 |
| [x] Done | COBOL 专项证据 | `src/semantic/graph.ts`、`src/parsers/cobol/` | 已有自有 COBOL Tree-sitter WASM 语法、数据声明层级和有限字段读写候选；复杂数据流仍不完整。 |
| [x] Done | Economy 语义预分析基础 | `docs/adr/0018-deterministic-code-evidence-graph-and-economy-preanalysis.md`、相关实现 | 已有有界候选队列、证据包、结构化输出校验和独立 economy 路由。 |
| [~] Partial | 文件角色分类 | `src/discovery/scanner.ts` | 已有目录、文件和安全类别排除，但尚未完整区分 source / test / fixture / generated / configuration / resource / legacy artifact 等分析角色。 |
| [~] Partial | 调用关系绑定 | `src/discovery/entity-graph.ts`、`src/semantic/graph.ts` | 已保守绑定部分唯一目标；复杂导入别名、重载、函数指针、虚派发、动态注册、跨程序调用仍有缺口。 |
| [~] Partial | 编译器 / LSP 精确关系 | `src/semantic/graph.ts`、`cpp-semantic` 命令 | 已有外部证据导入及 C++ Clang 前端入口，但尚未形成统一的原生 SCIP 适配和覆盖分区策略。 |
| [~] Partial | Agent 友好的图探索 | `graph neighbors / impact / path` CLI | 已有基础查询命令，但尚无一次请求即可聚合源码、调用路径、依赖和影响范围的统一 Explore 接口。 |
| [~] Partial | 证据新鲜度 | Shard fingerprint、Artifact Manifest、审批失效机制 | 已有上游变化失效与审批保护；尚需将图索引 revision、新鲜度及查询期间的源码漂移明确反馈给 Explore 使用者。 |

## 3. 实施计划

### 阶段 A：Repository Census 与文件角色模型（P0）

目标：在现有 Scanner 上增加文件角色识别和可审阅的索引范围建议，不再另建扫描器。

- [ ] A-01：扩展扫描结果，为每个文件增加稳定的角色分类：`source`、`test`、`fixture`、`generated`、`configuration`、`resource`、`legacy-artifact`、`unknown`。
- [ ] A-02：角色分类与语言识别分离。一个文件同时保留语言 / 扩展名 / 角色 / 排除状态等元数据，不以角色替代语言。
- [ ] A-03：加入测试代码与测试数据的区别。测试源代码默认保留；Fixture、Mock、Snapshot 等数据目录作为可审阅排除建议，不可不加区分地排除整个 test 目录。
- [ ] A-04：把 COBOL Copybook、JCL / PROC、BMS、CSD、PSB、DBD、DDL、DCL、汇编及调度器文件标记为 legacy artifact；除安全或用户明确配置外，不按普通生成文件排除。
- [ ] A-05：识别常见生成代码特征（路径、文件头、生成器标记和项目配置），分类规则必须可解释、可测试；低置信度时标记 `unknown`，不自动排除。
- [ ] A-06：在 `coverage-ledger.json` 增加按角色统计、排除建议、排除原因和样例路径；报告总数应能与 inventory 数量对账。
- [ ] A-07：在固定夹具仓库上增加回归测试，覆盖同名测试代码 / fixture、嵌套生成目录、Copybook、符号链接、凭据及扫描截断。
- [ ] A-08：README 与扫描文档同步角色定义、默认策略和人工覆盖方式。

验收条件：
- 每个纳入清点的文件都有角色状态，未知类型不丢失。
- 测试源代码不会因为位于 test 目录而整体被排除。
- Copybook / JCL 等遗留资产不会被通用 fixture / generated 规则误排除。
- 分类结果和所有排除项可追溯、可复现；同一源码快照重复扫描结果稳定。

### 阶段 B：编译器证据与 SCIP Adapter（P1）

目标：吸收 SpannerCG 的 SCIP Overlay 分工，复用当前 SemanticGraph / CodeEvidenceGraph，不复制其数据库和图存储实现。

- [ ] B-01：定义统一的编译器索引 Adapter 契约，将 SCIP 定义、引用、调用、继承等记录映射为现有语义证据格式。
- [ ] B-02：以源码 revision、工具名称 / 版本、artifact digest、文件路径及符号位置绑定 SCIP 输入。
- [ ] B-03：生成逐文件 coverage map，区分 covered、uncovered、invalid、stale；同时报告定义 / 引用未匹配数量。
- [ ] B-04：对 SCIP 已覆盖文件采用编译器关系作为该文件跨文件引用解析的权威来源；不得再由名称匹配器覆盖或重复生成相互矛盾的关系。
- [ ] B-05：对未覆盖文件保留当前保守解析路径；不得把 SCIP 未覆盖误报为无引用。
- [ ] B-06：优先评估 Java、TypeScript / JavaScript、Python、Go、Rust 等适用工具链；每种语言必须有真实样例、版本约束和覆盖测试。
- [ ] B-07：对 C / C++ 比较 SCIP 与现有 Clang `compile_commands.json` 路径，避免重复实现；宏配置、编译单元覆盖和平台差异必须保留。
- [ ] B-08：COBOL 不假定存在可直接使用的 SCIP 编译器索引；继续使用专用 Tree-sitter、Copybook / 编译清单 / 编译器诊断和主机运行证据。
- [ ] B-09：增加同一文件“有 SCIP / 无 SCIP / SCIP 失效 / 源码 revision 不一致”的对照测试。
- [ ] B-10：更新第三方 Notices 和技术文档；只借鉴公开设计或实现协议，若复用代码则先核对 MIT 许可并保留归属。

验收条件：
- SCIP 只提升其实际覆盖范围内的证据等级。
- 同一文件不会同时存在由 SCIP 和名称猜测得出的冲突权威关系。
- 覆盖缺口、无效输入和旧 revision 均显式报告。
- 没有 SCIP 的运行环境不影响现有分析流程。

### 阶段 C：Dynamic Resolution 与语言专用解析策略（P1）

目标：参考 SpannerCG 的多策略 Resolution 架构，解决当前静态调用图中可明确识别的动态关系缺口。

- [ ] C-01：建立独立 Resolver 接口及统一候选结果结构，隔离通用名称匹配和语言专用规则。
- [ ] C-02：实现函数引用 / 回调候选提取与绑定，记录注册点、传递点、调用点和证据路径。
- [ ] C-03：实现 C / C++ 函数指针候选解析；只有可证明的赋值 / 初始化目标才建立候选边，无法覆盖的别名和间接写入保留 unresolved。
- [ ] C-04：基于 Clang 语义信息评估 C++ 虚函数、继承、重载及模板实例化的目标解析；Tree-sitter 名称匹配不得单独确认动态派发目标。
- [ ] C-05：解析导入别名、重新导出、命名空间、模块可见性和重载消歧；保留候选目标集合。
- [ ] C-06：识别框架注册、路由、依赖注入、事件监听及插件入口；每一种框架规则必须有适配器、版本范围和最小回归样例。
- [ ] C-07：COBOL 专项增加动态 CALL、静态 CALL、跨程序参数及返回值候选；Copybook 展开和 COPY REPLACING 单独处理。
- [ ] C-08：补充 COBOL PERFORM 段落 / SECTION 控制关系，并与 JCL JOB / EXEC / PROC、CICS TRANSACTION / PROGRAM、IMS PSB / DBD 关系衔接。
- [ ] C-09：所有 Resolver 结果保留来源、算法版本、源码位置、候选目标、置信度和 resolution；禁止隐式升级为 runtime observed。
- [ ] C-10：增加误报 / 漏报固定语料评估，按语言和关系类型报告 precision、recall、unresolved rate。

验收条件：
- 每种新解析策略均有正例、反例、歧义和缺失上下文测试。
- 未证实目标不被标记为 resolved。
- Resolver 失败不会丢失原始语法调用点。
- 解析策略可单独启用、禁用和统计，不将语言专属分支散落到通用主流程。

### 阶段 D：统一 Explore 查询接口与 Agent Skill（P2）

目标：参考 `spannercg_explore` 的单入口体验，让 Agent 用一次有界查询获取局部代码理解所需的主要证据。

- [ ] D-01：定义只读 Explore 输入：自然语言查询、节点 ID / 符号名、文件路径、可选起止节点、最大文件数、最大深度和结果预算。
- [ ] D-02：复用现有图索引，检索匹配节点并处理重名；重名时返回候选及其文件位置，不静默选取一个目标。
- [ ] D-03：在一次结果中聚合节点 / 文件、调用路径、caller / callee、相关数据与资源关系、影响范围、源码行号及 unresolved / ambiguous 项。
- [ ] D-04：源码摘录必须来自对应 revision，带路径和行号；返回的源码不得超出单文件 / 总字符预算。
- [ ] D-05：结果必须包含覆盖状态、遍历截断状态、来源和置信度；没有路径时区分“未发现路径”与“分析覆盖不足”。
- [ ] D-06：先实现 CLI `explore`，使用现有 graph query API；确认输出稳定后，再考虑只读 MCP 工具，不重复实现图查询引擎。
- [ ] D-07：新增或更新 Agent Skill，要求结构 / 调用链 / 影响范围问题优先使用 Explore；仅对图谱未覆盖文件再回退到 Read / Grep。
- [ ] D-08：COBOL Explore 示例覆盖交易入口 → PERFORM / CALL → SQL / 文件 → Copybook / JCL 等典型路径，并明确展示不确定点。
- [ ] D-09：加入 JSON 输出供后续 Business Function、Advisor 和报告使用；CLI 人类可读输出与 JSON 必须来自同一结果对象。
- [ ] D-10：对大图进行查询预算测试，防止高扇出节点、循环和大文件导致无界展开。

验收条件：
- 常见“某业务从哪里进入、调用哪些程序、访问哪些数据、修改影响什么”问题可用一个 Explore 请求获得局部证据包。
- 输出包含源码位置、路径、置信度、coverage 和 truncation。
- 接口只读，不执行目标仓库代码，不改写分析产物。

### 阶段 E：索引新鲜度、版本绑定与变更影响（P2）

- [ ] E-01：为 CodeEvidenceGraph Manifest 绑定 Git revision、源码文件摘要、Scanner / Parser / Resolver 版本及上游 artifact digest。
- [ ] E-02：Explore 检查图谱 revision 与当前源码 revision / 文件摘要；对修改、删除和未同步文件给出精确告警。
- [ ] E-03：按文件报告 stale / current / missing / not-indexed 状态；只对受影响文件回退直接读取，不把整张图判为有效或无效的二元状态。
- [ ] E-04：图构建器、解析器、语言适配器和 Resolver 版本变化时，按指纹使必要下游产物失效。
- [ ] E-05：确保图证据变化会触发 Business Function / Assessment / Plan 对应的 artifact invalidation 和重新审批。
- [ ] E-06：为删除文件、路径重命名、依赖关系消失和 revision 回退增加残留边回归测试。

验收条件：
- 过期源码不会被标记为当前证据。
- 变更影响能定位到具体文件及受影响下游产物。
- 不因无关文件修改而不必要地重建整个仓库。

### 阶段 F：质量基准与成本评估（P1，贯穿各阶段）

- [ ] F-01：准备固定的多语言基准仓库及 COBOL / JCL 专项脱敏样例，固定 commit 和预期答案。
- [ ] F-02：对 Census 分类、符号提取、调用关系、SCIP 覆盖、动态 Resolver、Explore 路径分别计算 precision / recall / coverage。
- [ ] F-03：比较纯 Tree-sitter、Tree-sitter + 现有保守绑定、增加编译器证据、增加 Dynamic Resolver 的质量和耗时。
- [ ] F-04：记录文件数、LOC、节点 / 边数量、RSS、耗时、缓存命中、查询延迟和截断比例。
- [ ] F-05：比较加入 Explore 前后的 Agent 文件读取数、上下文 token、调用次数、回答正确率和人工修正量。
- [ ] F-06：对 Economy Pre-analysis 采用固定语料 A/B；统计 Claim precision / recall、输入输出 token、请求数、失败数、人工复核量、总成本和总耗时。
- [ ] F-07：没有基准数据的能力不得宣称达到特定 LOC、准确率或成本节省指标。

验收条件：
- 所有性能及准确率结论都可复现，并关联基准版本。
- 质量提升不能只以节点 / 边数量增加来证明。
- 未达到评估门槛时保留 Partial / Blocked，不得标为 Done。

## 4. 明确不采用的方案

- [x] 不将 SpannerCG 或 Graphify 作为运行时依赖；继续维护项目自己的证据图和工作区。
- [x] 不引入 Google Cloud Spanner、远程图数据库或跨团队共享 Repository Registry；当前项目以本地、可审计的现代化工作区为核心。
- [x] 不用通用 Code Graph 取代 Business Function、Business Logic IR、风险登记、行为基线和人工审批。
- [x] 不将 Tree-sitter 语法调用等同于编译器解析后的真实调用。
- [x] 不将静态候选关系等同于运行时事实。
- [x] 不追求 COBOL 到新语言的机械 1:1 翻译；继续遵循双轨现代化策略：必要时保真迁移，业务语义清楚且适合重构时按目标架构重写。
- [x] 不为追随 SpannerCG 的技术栈而替换现有 Node.js / TypeScript、Zod、Tree-sitter、Clang 和 Artifact 工作流。

## 5. 实施顺序与依赖

建议按以下顺序推进：

1. 阶段 A（Census）先行，避免错误的文件语料污染 AST、图和后续模型上下文。
2. 阶段 B（Compiler / SCIP）与阶段 C（Dynamic Resolution）复用现有 SemanticGraph / CodeEvidenceGraph；先稳定来源和 coverage，再增加解析能力。
3. 阶段 D（Explore）基于稳定的图查询 API 构建，不另造一套图存储。
4. 阶段 E（Freshness）贯穿图产物、Business Function、Assessment 和 Plan。
5. 阶段 F（Evaluation）作为每个阶段的验收门槛，而不是最后补写的性能报告。

依赖关系：

```text
A Census
   |
   v
B Compiler / SCIP ----+
   |                  |
   v                  v
C Dynamic Resolution  E Freshness
   |                  |
   +--------+---------+
            |
            v
        D Explore
            |
            v
    Business / Risk / Plan

F Evaluation：贯穿 A—E
```

## 6. 当前完成状态

- [x] 已检查 SpannerCG 的 Census、Tree-sitter / SCIP 分工、Resolution、Graph Traversal、MCP Explore、增量 Sync 和 Agent Skill。
- [x] 已检查 legacy-to-new 的 Scanner、AST、EntityGraph、SemanticGraph、CodeEvidenceGraph、Coverage Ledger、ADR-0018 和 Static Analysis Action List。
- [x] 已确认不重复建设现有 Scanner、图模型、覆盖率账本、分片缓存和 Economy Pre-analysis。
- [x] 已建立本计划并区分 Done、Partial、Open。
- [ ] 阶段 A—F 的未完成实现及对应验收。

**状态口径：** 本文件的 [x] 仅表示相应现有能力已经核验，或明确的不采用决策已经形成；不表示阶段 A—F 的所有增强工作已经实施。任何 Open 项只有在代码、测试和可复现证据齐备后才能勾选 Done。
