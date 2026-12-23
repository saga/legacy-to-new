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
| [x] Done | 文件角色分类 | `src/discovery/file-classification.ts`、`src/discovery/scanner.ts` | 已区分 source / test / fixture / generated / configuration / resource / legacy-artifact / unknown；仅 Fixture 与生成代码提供排除建议。 |
| [~] Partial | 调用关系绑定 | `src/discovery/entity-graph.ts`、`src/semantic/graph.ts` | 已保守绑定部分唯一目标；复杂导入别名、重载、函数指针、虚派发、动态注册、跨程序调用仍有缺口。 |
| [~] Partial | 编译器 / LSP 精确关系 | `src/semantic/graph.ts`、`src/semantic/scip-adapter.ts`、`cpp-semantic` 命令 | 已有 SCIP JSON、revision 门禁、covered-file authority 和 Clang C++ 虚调用候选；真实多语言索引语料与跨工具链精度仍待验证。 |
| [~] Partial | Agent 友好的图探索 | `graph neighbors / impact / path` CLI | 已有基础查询命令，但尚无一次请求即可聚合源码、调用路径、依赖和影响范围的统一 Explore 接口。 |
| [~] Partial | 证据新鲜度 | Shard fingerprint、Artifact Manifest、审批失效机制 | 已有上游变化失效与审批保护；尚需将图索引 revision、新鲜度及查询期间的源码漂移明确反馈给 Explore 使用者。 |

## 3. 实施计划

### 阶段 A：Repository Census 与文件角色模型（P0）

目标：在现有 Scanner 上增加文件角色识别和可审阅的索引范围建议，不再另建扫描器。

- [x] A-01：每个扫描文件增加角色分类字段；由 `src/discovery/file-classification.ts` 提供确定性分类，Scanner 写入角色、置信度、原因和排除建议。
- [x] A-02：角色分类与语言识别分离；`ScannedFile.language` 与 `fileRole` 独立保存。
- [x] A-03：测试源码与 Fixture 分开分类；测试源码不产生自动排除建议，Fixture 仅产生建议。
- [x] A-04：Copybook、JCL / PROC、BMS、CSD、PSB、DBD、DDL、DCL、汇编和调度器文件分类为 `legacy-artifact`，不建议排除。
- [x] A-05：按目录和文件名识别常见生成代码；置信度为 medium，保留人工复核。
- [x] A-06：Coverage Ledger 新增 fileRoles 计数、样例和排除建议；文件清单摘要包含角色分类。
- [x] A-07：新增固定分类测试，覆盖源码、测试、Fixture、生成代码、配置、资源、Copybook 和 unknown。
- [x] A-08：同步本计划和语义证据文档，明确角色分类策略及不自动排除约束。

验收条件：
- 每个纳入清点的文件都有角色状态，未知类型不丢失。
- 测试源代码不会因为位于 test 目录而整体被排除。
- Copybook / JCL 等遗留资产不会被通用 fixture / generated 规则误排除。
- 分类结果和所有排除项可追溯、可复现；同一源码快照重复扫描结果稳定。

### 阶段 B：编译器证据与 SCIP Adapter（P1）

目标：吸收 SpannerCG 的 SCIP Overlay 分工，复用当前 SemanticGraph / CodeEvidenceGraph，不复制其数据库和图存储实现。

- [x] B-01：新增 `src/semantic/scip-adapter.ts`，将 SCIP JSON 导出映射到现有 SemanticGraph 导入边契约。
- [x] B-02：保留 SCIP producer、revision 和来源 artifact；导入时与当前 Git HEAD 比对，不匹配则拒绝索引关系，revision 缺失或 Git 不可用时不授予 authority。
- [x] B-03：Adapter 统计 documents、coveredFiles、coveredPaths、occurrences、boundReferences 和 unresolvedReferences；覆盖路径写入 SemanticGraph Coverage Ledger。
- [x] B-04：SCIP 关系作为独立 compiler 证据进入 SemanticGraph；revision 一致的 coveredPaths 启用文件级 authority，并抑制同文件较弱的语法 / 模式调用与引用猜测。
- [x] B-05：仅在 SCIP 文档覆盖且目标定义唯一时建立关系；未覆盖、无定义和多定义保留缺口。
- [~] B-06：Adapter 与 TypeScript 样例测试通过结构契约；尚未在真实 Java / Python / Go / Rust 编译器索引语料上做覆盖验收。
- [~] B-07：Clang AST 的继承、成员声明和 virtual 调用点已接入 SemanticGraph；可收集报告内的 override 候选并保留多目标歧义，尚未完成 SCIP 跨工具链精度、模板和多编译变体对照。
- [x] B-08：COBOL 不假定存在可直接使用的 SCIP 编译器索引；继续使用专用 Tree-sitter、Copybook / 编译清单 / 编译器诊断和主机运行证据。
- [x] B-09：已有 SCIP 成功导入、缺失定义、重复文档、非法路径、多重定义、revision 匹配 / 不匹配 / 缺失以及有 / 无 SCIP 的 covered-file 对照测试。
- [x] B-10：已更新第三方 Notices 与语义证据文档；本次只消费公开 SCIP JSON 格式和项目自有 Clang 报告，没有复制 SpannerCG 源码或增加第三方运行时依赖。

验收条件：
- SCIP 只提升其实际覆盖范围内的证据等级。
- 同一文件不会同时存在由 SCIP 和名称猜测得出的冲突权威关系。
- 覆盖缺口、无效输入和旧 revision 均显式报告。
- 没有 SCIP 的运行环境不影响现有分析流程。

### 阶段 C：Dynamic Resolution 与语言专用解析策略（P1）

目标：参考 SpannerCG 的多策略 Resolution 架构，解决当前静态调用图中可明确识别的动态关系缺口。

- [x] C-01：已定义 `DynamicResolver` / `DynamicResolverContext` 契约和默认 resolver registry；分析入口接受调用方注入策略列表，函数指针与 callback 策略分别带独立 ID / version。
- [~] C-02：函数指针绑定已按 AST 函数作用域隔离，同名局部变量不会跨函数污染；仍未覆盖块级遮蔽、跨函数别名、字段/容器别名和复杂控制流。
- [x] C-03：已识别 C/C++ 文件内函数指针唯一赋值与间接调用，并保留 medium-confidence inferred 候选及歧义状态。
- [~] C-04：Clang AST 已保留 virtual 调用点、接收者静态类型、基类和 override 候选；单份 Clang 报告中的多个翻译单元可共同参与类层次解析，并保留多 override 歧义。模板实例化、编译变体差异、跨报告 ODR/重复定义和运行时对象类型仍待真实项目验证。
- [~] C-05：已为相对路径 JavaScript / TypeScript ES Module 实现 named/default/namespace import、alias、local export、named/star/namespace re-export 与可见性检查；新增 Python 仓库内 from-import alias、namespace alias、star import（按字面量 `__all__` 或公开顶层符号）、带 `__init__.py` 包上下文的 `.utils` / `..common` 相对导入，以及顶层显式命名 from-import 模块再导出链（含包初始化文件别名导出）。Python 导出遵守静态 `__all__` / 公开名称，循环和多目标保留保护；`from . import name`、star-import 再导出、动态 `__all__`、namespace package、`sys.path` 和第三方安装包仍未覆盖。其它语言绑定、CommonJS、bare package、`tsconfig` path mapping、条件导出及动态 import 仍待适配。
- [~] C-06：回调注册已拆分为 DOM EventTarget、Node EventEmitter、RxJS Subscription 和 Promise chain 四个独立 API 家族 Resolver，分别保留 resolver ID / version；当前版本号代表识别规则版本，不推断项目实际框架版本，仍需真实框架版本矩阵和 API 兼容性语料。
- [~] C-07：除静态 CALL literal、PERFORM 段落和 unresolved 线索外，已支持 CALL identifier 经调用前同文件 MOVE 字面量及简单标识符链绑定；直线赋值按顺序覆盖，IF/EVALUATE 分支合并可能值并保留 ambiguous。仍未实现完整控制流/段落分析、复杂表达式、REDEFINES/存储重叠、跨程序参数/返回值传播和 COPY REPLACING。
- [~] C-08：已有 COBOL PERFORM、CICS、IMS 与 JCL JOB / EXEC / DD 关系；新增仓库级唯一 PROC 定义索引，支持 EXEC PROC=NAME、裸 EXEC procname 和嵌套 PROC 调用，可查询 JOB -> PROC -> nested PROC -> PGM。缺失/重复定义保留 unresolved/ambiguous；调用点参数覆盖显式报告 jcl-proc-parameter-override，不伪装已展开。PROC 参数递归展开、外部 PROCLIB、SET/PROC 多层符号覆盖、调度日历和跨系统调度入口仍待实现与真实主机语料验证。
- [x] C-09：SemanticGraph 统一为每条边补齐 resolver ID / version / strategy、resolution 和 confidence；Tree-sitter、SCIP、Clang、LSP、静态模式、COBOL/JCL、EntityGraph 及 OpenTelemetry runtime 均保留来源信息。unresolved / ambiguous 问题保留低置信度与候选目标；只有 runtime 证据标记为 observed。
- [x] C-10：新增动态关系固定夹具和 precision / recall / F1 度量；未覆盖的动态分派仍显式保留 unresolved。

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

- [x] F-01：新增固定 C++ 函数指针与 TypeScript 回调夹具，并覆盖多类 Census 文件角色。
- [x] F-02：新增关系 precision / recall / F1 纯函数及重复关系去重测试。
- [~] F-03：新增共享 golden 关系的 Tree-sitter / SCIP JSON / Clang AST adapter precision / recall / F1 对照 fixture，并在 CI 执行；当前输入是 adapter contract fixture，尚未覆盖真实 Tree-sitter parser、SCIP indexer、Clang 编译命令和大型多语言仓库的端到端比较。
- [x] F-04：新增评估脚本记录固定夹具耗时和 RSS 增量；该结果不是大型仓库容量基准。
- [ ] F-05：比较加入 Explore 前后的 Agent 文件读取数、上下文 token、调用次数、回答正确率和人工修正量。
- [ ] F-06：对 Economy Pre-analysis 采用固定语料 A/B；统计 Claim precision / recall、输入输出 token、请求数、失败数、人工复核量、总成本和总耗时。
- [x] F-07：评估结果显式标记夹具范围和限制，不推导未实测的 LOC、准确率或成本承诺。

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
- [x] 阶段 A（P0）：Repository Census 文件角色分类、覆盖账本和固定测试已实现。
- [~] 阶段 B（P1）：SCIP JSON revision 门禁与 covered-file authority 已实现；Clang 继承 / 成员 / virtual override 候选已接入；真实 Java / Python / Go / Rust 语料及跨工具链准确率仍待验证。
- [~] 阶段 C（P1）：局部函数指针、常见回调、Clang virtual override 候选、COBOL 唯一 MOVE 字面量 CALL 和可注入 DynamicResolver 已实现；JS/TS 相对 ES Module 支持 alias / named-default-namespace import / re-export / export visibility / overload ambiguity；Python 仓库模块绑定支持 alias、star、包相对导入和显式命名再导出链，并约束静态导出可见性；SemanticGraph 与各证据适配器已有统一 resolver provenance。其它语言绑定、Python star re-export 与动态导出、跨单元别名、运行时派发、宏 / 模板及 COBOL 复杂数据流仍待完成。
- [~] 阶段 F（P1）：固定夹具关系质量度量和耗时/RSS 脚本已实现；真实大型仓库、模型成本 A/B 和 Agent 使用数据仍待完成。
- [ ] 阶段 D—E 及其余阶段 B/C/F 未完成任务。

**状态口径：** 本文件的 [x] 表示已有代码实现且具备针对性测试或可复现夹具；[~] 表示有局部实现但覆盖或真实语料验证仍不足；[ ] 表示未实现。SCIP JSON 导入不等同于原始 Protobuf `.scip` 读取；revision 缺失时不会取得 authority；Clang virtual override 与 COBOL 动态 CALL 都只输出静态候选，不等同于运行时事实。
