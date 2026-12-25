# 传统机器学习在 legacy-to-new 中的可用任务分析

- 分析日期：2026-12-25
- 审查分支：\`main\`
- 审查基线：\`134ca1a1724ecf8f17983d806938378266bebfcb\`
- 分析范围：当前源码、架构决策、静态分析行动清单、轻量模型设计、大型仓库适配性审查、行为基线设计及 Bank of Z 局部实验报告
- 文档状态：技术分析与实施建议；本文不表示模型、训练流程或模型运行时已经实现

## 1. 执行结论

\`legacy-to-new\` 可以从传统机器学习（Traditional ML）中获得实际收益，但不应该把 ML 当成另一个通用代码理解器，也不应该让 ML 代替 AST、编译器、证据图或业务反向工程。

**传统 ML 最适合解决的是：有明确输入特征、目标标签相对稳定、结果可以通过历史人工决策或客观指标评估的分类、排序、聚类、异常检测和数值预测问题。**

对本项目的建议优先级如下：

| 优先级 | 任务 | 传统 ML 的作用 | 当前适配度 | 主要限制 |
|---|---|---|---|---|
| P0 | Semantic Candidate Ranker | 从大量语义候选中预测审查价值并排序 | 很高 | 需要人工审查优先级标签；必须在候选截断前评分 |
| P1 | Business Function 粗分类 | 对函数/过程/模块做固定类别分类 | 高 | 只能分类功能类型，不能生成业务规则描述 |
| P1 | Legacy Hazard Ranker | 对已由确定性规则发现的风险候选排序 | 高 | 不能把风险处置状态直接误当作缺陷标签 |
| P2 | 业务功能/模块聚类 | 根据调用、数据访问和行为特征发现候选功能族 | 中 | 当前图的模块、变量、列和数据流关系尚不完整 |
| P2 | 近似重复逻辑候选发现 | 识别改名、轻微改写或跨语言的相似逻辑 | 中低 | 应先用确定性规范化、AST/IR 相似度和检索基线 |
| P2 | 运行轨迹模式与异常检测 | 聚合交易/作业轨迹、发现罕见或异常行为 | 有条件 | 运行时数据采集和端到端行为验证尚未闭环 |
| P3 | 迁移工作量/风险预测 | 预测迁移工时、返工概率或缺陷风险 | 目前较低 | 缺少足够的真实项目结果标签 |

**建议当前只启动 P0 的数据准备和离线对照实验。** P1 的 Business Function 分类可以并行定义标签，但不应在没有人工复核数据时直接上线。其余任务先保留为候选方向。

本报告的关键边界：

- ML 可以判断“什么值得先看”“这个单元大致属于哪一类”“哪些对象可能属于同一功能族”。
- ML 不能证明“这个调用确实发生”“这个字段确实写入那张表”“这个分支在生产中确实执行”。
- ML 不能确认业务规则、审批迁移方案、认定 dead code、证明行为等价或直接生成可接受的迁移代码。
- 对静态事实和精确规则，确定性代码通常比 ML 更准确、可复现、成本更低。

## 2. 当前架构与能力基线

### 2.1 当前工作流

当前主流程已具备传统 ML 所需的大部分结构化输入：

\`Scanner → AST / Tree-sitter → EntityGraph → CodeEvidenceGraph → Semantic Queue → Economy Pre-analysis → Business Function Extraction → Business / Assessment / Plan\`

其中：

- Scanner 已提供文件路径、扩展名、语言、大小、文件角色和清点覆盖信息。
- AST 已提供解析状态、符号、导入和语法调用点；Clang 与 SCIP Adapter 提供额外编译器证据入口。
- CodeEvidenceGraph 保存节点、关系、来源、解析状态、置信度和证据 provenance。
- Coverage Ledger 记录文件、AST、关系解析和语义证据覆盖缺口。
- Semantic Queue 已收集 unresolved、ambiguous、syntactic call、inferred relation 和 unknown node。
- Business Function Extraction 已把可识别的 function、method、COBOL paragraph/section 等组织成独立单元，并记录语言、符号、行范围、调用、导入、依赖和局部图证据。
- Legacy Hazard Audit 已通过确定性规则生成条件编译、未发现静态引用、文档漂移、重复源码、依赖热点、共享数据耦合和分析覆盖等风险候选。

这些都是结构化特征的来源，不需要先把整个仓库转成文本向量，也不需要 LLM 才能提取。

### 2.2 与本分析直接相关的现有实现

| 代码/文档 | 当前职责 | 对 ML 的意义 |
|---|---|---|
| \`src/discovery/semantic-queue.ts\` | 候选收集、固定类别优先级、packet 构建 | P0 Ranker 的主要接入点 |
| \`src/discovery/evidence-graph.ts\` | 统一证据节点/关系及 provenance | 提供图拓扑、关系类型、resolution 特征 |
| \`src/discovery/coverage-ledger.ts\` | inventory、AST、图和 semantic coverage | 提供缺失/覆盖特征，避免把未知误判为零 |
| \`src/discovery/file-classification.ts\` | 基于路径、扩展名和语言的确定性文件分类 | 已解决大部分文件角色判断；ML 只可能帮助 unknown |
| \`src/modernization/business-function-extraction.ts\` | 函数/模块单元规划、局部证据、checkpoint、LLM 提取 | P1 分类器可消费单元级元数据 |
| \`src/modernization/legacy-hazards.ts\` | 基于证据和规则生成风险候选 | P1 Ranker 只负责候选排序 |
| \`src/modernization/semantic-preanalysis.ts\` | 对有界 evidence packet 调用 Economy 模型并校验引用 | P0 的下游仍可保留；模型分工应更清晰 |
| \`src/modernization/behavior-baseline.ts\` | 版本化行为记录及差异比较 | 精确比较继续使用确定性逻辑；ML 仅分析模式和异常 |
| \`src/evaluation/quality-metrics.ts\` | 关系 precision / recall / F1 | 可借鉴评价方式，但尚不是 ML 训练评测集 |

### 2.3 当前 ML 实施状态

仓库已有一份 [轻量机器学习模型设计](docs/lightweight-ml-models.md)，其中已提出 Semantic Candidate Ranker、Business Function Classifier、Legacy Hazard Ranker，并建议以 GBDT 作为结构化特征的第一条基线。

但截至本次审查：

1. 该文档仍是设计提案；当前没有已验证的传统 ML 模型、模型权重、特征提取器或训练/推理流水线。
2. 当前 \`Semantic Queue\` 按候选类别的固定优先级排序，并在构造 packet 前执行 \`maxCandidates\` 截断。
3. 现有 \`evaluate:analysis\` 是少量固定关系夹具的 precision / recall / F1 评估，不是 Semantic Candidate 或 Business Function 的人工标注数据集。
4. 现有代码有 Advisor 审查、风险处置和业务产物，但不能假定所有模型输出都已经获得人工确认；未复核、未覆盖、失败和冲突必须保持 unknown。
5. 大型仓库适配审查仍指出：缺少真实大型项目容量结果；全局图合并、运行时证据覆盖和端到端行为验证仍有缺口。

因此，当前阶段应称为“具备 ML 特征输入基础、尚未具备可训练的高质量监督数据”，而不是“项目已有可用的 ML 能力”。

## 3. 哪些具体任务适合传统 ML

### 3.1 P0：Semantic Candidate Ranker（优先实施）

**任务定义**

给每个语义候选预测一个“审查优先级”，以改善有限的模型调用和人工审查预算。目标不是预测关系真假，而是预测该候选是否值得优先投入分析资源。

当前 \`collectCandidates()\` 已将候选分为：

- \`unresolved-relation\`
- \`unresolved-call\`
- \`inferred-relation\`
- \`unknown-node\`

现有规则给类别分配固定优先级，再按 ID 排序。这样无法表达候选的业务影响差异：例如，交易入口附近、关联关键数据写入或被多个业务过程依赖的 unresolved call，可能比孤立工具函数的同类候选更重要。

**推荐模型**

- 第一基线：Logistic Regression 或 Random Forest，用于验证特征是否有预测力。
- 主要候选：GBDT（LightGBM / XGBoost / CatBoost 中选一种即可）。
- 若标签本身是相对排序，可进一步试 pairwise / LambdaMART learning-to-rank；不必在第一轮就引入复杂排序框架。

**第一版特征**

| 特征组 | 特征示例 | 当前基础 |
|---|---|---|
| 候选身份 | candidate kind、edge type、source/target node kind、语言 | 已有 |
| 证据状态 | resolution、evidence class、provenance 数量、现有 confidence | 已有 |
| 图拓扑 | source/target 入度和出度、局部关联边数、候选目标数量 | 可从统一图计算 |
| 调用结构 | caller/callee 数量、入口可达性、调用链邻近度 | 部分已有，入口可达性需补充有界计算 |
| 业务资源关联 | 是否连接 table、database、file_resource、queue、job、program、service | 已有对应节点类别，但关系覆盖不完整 |
| 数据影响线索 | reads_data、writes_data、reads_file、writes_file 数量 | 关系存在时可计算；字段级 lineage 仍不完整 |
| 解析覆盖 | AST 状态、文件角色、unsupported/unparsed、inventory 是否截断 | 已有 |
| 规模/复杂度 | 符号行数、AST 节点计数、分支数、嵌套深度 | 部分需补充确定性提取器 |

路径、客户名、仓库名、原始符号名称不应直接作为模型特征，以免模型记住某个项目，而不是学习候选本身的结构价值。缺失值必须与真实零值区分。

**正确接入位置非常重要**

当前代码在 \`buildSemanticAnalysisQueue()\` 中先执行：

\`collectCandidates() → drafts.slice(0, maxCandidates) → 读取源码摘录并构建 packets\`

因此，不能把 Ranker 简单放在现有 packet 数组后面：那样 ML 看不到被 \`maxCandidates\` 提前截掉的候选，无法修正旧排序的选择偏差。

推荐顺序：

1. 从完整候选集计算廉价、确定性的特征向量。
2. Ranker 对完整候选集打分；保留原来的规则优先级作为 fallback 和对照组。
3. 按模型分数选择需要构建 packet 的 top-K 候选。
4. 只对入选项读取源码摘录、构建局部子图并进入现有 Economy pre-analysis。
5. 未入选候选仍保留在覆盖统计和待处理清单中，不能从候选总量中消失。
6. 保存候选 ID、模型分数、模型版本、特征版本、原始规则优先级和排序原因。

**标签来源**

目标标签应是“人工审查优先级”，不是关系真伪：

- high：人工确认值得优先调查，或对关键业务入口、数据写操作、交易/作业链路具有较高影响。
- medium：有分析价值，但优先级低于当前预算中的其他候选。
- low：人工明确审查后确认当前价值低、证据充分。
- unknown：未复核、证据不足、结果冲突或审查未完成。

只有人工确认的 low 才能作为低优先级样本。旧排序没有选中的候选不能自动标 low，否则会把旧排序的盲区训练进新模型。

可利用 Advisor 与人工 review 的已处置结果作为来源，但需要增加明确的候选级标签记录；不能仅凭模型建议、未处置的 Advisor finding 或 risk 状态推导标签。

**验收指标**

在相同候选集合、相同 top-K 预算下，与现有固定优先级排序比较：

- Precision@K：选出的候选里有多少确实值得优先审查。
- Recall@K：已知高价值候选有多少进入 top-K。
- NDCG@K：高价值候选是否排在更前面。
- High-impact miss rate：关键入口、数据写操作和业务核心路径候选被漏到预算之外的比例。
- 按语言、候选类别、仓库和业务应用分别报告结果。

**重要的成本边界**

排序本身不会自动降低 LLM 调用数或 token 数。如果仍然处理相同数量的 packet，模型只改善固定预算下的候选质量。要进一步减少调用，必须单独增加自适应停止或置信度阈值策略，并证明 Recall 没有不可接受的下降。不要把“排序更好”直接宣传成“LLM 成本下降”。

结论：P0，最适合先做，也是最容易与当前结构化证据图结合的一项传统 ML 任务。

### 3.2 P1：Business Function 粗粒度分类器

**任务定义**

对 ADR-0015 已经拆出的 function、method、COBOL paragraph/section 和 module-context 单元做有限类别分类，回答“这个单元大致属于哪种功能”，而不是让模型描述它到底实现了什么业务规则。

建议使用项目已有业务产物概念建立粗粒度标签，例如：

- calculation：计算；
- rule：规则判断；
- state-transition：状态变化；
- data-access：数据访问；
- integration：系统接口或外部集成；
- entry-point：程序、交易或作业入口；
- technical-utility：技术辅助功能；
- unknown：现有特征不足以判断。

标签可以与 \`BusinessFunctionItemSchema.kind\` 中的 calculation、rule、state、interface、data-object、job 等概念建立映射，但不能假定它们一一等价；需要先定义标签本体和多标签规则。

**推荐模型**

- 结构化数据：GBDT。
- 只有有限标识符/注释词袋特征时：TF-IDF + Linear SVM / Logistic Regression 可作为低成本基线。
- 首轮不建议直接引入 CodeBERT、CodeT5 或 Tiny LLM；那已不属于传统 ML，且会增加模型和运行时复杂度。

**可用特征**

- 语言、符号类型、函数/模块单元类型、源码行数和代码长度。
- 调用入度/出度、跨文件调用数量、导入依赖数量。
- 是否关联数据库、表、文件、队列、服务、作业或外部程序。
- 读写关系计数、外部副作用线索、测试引用线索。
- 分支、循环、嵌套、异常/返回路径等结构统计；尚未提供的指标先由解析器确定性提取。
- 可选的脱敏标识符 token 统计；必须避免客户名、路径名或内部系统代号造成数据泄漏。

**ML 可以替代什么**

当下游只需要“功能类型”这个固定标签时，分类器有机会直接替代一次 LLM 分类请求。它还可以为模块分层抽样、Advisor 审查排序和业务分析上下文预算提供分数。

但以下工作仍不属于该分类器：

- 生成 Business Function 的业务名称和自然语言说明；
- 还原详细业务规则、输入输出条件和边界情况；
- 确认 Claim 的 observed/documented/inferred/conflict/unknown 状态；
- 为业务 Claim 提供精确源码引用和证据映射。

这些仍由现有 Business Reverse Engineering、结构化校验和人工审批负责。

**验收指标**

使用 macro-F1、各类别 precision/recall、每种语言的 macro-F1、概率校准和 unknown 拒判率。按 repository/application/module 分组划分训练集和测试集，不能随机拆分同一仓库中的函数。

结论：P1。比“自动理解整个 Business Function”边界小得多，也更容易形成可复核标签；但在人工复核标签形成前不应上线。

### 3.3 P1：Legacy Hazard Ranker（风险审查优先级）

**任务定义**

当前 \`legacy-hazards.ts\` 使用确定性规则生成风险候选，包括条件编译、未发现静态引用、文档漂移、重复源码、依赖热点、共享数据耦合和分析覆盖。传统 ML 不需要重新检测这些事实，而是综合更多维度，预测哪些候选应该优先进入人工复核。

**推荐模型**

GBDT ordinal classifier 或 learning-to-rank。早期可以先用人工规则评分建立对照组。

**输入特征**

- finding category、rule、当前 severity/confidence。
- 证据条数、涉及文件数、跨模块数量、是否靠近已识别业务入口。
- 涉及的依赖图节点度数、共享数据资源数量、数据写关系数量。
- 编译配置数量、未解析比例、语言支持和 coverage gap。
- 关联 Business Function 数量、风险影响范围以及证据新鲜度。
- 过去相同类别的人工审查时间、处置理由和实际后续结果（数据形成后再使用）。

**标签定义必须谨慎**

Risk Register 的 accepted、mitigating、resolved 是处置状态，不等于“风险为假/为真”，也不等于最终严重度。例子：

- accepted 可能意味着风险真实但组织接受它；
- resolved 可能意味着修复已完成，而不是原风险不存在；
- mitigating 可能代表风险仍然存在，只是采取了缓解措施。

因此，训练目标应首先定义为“审查优先级”或“是否需要进一步核验”，不要把处置状态粗暴映射成 high/low 或 defect/non-defect。

**输出边界**

只能排序审查队列，不能改变 risk severity 的证据来源、自动关闭风险、认定 dead code 或建议删除源码。所有风险仍保持现有 preserve-until-verified 约束。

结论：P1，数据可以来自已有风险审计和人工处置流程，但需要增加独立的人工优先级字段。

### 3.4 P2：Business Function / Module 聚类

**任务定义**

对大量函数、程序、交易、作业和数据资源建立结构化向量或关系图，发现可能属于同一业务功能族的对象。例如多个程序可能共享相同数据表、文件资源、调用入口或作业链路。

可能采用：

- 图社区发现：Louvain / Leiden；
- 特征向量聚类：HDBSCAN、层次聚类或 K-means；
- 若有人工确认的功能族标签，再训练监督式分类器或 pairwise ranker。

这类方法可以帮助提出模块边界、交易族、批处理链和迁移波次候选，减少人工浏览大量文件的工作量。

**当前限制**

现有统一图仍有明确语义缺口：独立 module/type/function/variable/column/API 节点、defines/data-flow/controls/configured-by 关系、SQL column lineage、跨程序数据流和运行时链路尚未完全覆盖。静态关系也不能完整表达 JCL、调度器、动态入口和外部作业依赖。

因此，现阶段直接聚类很可能得到“源码目录/技术依赖社区”，未必是业务域。应把它作为候选发现工具，并在图数据补齐后再验证。

输出应是 cluster ID、成员列表、代表性特征、边界节点和低置信成员；不能把聚类结果直接写成已确认的业务 Domain。

结论：P2，适合在数据血缘和运行时证据完善后探索；不应早于 P0。

### 3.5 P2：近似重复逻辑和变体候选发现

当前项目已有有限的 duplicate-source 检查，但精确哈希或完全相同文本无法找出变量改名、格式不同、常量略有变化或跨语言实现的近似重复逻辑。

可探索的传统方法：

- token n-gram / TF-IDF + cosine similarity；
- MinHash / Locality Sensitive Hashing 进行大规模候选召回；
- 基于 AST 统计、控制结构和数据访问特征构建 pairwise classifier；
- 在有人工确认的“同一规则/不同规则”样本后，训练轻量二分类或排序模型。

但这不是应该立即训练的第一项模型。先用源码规范化、AST 结构指纹、现有 IR 和确定性相似度检索建立 baseline；只有大量近似变体仍难以识别时，再用 ML 过滤候选。

特别注意：代码相似不等于业务规则相同。两个片段即使结构相似，也可能在小数精度、边界条件、事务顺序和错误处理上存在重要差异。模型只产出“值得比较”的 pair，不得合并规则或证明行为等价。

结论：P2/探索。确定性检索优先，ML 用于排序复杂的近似候选。

### 3.6 P2：运行轨迹、交易序列与异常检测

**任务定义**

在后续接入 OpenTelemetry、批处理运行记录、数据库审计、消息和文件事件后，可以对运行轨迹进行传统 ML 分析：

- 聚类典型交易/作业执行路径；
- 识别罕见调用序列、异常重试、异常耗时和异常数据访问模式；
- 发现同一业务场景在不同日期、构建版本或环境中的行为分群；
- 为新旧系统的差异案例提供优先级。

可选方法包括 Isolation Forest、LOF、聚类、频繁序列模式和简单的 Markov/HMM 模型。首选应由真实数据量和序列结构决定，不要先假设一定需要深度学习。

**当前限制**

项目已有外部 runtime evidence 导入入口和行为基线格式，但大型仓库审查指出 system mapping、baseline capture、controlled execution、independent verification 等工作流仍未形成完整闭环。当前工具不会自动运行旧系统/新系统，也不会自动采集生产轨迹。

此外，\`baseline compare\` 的输入/输出哈希和 case 状态比较必须继续使用确定性逻辑。ML 的异常分数只能帮助发现“哪些差异值得先调查”，不能把 changed 解释为正确或错误，也不能将未观察到的行为认定为不存在。

结论：P2，但前置条件较多；待有可用、脱敏、版本固定的运行记录后再做。

### 3.7 P3：迁移工时、返工和缺陷风险预测

在多个真实现代化项目积累实际数据后，可以用回归或分类模型预测：

- 单个 Business Function / module 的实际迁移工时；
- 迁移工作包发生返工或阻塞的概率；
- 转换后测试失败、行为差异或人工审查退回的风险；
- 不同目标语言/平台的工作量区间。

可能特征包括函数数、符号数、关系边数、复杂度、语言、编译器证据覆盖、动态依赖数量、共享数据数量、行为测试数量、审批状态和历史变更数据。可采用 Random Forest / GBDT regression。

但这项任务需要真实结果作为标签：实际工程工时、返工次数、缺陷、测试结果和团队/工具链背景。仅凭 LOC 或 AST 复杂度无法可靠推断迁移费用。不同客户、不同年代、不同平台之间的工作量分布也可能相差很大。

结论：P3，先积累项目级事实，不要用公开代码规模或主观估计制造训练集。

## 4. 哪些工作不应该交给传统 ML

| 工作 | 应由谁负责 | 原因 |
|---|---|---|
| 文件清点、哈希、分片、输入指纹、缓存失效 | 确定性代码 | 必须精确、可复现，ML 没有收益 |
| 语法树、符号、import、调用点、源代码行范围 | Parser / AST | 属于语言语法和结构事实 |
| 唯一符号绑定、类型解析、编译配置、宏展开、虚派发 | Compiler / LSP / 语言专用解析器 | 需要语言规则和构建上下文，不能用概率猜测替代 |
| CodeEvidenceGraph 的来源、resolution、provenance | 确定性证据层 | 证据状态不能被模型分数升级或覆盖 |
| Coverage Ledger、unknown、unresolved、ambiguous 状态 | 确定性代码 | “没解析到”不等于“不存在” |
| COBOL PIC/USAGE、REDEFINES、OCCURS、packed decimal、EBCDIC 等数据布局语义 | 语言前端、编译器证据和专家规则 | 需要精确的布局和类型语义 |
| C++ 构造/析构、生命周期、指针/引用、宏、模板和多重继承处理 | Clang/编译器前端、IR 和目标适配器 | ML 不能证明 ABI、生命周期和行为等价 |
| 精确旧/新行为差异比较 | Behavior Baseline 确定性比较 | hash、case ID、input/output 和状态必须精确 |
| Zod Schema、来源引用校验、审批哈希、授权门禁 | 确定性代码 + 人工审批 | 不允许预测分数授权高风险操作 |
| 业务规则的自然语言还原、冲突解释、跨模块综合 | LLM + 源码/运行证据 + 人工复核 | 目标是开放式语义理解，不是有限标签分类 |
| 迁移方案说明、复杂目标代码重写建议 | LLM 辅助 + 确定性 IR/generator + 测试 | ML 分类器无法完成开放式方案综合和可靠代码生成 |

一个实用判断规则：

- 结果应当完全相同、可以精确验证：优先确定性代码。
- 结果属于少量已定义类别或排序，且有历史标签可学习：优先传统 ML。
- 需要解释新语义、生成文字、处理跨模块歧义或提出迁移方案：保留 LLM，并要求证据和人工审核。

## 5. 推荐的 ML 技术路线

### 5.1 算法选择

| 数据形态 | 基线 | 候选算法 | 用途 |
|---|---|---|---|
| AST / Evidence Graph 数值与枚举特征 | Logistic Regression / Random Forest | GBDT | 排序、分类、风险优先级 |
| 少量标识符/注释词袋特征 | TF-IDF + Logistic Regression | Linear SVM | 粗粒度功能类别和候选检索 |
| 函数/模块结构特征向量 | 标准化特征 + K-means | HDBSCAN / 层次聚类 | 探索功能族和异常群 |
| 运行轨迹统计特征 | robust z-score / Isolation Forest | LOF、序列模式、HMM | 异常交易/作业检测 |
| 历史工作量及结果数据 | Linear Regression | Random Forest / GBDT Regression | 工时/返工风险预测 |

首轮不应引入深度学习、Code Encoder 或 Tiny LLM。它们可以作为后续对照组，但不是传统 ML 的必要依赖。

### 5.2 训练与生产推理解耦

建议采用：

1. 生产工作流只生成确定性、可版本化的特征。
2. 离线训练流水线读取脱敏后的 JSONL 特征和经过人工确认的标签。
3. 模型产物包含权重、特征 Schema 版本、训练数据 digest、来源 revision、模型版本和离线评测指标。
4. 将支持的模型导出为紧凑 JSON/树结构，由现有 TypeScript/Node.js 运行时进行 CPU 推理。
5. 训练框架只存在于离线训练环境；不要为了训练而让生产 CLI 依赖 Python、Notebook、GPU 或远程 ML 服务。
6. 模型缺失、损坏、特征 Schema 不匹配或分布外样本时，回退到当前确定性流程。

训练端是否使用 Python 只是离线工具选择，不应改变项目 Node.js/TypeScript 的生产运行边界。初期不增加常驻模型服务，也不把 Python 子进程塞进每次 \`shard\`、\`business\` 或 \`assess\`。

### 5.3 模型输出与证据隔离

ML 输出应作为独立预测产物保存，而不是修改原始 CodeEvidenceGraph 事实。例如：

- candidateId / unitId / findingId；
- predictedLabel、priorityScore、probability；
- modelVersion、featureSchemaVersion；
- inputDigest、sourceRevision；
- top contributing features（用于审查）；
- prediction timestamp 和 fallback reason。

预测不能改写：

- relation resolution；
- evidence class / provenance；
- Business Claim status；
- Risk severity 或 disposition；
- coverage status；
- preflight、business、assessment、plan 和 transform approval。

模型只提出排序或标签建议。需要确认的事实仍由现有证据规则和人工审批完成。

### 5.4 特征与数据治理

- 所有特征 Schema 用 Zod 定义，并从 Schema 推导 TypeScript 类型。
- 每个特征要定义语义、类型、缺失值含义、版本和来源。
- 不把缺失数据转换为 0；不把 unresolved 转成 negative。
- 默认只训练结构化特征和脱敏标签，不复制客户源码与生产数据。
- 不将客户名称、私有路径、系统代号、原始账号/表名作为模型记忆特征。
- 不跨客户训练，除非有明确授权和去标识化审核。
- 训练样本必须绑定 source revision、label source、reviewer type 和 review timestamp。
- 保留 unknown / conflict / not-reviewed，不为了凑齐训练集而补成负样本。

## 6. 数据集与评测策略

### 6.1 标签来源优先级

优先使用：

1. 人工确认的 Advisor finding 处置和业务审核反馈；
2. 人工确认的 Semantic Candidate / Business Function 审查记录；
3. 风险登记及人工 decision history 中明确记录的审查优先级；
4. 固定版本、由专家复核的真实仓库语料；
5. 经过专家复核的专项标注。

未复核的 LLM 输出只能作为弱标签单独试验，不能混入可信测试集。旧排序未选中的候选也不是低优先级样本。

### 6.2 数据切分

禁止对函数/候选做纯随机切分。相同仓库、程序、模块和相邻版本会产生高度相似样本，随机切分容易造成数据泄漏。

建议：

- 以 repository/application 为主要 group split；
- 同一程序或模块只能属于训练、验证或测试中的一个分区；
- 有多版本时，较早版本训练、较新版本测试；
- 保留从未参与调参的最终测试集；
- 按语言、业务类型和候选类别单独报告指标；
- 对新语言、新解析器版本和未见业务域执行分布外检查。

现有 \`docs/lightweight-ml-models.md\` 建议约 2,000 条人工复核样本作为第一轮数据启动目标。这是规划参考，不是统计学保证或上线门槛；真实门槛应由类别分布、标签一致性、仓库多样性和独立测试结果决定。

### 6.3 各任务核心指标

| 任务 | 核心指标 | 必须报告的风险 |
|---|---|---|
| Semantic Candidate Ranker | Precision@K、Recall@K、NDCG@K | 高影响候选漏检率、不同语言表现 |
| Business Function Classifier | Macro-F1、per-class precision/recall | unknown 拒判率、标签冲突、语言偏差 |
| Legacy Hazard Ranker | Precision@K、Recall@K、NDCG@K | critical/high 风险漏检、reviewer 分歧 |
| 功能族聚类 | Cluster stability、人工一致性、边界样本审查 | 目录/语言偏差、错误合并 |
| 近似重复逻辑 | Pairwise precision/recall、top-K hit rate | 相似但业务语义不同的误合并风险 |
| 运行轨迹异常检测 | Precision/Recall、误报率、事件覆盖率 | 未观察路径、数据集漂移和环境差异 |
| 迁移工作量预测 | MAE、分位误差、区间覆盖率 | 项目/团队/平台间的分布偏差 |

模型评测必须比较当前确定性基线、简单传统 ML 基线和候选 GBDT。不能只报告 Accuracy，也不能只报告离线模型分数；还要测 CPU 推理时间、内存、模型包大小、人工修正成本、LLM 调用量和真实项目收益。

### 6.4 上线门禁

- 初期只运行 Shadow Mode，预测不改变现有候选覆盖、审批或输出。
- P0 的 Recall@K 不得低于确定性基线；Precision@K 或 NDCG@K 应有可重复改善。
- 关键业务入口、数据写入和高风险候选的漏检不得不可接受地增加。
- 任一特征缺失、版本不匹配、模型异常或分布外输入必须可回退。
- 未复核、冲突和证据不完整样本不得当成负样本。
- 同一源码 revision 和同一模型版本应产生稳定、可追踪的预测。
- 预测只能改变优先级，不可改变事实状态或人工决策。

## 7. 分阶段实施建议

### 阶段 0：先建立特征和标签数据，不训练模型

1. 为 Semantic Candidate 建立独立的候选级人工审查标签记录。
2. 从现有 CodeEvidenceGraph 提取结构化特征，不把源码摘录作为首轮模型输入。
3. 统一 Zod Feature Schema、JSONL 数据契约和标签来源字段。
4. 对人工审查结果进行抽样复核，特别检查 unknown / conflict 和未选中候选的偏差。
5. 生成一个按 repository/application 分组的固定训练/验证/测试数据集。
6. 记录当前固定优先级策略在该数据集上的 top-K 指标。

阶段 0 不修改业务结论，不改变现有模型请求。

### 阶段 1：只验证 Semantic Candidate Ranker

1. 先运行 Logistic Regression / Random Forest 基线。
2. 再训练一个 GBDT。
3. 在相同测试集和相同 top-K 预算下比较结果。
4. Shadow Mode 记录模型分数和旧规则顺序，检查高价值候选是否被漏排。
5. 只有离线效果和真实审查收益均优于基线，才接入 packet 构建前的排序阶段。
6. 模型关闭或失效时回退原有固定规则。

### 阶段 2：Business Function 粗分类

1. 明确定义有限标签本体，与现有 Business Function schema 建立映射。
2. 由人工审核已生成的 Business Function 单元，形成高质量训练标签。
3. 先训练 GBDT；若使用标识符 token，再比较 TF-IDF + Linear SVM。
4. 将分类结果用于审查分层、候选路由和固定类别任务；复杂业务理解仍升级到 LLM。
5. 对 unknown 和低置信度保留人工/LLM 路径。

### 阶段 3：Legacy Hazard Ranker 与功能族发现

只有风险审查优先级和业务标签有稳定数据后，再引入风险排序。图聚类则等待 module、function、variable、column 和数据流关系的覆盖提升后试验。

### 阶段 4：运行轨迹与工时预测

待 system mapping、runtime capture、behavior baseline 和 independent verification 具备可用数据后，再做交易序列聚类、异常检测和迁移工作量回归。

## 8. 最终建议

**当前最值得做的不是“用 ML 代替 LLM 理解遗留系统”，而是让 ML 接管一部分原本由固定规则或 LLM 低效完成的有限分类/排序任务。**

建议决策：

1. **立即推进：Semantic Candidate Ranker 的数据准备与离线 PoC。** 它已有明确候选集、图特征、固定规则基线和有限预算，最容易验证 ML 是否真正提供增益。
2. **同步定义、不急于上线：Business Function 粗分类。** 这是传统 ML 有机会替代窄范围 LLM 分类请求的任务，但依赖人工确认标签。
3. **随后评估：Legacy Hazard Ranker。** 它可优化审查资源分配，但必须区分风险存在、风险处置和审查优先级。
4. **暂缓：业务域聚类、近似重复逻辑、运行轨迹异常检测、迁移工时预测。** 它们分别受图语义缺口、相似度基线、运行时采集和历史结果数据限制。
5. **明确不采用 ML 的部分：AST、语义事实、调用/数据血缘确认、覆盖率、行为哈希比较、审批门禁和代码生成。** 这些仍应由确定性工具、编译器、LLM/人工审查按各自边界负责。

如果 P0 的 GBDT 在真实、跨仓库的固定测试集上不能稳定优于现有规则排序，就不应为了“引入 ML”而保留模型。继续使用简单规则和当前有界 Economy 流程，可能是更可靠、更便宜的方案。

## 9. 参考的项目内材料

- [README：项目工作流与证据边界](README.md)
- [轻量机器学习模型在遗留系统现代化中的应用设计](docs/lightweight-ml-models.md)
- [静态分析、代码知识图谱与低成本语义预分析 Action List](docs/static-analysis-graph-action-list.md)
- [ADR-0015：Business Function 级增量提取与确定性合并](docs/adr/0015-business-function-incremental-extraction.md)
- [ADR-0018：确定性代码证据图与 Economy 语义预分析](docs/adr/0018-deterministic-code-evidence-graph-and-economy-preanalysis.md)
- [大型遗留系统适配性审查](docs/large-codebase-readiness-review.md)
- [遗留系统业务理解与分阶段现代化](docs/business-understanding-and-modernization-sequencing.md)
- [遗留系统风险与证据化审计方法](docs/legacy-system-hazards.md)
- [可执行行为基线与差异比较](docs/behavior-baseline-and-differential-testing.md)
- [2026-12-24 全仓库清理基线](docs/cleanup-baseline-2026-12-24.md)
- [Bank of Z 局部实验问题报告](REPORT1222.md)
