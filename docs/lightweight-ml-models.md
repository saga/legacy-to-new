# 轻量机器学习模型在遗留系统现代化中的应用设计

- 状态：设计提案，尚未实施
- 日期：2026-12-22
- 适用项目：`legacy-to-new`
- 参考项目：[WebXtract](https://github.com/taehnkim/webxtract)
- 相关决策：ADR-0015、ADR-0017、ADR-0018、ADR-0019

## 1. 目标与结论

本文研究如何借鉴 WebXtract 的轻量监督式机器学习方法，为 `legacy-to-new` 增加本地、低成本、可评估的预测能力。

核心结论：

1. **值得引入小模型，但不应训练一个小模型来理解或转换整个遗留系统。**
2. 第一阶段只建设 **Semantic Candidate Ranker（语义候选优先级排序模型）**，预测哪些静态分析候选更值得投入后续语义分析和人工审查。
3. 后续可建设 Business Function Classifier 和 Legacy Hazard Ranker。
4. 小模型只负责分类、排序和资源分配；AST、符号、调用关系、数据流和运行时事实仍由确定性解析器、编译器、测试或运行证据产生。
5. 训练在离线环境执行；生产推理使用 TypeScript，在 Node.js 进程内本地 CPU 执行，不增加 Python 服务、模型 API 或必需的 LLM 请求。
6. 模型预测不能升级、覆盖或替代证据图中的事实状态，也不能独立触发删除、转换、审批或生产发布。

本设计是增量增强，不改变项目现有的 Evidence-first、确定性分析优先和人工审核门禁。

## 2. WebXtract 的技术路线与可借鉴部分

### 2.1 它是什么

[WebXtract](https://webxtract.taekim.dev/) 是一个网页正文及元数据提取器。它的核心不是小型语言模型，而是：

- 使用流式 HTML 解析器提取文本块和结构元数据；
- 为候选块计算位置、长度、标签、上下文、相邻块、文本密度等结构化特征；
- 使用多个 Gradient Boosted Decision Trees（GBDT，梯度提升决策树）完成页面分类、标题排序、作者判断、日期选择和正文块分类；
- 将模型权重打包成紧凑文件，在 JavaScript / Python 运行时本地推理；
- 不依赖 LLM API，也不需要在运行时启动训练框架。

该项目 README 描述了七个小型 GBDT 森林，模型权重打包为约 29.5 KB 的二进制文件；README 另称整个压缩后分发包约 98.8 KB。两者是不同口径，不应把分发包大小当作模型权重大小。

README 的基准表列出 Tiny v8 在 500 个未见域名上的评估结果；README 同时提到更新的 Tiny v9 运行时权重。因此，v8 的公开基准数字不能直接当作 v9 的评估结果，也不能直接外推到代码分析任务。本文不将作者公布的性能数字视为本项目可达到的指标。

### 2.2 真正值得借鉴的思想

值得吸收的不是模型文件必须小于某个 KB 数，而是以下方法：

1. **先定义窄任务。** 不预测任意自然语言，不生成代码，而是回答明确、可验证的问题。
2. **确定性特征优先。** 把输入转成稳定的数值和类别特征，避免把整份 HTML 或源码直接交给模型。
3. **模型只学习难以手写穷举的组合。** 规则、语法和结构事实仍由解析器提供。
4. **多个任务使用独立模型。** 页面分类、标题排序、正文分类并非一个无边界的通用模型。
5. **离线训练、轻量推理。** 训练依赖和生产运行时解耦。
6. **模型产物有版本、有测试、有基准。** 模型权重不是不可解释的黑盒文件。
7. **推理失败可以回退。** 模型不是主流程的可用性依赖。

WebXtract 仓库采用 MIT License。本项目可在遵守许可证及第三方依赖归属要求的前提下研究其特征工程、推理和模型打包实现；不复用其网页抽取权重作为代码分析模型。

参考：
- [WebXtract README](https://github.com/taehnkim/webxtract/blob/main/README.md)
- [WebXtract GBDT 实现](https://github.com/taehnkim/webxtract/blob/main/eng_universe/extraction/v2/gbdt.py)
- [WebXtract 候选与特征提取](https://github.com/taehnkim/webxtract/blob/main/eng_universe/extraction/v2/candidates.py)
- [WebXtract Tiny 推理实现](https://github.com/taehnkim/webxtract/blob/main/webxtract/_tiny.py)
- [WebXtract License](https://github.com/taehnkim/webxtract/blob/main/LICENSE)

本次检查的公开源码树包含特征工程、推理和模型权重相关实现，但没有发现可直接复现全部训练过程的完整训练数据集及端到端训练流水线。因此，项目应借鉴其方法并建立自己的数据、训练和评估过程，而不是假设可以直接复制完整训练系统。

## 3. 与 legacy-to-new 现有架构的结合点

项目当前已经具备小模型所需的多数上游基础：

| 现有模块 | 可提供的输入或约束 |
|---|---|
| Scanner | 文件路径、语言、扩展名、文件规模和扫描覆盖情况 |
| Tree-sitter / Clang | AST 符号、调用点、语法节点、控制结构和部分语义信息 |
| EntityGraph | 符号、数据对象、导入和引用关系 |
| SemanticGraph | 编译器、LSP、静态模式或运行时提供的语义关系 |
| CodeEvidenceGraph | 统一节点、边、provenance、resolution 和置信度 |
| Semantic Queue | 未解析关系、语法调用、推断关系和 unknown 节点候选 |
| Business Function Extraction | 函数、模块、COBOL paragraph / section 等业务提取单元 |
| Advisor / 人工审查 | 可形成高质量的审查标签和纠正反馈 |
| SmartFunc / Agent Provider | 需要时仍可执行现有结构化模型任务 |

相关实现和决策：

- `src/discovery/ast.ts`
- `src/discovery/evidence-graph.ts`
- `src/discovery/semantic-queue.ts`
- `src/modernization/semantic-preanalysis.ts`
- `src/modernization/business-function-extraction.ts`
- `src/agents/smart-function.ts`
- [ADR-0015：Business Function 级增量提取](adr/0015-business-function-incremental-extraction.md)
- [ADR-0017：模块分层业务审查](adr/0017-module-stratified-business-review.md)
- [ADR-0018：确定性代码证据图与 Economy 语义预分析](adr/0018-deterministic-code-evidence-graph-and-economy-preanalysis.md)
- [ADR-0019：SmartFunc 统一 Provider 与结构化输出](adr/0019-smart-func-shared-provider-and-context.md)

尤其是 ADR-0018 已经明确：静态证据先行，Economy 模型只分析有界候选，模型结果不得覆盖原始图事实。这一原则同样适用于本设计中的本地小模型。

## 4. 候选应用场景与优先级

### 4.1 P0：Semantic Candidate Ranker

**这是唯一建议进入第一阶段实施的模型。**

#### 现状

`buildSemanticAnalysisQueue()` 从 CodeEvidenceGraph 中收集：

- `unresolved-relation`
- `unresolved-call`
- `inferred-relation`
- `unknown-node`

当前候选优先级主要由类别和固定规则决定，然后按候选顺序受 `maxCandidates` 等预算限制。随后 `runSemanticPreAnalysis()` 将选中的 packet 交给 Economy 模型分析。

固定优先级无法充分表达一个候选对系统业务、数据和调用拓扑的重要程度。例如，普通工具函数调用、交易入口相关的 COBOL PERFORM、数据库写操作附近的未解析调用，不应仅凭候选类别获得相同优先级。

#### 预测目标

输入一个 Semantic Evidence Packet 的确定性特征，输出：

- `priorityScore`：候选优先级分数；
- `priorityBand`：建议级别，例如 `high`、`medium`、`low`；
- `modelVersion`：模型版本；
- `featureSchemaVersion`：特征契约版本。

示例仅用于说明输出形态：

```json
{
  "candidateId": "semantic-...",
  "priorityScore": 0.94,
  "priorityBand": "high",
  "modelVersion": "semantic-ranker-v1",
  "featureSchemaVersion": 1
}
```

分数表示模型对“值得优先分析”的预测，不表示关系已被确认。

#### 第一版候选特征

特征仅从已有 AST、Evidence Graph 和候选 packet 提取，不直接把原始源码文本送入 GBDT。

| 特征组 | 候选特征 |
|---|---|
| 候选身份 | candidate kind、edge type、node kind、语言 |
| 证据状态 | resolution、evidence class、provenance 数量、现有 confidence |
| 图拓扑 | source / target 度数、候选目标数、是否跨文件、局部关联边数 |
| 调用结构 | caller 数量、callee 数量、调用链深度、是否靠近入口节点 |
| 数据关系 | 是否关联 table、file resource、queue、transaction、program 等节点 |
| 读写线索 | reads_data、writes_data、reads_file、writes_file 等边的数量 |
| 结构复杂度 | AST 节点计数、分支数、嵌套深度；仅在解析器实际提供时使用 |
| 覆盖信息 | 文件解析状态、语言解析器覆盖状态、证据是否缺少源码摘录 |

特征定义需要满足：

- 每个特征有固定名称、类型、缺省值和语义说明；
- 缺失值与真实的零值必须区分；
- 不把“没有解析到”编码成“确定不存在”；
- 不把路径、仓库名称、客户名称、符号原名等高泄漏字段直接作为预测特征；
- 初始版本优先使用数值和有限枚举特征，避免引入复杂文本向量化。

#### 集成方式

本地模型只调整候选处理顺序，不删减候选，也不改变证据状态：

1. 现有确定性逻辑生成完整候选及 packet。
2. 特征提取器为候选生成定长向量。
3. Ranker 产生分数。
4. 在同等预算下，按分数排序并保留候选 ID 和原始确定性优先级。
5. 现有 Economy 模型继续对选中 packet 执行语义判断。
6. 现有 packet 引用校验、cache、Strong Review 和人工审查规则保持不变。

模型不可用、版本不匹配、输入特征不完整或分数不可用时，回退到当前确定性排序。

### 4.2 P1：Business Function Classifier

对 ADR-0015 中的 Function / Module 提取单元进行粗粒度分类或排序。

建议分类标签：

- `business-rule`：业务规则；
- `calculation`：业务计算；
- `state-transition`：状态变化；
- `data-access`：数据访问；
- `integration`：系统集成；
- `entry-point`：程序或模块入口；
- `technical-utility`：技术辅助功能；
- `unknown`：现有特征不足以判断。

输入可以包括语言、符号种类、控制结构、调用关系、数据对象引用、SQL / 文件 / 消息访问线索、测试引用和图拓扑。

模型输出只能用于：

- 对 Business Function 单元分类排序；
- 为模块分层抽样和 Advisor 审查提供优先级；
- 选择后续需要深入分析的候选。

模型不得生成最终业务定义，不得直接将 Business Claim 标记为 observed、confirmed 或 approved。业务含义仍由现有 Business Reverse Engineering、证据和人工审核流程确认。

### 4.3 P2：Legacy Hazard Ranker

对遗留风险候选进行排序，例如：

- C++ 指针、引用、虚函数、多重继承、宏和复杂模板；
- COBOL 动态 CALL、复杂 PERFORM、数据声明和外部程序入口；
- 动态 SQL、文件访问、队列、事务和状态依赖；
- 反射、插件注册、函数指针和外部调度等静态分析盲区。

特征必须来自相应语言的解析器或编译器能力。不能因为 Tree-sitter 识别不到某项语义，就让小模型猜测该语义是否存在。

模型只用于风险排序，不能自动认定 dead code、缺陷或允许删除。

## 5. 训练数据与标签治理

小模型成败的关键不是算法，而是标签质量和评估集是否可信。

### 5.1 数据来源

优先使用项目实际工作流中已经产生、且有明确责任人的信息：

1. Advisor 审查结果及其最终人工处置；
2. Business Function / Semantic Candidate 的人工复核和纠正记录；
3. 风险登记中的人工优先级、责任人处置和最终决定；
4. 有明确范围及版本的固定基准仓库和回归语料；
5. 经过人工复核的专家标注。

必须区分以下标签等级：

| 标签来源 | 训练使用方式 |
|---|---|
| 人工审核并明确处置 | 高可信监督标签 |
| Advisor 建议、人工未处置 | 不视为最终标签 |
| LLM 自动生成且未复核 | 弱标签，仅用于单独实验 |
| 分析流程未覆盖、任务失败或未审查 | unknown / unlabeled，不能当负样本 |
| 测试或运行时观察 | 可作为独立证据标签，保留来源和版本 |

不能把“没有被人工选中”简单标记为低价值；这会把当前旧排序算法的偏差复制进训练集。

### 5.2 第一阶段标签定义

建议将 P0 的标签定义为“审查优先级”，而不是“业务事实正确性”。

| 标签 | 含义 |
|---|---|
| high | 人工认为需要优先调查，或审查确认对关键业务、数据、入口、集成关系有高影响 |
| medium | 存在一定分析价值，但不需要优先占用有限审查预算 |
| low | 人工审查确认当前候选价值较低，且证据充分 |
| unknown | 未复核、证据不足、结果冲突或无法判断 |

只有经过人工确认的 `low` 才能作为低优先级监督样本。unknown 不参与普通的正负分类训练。

标签还应保留处置理由、来源 artifact、源码 revision、审查者类型和时间。不要仅保存标签值而失去可追溯性。

### 5.3 数据集格式

第一版使用 JSONL，存储特征和标签，不复制原始源码：

```json
{
  "schemaVersion": 1,
  "sampleId": "sample-...",
  "groupId": "repository-program-or-module-...",
  "sourceRevision": "...",
  "featureSchemaVersion": 1,
  "task": "semantic-candidate-ranking",
  "features": {
    "candidateKind": "unresolved-call",
    "language": "cobol",
    "resolution": "syntactic",
    "sourceOutDegree": 4,
    "targetInDegree": 12,
    "candidateTargetCount": 2,
    "dataWriteRelationCount": 1,
    "isEntryReachable": true
  },
  "label": {
    "value": "high",
    "source": "human-reviewed",
    "reviewed": true
  }
}
```

实际 Schema 应使用 Zod 定义并推导 TypeScript 类型。上例中的字段只是示意，不代表现有图已经提供全部字段。

### 5.4 数据隔离与隐私

- 训练样本默认保存在目标项目本地或获批准的训练环境。
- 不上传客户源码、生产数据、密钥、连接串或未经许可的内部名称。
- 优先保存确定性结构特征、哈希 ID 和脱敏后的审查标签。
- 如确需使用源码文本特征，必须另行评估数据授权、脱敏效果和保留期限。
- 不跨客户汇总训练样本，除非获得明确授权并完成去标识化评估。
- 训练集、验证集和模型文件均记录来源版本及摘要。

## 6. 模型与运行时设计

### 6.1 算法选择

第一版推荐使用 GBDT，而不是微调语言模型。

可先采用 Python scikit-learn 的 `HistGradientBoostingClassifier`，并与简单规则基线比较。采用 GBDT 的原因：

- 结构化特征任务适配度较高；
- CPU 推理成本低；
- 不需要 GPU；
- 对数值与枚举编码后的特征较合适；
- 可以导出树结构并在 TypeScript 中执行；
- 训练和推理可以完全分离。

第一版不引入 PyTorch、Transformers、向量数据库或模型服务。若后续实际数据表明 GBDT 无法满足质量要求，再评估其他模型。

### 6.2 训练与推理分离

建议流程：

```text
legacy-to-new 确定性分析
          |
          v
TypeScript 特征提取
          |
          v
本地 JSONL 特征数据集
          |
          v
Python 离线训练与评估
          |
          v
模型打包 + manifest
          |
          v
TypeScript 本地树推理
          |
          v
候选排序 / 分类建议
```

训练代码不进入生产运行依赖。生产进程不得为了推理启动 Python 子进程或访问外部模型服务。

### 6.3 模型包契约

建议模型包至少包含：

- `manifest.json`：模型任务、版本、模型格式、特征契约版本、训练集摘要、评估报告摘要和构建信息；
- `model.bin`：打包后的树结构及权重；
- `feature-schema.json`：特征名称、顺序、类型、缺省值和范围；
- `evaluation.json`：独立测试集指标、基线比较和已知限制；
- `LICENSES.md`：训练代码、模型打包代码和第三方组件的许可记录。

加载模型时必须校验：

1. 模型任务与调用方任务一致；
2. 特征 Schema 版本一致；
3. 特征数量、顺序和数值类型正确；
4. 文件大小与结构满足上限；
5. manifest 和模型摘要匹配；
6. 模型版本是当前程序允许的版本。

任何校验失败都应返回显式 unavailable 状态并走确定性回退，不得尝试猜测或自动兼容未知模型格式。

### 6.4 推理输出与证据边界

P0 输出只是一条预测记录，建议与原始 Evidence Graph 分开保存：

```json
{
  "schemaVersion": 1,
  "task": "semantic-candidate-ranking",
  "modelVersion": "semantic-ranker-v1",
  "featureSchemaVersion": 1,
  "candidateId": "semantic-...",
  "priorityScore": 0.94,
  "priorityBand": "high",
  "predictionStatus": "available"
}
```

约束：

- 不修改 Evidence Node / Edge；
- 不改变 `resolution`、`evidenceClass`、`provenance` 或 source reference；
- 不生成新的 calls、reads_data、writes_data 等关系；
- 不把模型 confidence 转换成证据 confidence；
- 不自动批准 Business、Advisor 或 Transform；
- 每条预测都能追溯到输入 graph fingerprint、候选 ID、特征 Schema 和模型版本。

## 7. 评估方法与发布门禁

### 7.1 数据切分

严禁仅按样本随机切分训练集和测试集。同一个仓库、同一程序或同一模块内高度相关的函数可能同时出现在训练和测试集，产生数据泄漏。

建议：

- 以 repository / application 为主要分组单位；
- 同一程序或模块的样本不得跨训练集和测试集；
- 有版本序列时，使用较早版本训练、较新版本测试；
- 单独保留完全未参与调参的最终测试集；
- 分语言、分业务类型报告结果，避免大样本语言掩盖小样本语言表现。

### 7.2 与当前基线比较

P0 必须与当前固定优先级算法比较，且使用相同候选集合和相同的模型调用 / 人工审查预算。

建议指标：

| 指标 | 目的 |
|---|---|
| Precision@K | 优先送审的候选中有多少真正有价值 |
| Recall@K | 有价值候选中有多少进入优先审查范围 |
| NDCG@K | 高价值候选是否排在更靠前的位置 |
| 高优先级漏检率 | 重要候选被排到预算范围之外的比例 |
| LLM 调用量 | Economy / Strong 调用次数是否下降 |
| 输入 Token 与费用 | 分析成本是否真实下降 |
| 人工修正率 | 模型排序是否增加人工负担 |
| 推理耗时与模型大小 | 是否满足本地运行预算 |

不能只报告 Accuracy。候选排序属于不均衡、预算受限任务，Top-K 指标更有解释力。

### 7.3 Shadow Mode 发布顺序

模型进入主流程前必须经过以下阶段：

1. **Baseline**：保存固定语料下的当前确定性排序、候选覆盖和实际调用成本。
2. **Dataset**：建立经过人工复核、可追溯的标签集。
3. **Offline Evaluation**：完成训练、分组测试、基线对比和错误分析。
4. **Shadow Mode**：生产流程仍按旧算法执行；模型只计算并记录预测，不影响候选顺序。
5. **Canary**：在获批准的固定项目或测试仓库中，以相同预算试验模型排序。
6. **Enable / Rollback**：达到验收标准后才允许显式启用；可随时关闭并回到确定性排序。

Shadow Mode 中应比较模型排序与实际人工最终处置，重点调查高优先级漏检和模型过度自信的案例。

### 7.4 建议验收门槛

以下是待基准验证的项目门槛提案，不是当前已经达到的性能承诺：

- 固定测试集的 Recall@K 不得低于确定性基线；
- 在相同预算下，Precision@K 或 NDCG@K 应有明确改善；
- 重要业务、入口、数据写操作相关候选的高优先级漏检不得出现不可接受的增加；
- 不能因缺失标签或解析覆盖不足而将候选当成负样本；
- 模型不可用时，现有流程的结果、顺序和门禁应保持可用；
- 不允许模型预测改变任何证据分类或人工审批状态；
- 实际模型调用量、Token、耗时和人工修正成本必须一起报告，避免只优化某一项指标。

具体数值阈值应由第一轮真实基准确定，不应先验编造准确率目标。

## 8. 失败模式与保护措施

| 风险 | 处理措施 |
|---|---|
| 人工标签存在偏差 | 保留标签来源；抽样复核；不同审查者冲突标记 unknown / conflict |
| 旧队列造成选择偏差 | 对低优先级区域进行随机抽样复核，不能只收集已被选中的候选 |
| 仓库间分布差异 | 按仓库分组测试；对分布外输入降低使用范围或退回基线 |
| 新语言或新解析器 | 特征 Schema / 解析器版本变化后重新评估，不静默套用旧模型 |
| 特征缺失 | 使用显式缺失值策略；超出模型训练覆盖范围时不输出高置信预测 |
| 模型文件损坏或不兼容 | 启动时校验，失败后回退确定性排序 |
| 模型预测被误认为事实 | 预测独立存储，界面和报告标记为 model prediction |
| 数据泄漏 | 仓库 / 程序分组切分，排除客户名、路径、符号原名等泄漏特征 |
| 标签随时间变化 | 绑定源码 revision、审查时间和标签 Schema；新样本增量评估 |
| 训练数据包含敏感信息 | 训练数据本地化，优先只保留结构化特征和脱敏标签 |

特别注意：对未解析调用、动态分派和静态盲区，低优先级预测不能使该候选从覆盖清单中消失。模型只影响排序，不能影响“是否存在”和“是否已覆盖”的事实记录。

## 9. 建议的目录结构

下列为未来实施建议，不代表这些目录和代码当前已经存在：

```text
src/
  ml/
    contracts/
      feature-schema.ts
      prediction.ts
    features/
      semantic-candidate.ts
      business-function.ts
      legacy-hazard.ts
    models/
      semantic-ranker.ts
      business-function-classifier.ts
      legacy-hazard-ranker.ts
    runtime/
      decision-tree.ts
      model-loader.ts
      model-manifest.ts

ml-training/
  README.md
  datasets/
  scripts/
    validate-dataset.py
    train-semantic-ranker.py
    evaluate-semantic-ranker.py
    export-model.py
  evaluation/
  models/
    semantic-ranker-v1/
      manifest.json
      feature-schema.json
      evaluation.json
      model.bin

test/
  ml-feature-schema.test.ts
  ml-semantic-ranker.test.ts
  ml-model-loader.test.ts
  ml-fallback.test.ts
```

目录划分原则：

- `src/ml` 是纯 TypeScript 运行时能力，不依赖 Python。
- `ml-training` 是离线工具，不进入生产依赖。
- 训练集默认不随公共仓库提交，除非是明确获准、可公开的脱敏测试样本。
- 模型文件与模型评估报告必须一起版本化。
- 每个模型有自己的任务名、特征 Schema 和版本，不建设一个无边界的万能模型。

## 10. 分阶段实施计划

### 阶段 0：建立基线与标签定义

- 确定 P0 Semantic Candidate Ranker 的训练标签和处置规范。
- 导出当前 Semantic Queue 候选特征，不影响队列行为。
- 记录固定语料、候选覆盖、当前优先级、Economy 调用数、Token 和人工处置结果。
- 识别哪些现有 artifact 可以提供可信人工标签，缺失的标签记录为 unknown。

交付物：特征 Schema、标签定义、固定基准和数据集规范。

### 阶段 1：构建数据集

- 实现确定性特征提取。
- 提取候选、图指纹、源 revision 和审查标签。
- 支持人工复核与 unknown / conflict。
- 按仓库和程序分组，建立训练、验证和最终测试集。
- 对特征缺失、标签分布和选择偏差进行检查。

建议先积累数百条人工复核样本作为可行性起点，并覆盖多个独立仓库或应用；这只是启动实验的规模目标，不代表数据量足以证明模型具有跨系统泛化能力。

交付物：可复现 JSONL 数据集、数据质量报告和分组切分清单。

### 阶段 2：训练与导出

- 训练 GBDT 分类 / 排序模型。
- 与当前固定优先级规则及简单线性 / 规则基线比较。
- 输出特征重要性、分组评估、错误样本和已知适用范围。
- 导出紧凑模型包及 TypeScript 可读取的 manifest。
- 编写 Python 与 TypeScript 推理一致性测试样本。

交付物：模型文件、评估报告、模型格式规范和推理测试向量。

### 阶段 3：TypeScript Shadow Mode

- 实现特征推理、模型加载和预测记录。
- 绑定模型版本、特征 Schema、graph fingerprint 和 candidate ID。
- 不改变现有队列排序、候选选择、LLM 调用和审批行为。
- 对照人工处置分析模型预测的有效性和漏检案例。

交付物：Shadow Mode 报告和是否进入 Canary 的决策。

### 阶段 4：受控启用 P0

仅在离线评估和 Shadow Mode 达到门槛后，允许通过显式配置启用排序。必须保留确定性回退、完整候选覆盖和关闭开关。

交付物：受控试运行结果、成本对比、回滚测试和启用说明。

### 阶段 5：扩展其他模型

P0 成效得到验证后，再分别评估：

1. Business Function Classifier；
2. Legacy Hazard Ranker；
3. 更细粒度的模型路由或审查预算分配。

不得因为 P0 已经可用，就默认其他模型也有合适标签和足够训练数据。

## 11. 明确不做的事情

第一阶段及后续模型建设均不应：

- 训练一个模型直接阅读整个仓库并生成完整业务架构；
- 用小模型代替 Tree-sitter、Clang、编译器、LSP 或运行时证据；
- 用 GBDT 直接转换 COBOL / C++ 到 Java / Python；
- 用模型推断生产行为、事务结果或数据血缘并标记为 observed；
- 根据低分自动删除代码、排除文件、跳过业务模块或认定 dead code；
- 用未经人工复核的 LLM 输出冒充监督标签；
- 在主流程中增加隐式模型 API 调用或独立模型服务；
- 为追求很小的模型体积牺牲 Recall、覆盖率或证据完整性。

## 12. 最终建议

建议批准的工作范围只有 P0：

**建设本地 Semantic Candidate Ranker，先 Shadow Mode，再决定是否用于真实排序。**

理由：

1. 当前 Semantic Queue 已经提供了明确、有限且有 ID 的候选对象；
2. 当前 Evidence Graph 提供可稳定提取的结构化特征；
3. ADR-0018 已经建立 Economy 预分析和 Strong Review 的责任边界；
4. 现有人工审查能逐步提供训练标签；
5. 模型只调整候选优先顺序，不改变证据、业务定义和转换结果；
6. 失败时可以无损回退到当前算法。

第一阶段不要求追求 30 KB、100 KB 或某个预设 Accuracy。验收重点是：在相同候选和审查预算下，是否更早发现重要候选、是否减少低价值模型调用，以及是否没有增加重要问题的漏检。

当这一点被真实语料证明后，才值得把小模型推广到 Business Function 分类和 Legacy Hazard 排序。
