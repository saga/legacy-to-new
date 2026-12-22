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
2. 模型不应局限于传统机器学习。应同时评估 GBDT、小型代码 Encoder 和 0.xB Tiny LLM；不同模型承担不同窄任务。
3. 第一阶段仍以 **Semantic Candidate Ranker（语义候选优先级排序模型）** 为主，先建立 GBDT 基线，再用 Encoder / Tiny LLM 做离线对照；只有证据表明其增益值得成本，才扩展生产路径。
4. 后续可建设 Business Function Classifier、业务规则候选提取器、业务术语关联模型和 Legacy Hazard Ranker。
5. 小模型只负责分类、排序、相似度和受限的语义草案；AST、符号、调用关系、数据流和运行时事实仍由确定性解析器、编译器、测试或运行证据产生。
6. 训练在离线环境执行。生产推理优先使用本地 CPU；GBDT 可直接由 TypeScript 执行，Encoder / Tiny LLM 可通过经过评估的 ONNX 或本地原生推理运行时执行，不增加必需的外部模型 API。
7. 模型预测不能升级、覆盖或替代证据图中的事实状态，也不能独立触发删除、转换、审批或生产发布。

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


### 4.4：Code Encoder（小型代码理解模型）

使用 CodeT5-small、CodeBERT 等代码预训练 Encoder，执行函数分类、代码模式识别、相似函数检索和代码片段语义向量化。

适合的特征和输出：
- 输入：函数源码、AST 摘要、标识符、注释和有界调用 / 数据上下文；
- 输出：类别概率、embedding、相似候选或有限标签；
- 典型任务：识别计算逻辑、数据访问、状态转换、接口适配、技术辅助函数；
- 不能直接输出已确认业务规则或真实调用边。

已公开的 CodeBERT 主要以 Python、Java、JavaScript、PHP、Ruby、Go 等语言训练；CodeT5 使用 CodeSearchNet 等代码语料，并覆盖部分 C# / C 代码数据。这些模型没有因此自动获得 COBOL、JCL、CICS 或企业专有框架知识。使用时必须以本项目语言和业务样本单独评测，必要时再做领域微调。

### 4.5：Tiny LLM（0.xB）受限语义任务

对几百 M 到约 1B 参数的指令模型进行 LoRA / QLoRA 微调，处理有明确输入边界、输出 Contract 和证据校验的任务。

适合：
- Business Function 短摘要及粗分类；
- 业务规则候选提取；
- 变量 / 字段与业务术语的候选映射；
- 对一个局部函数或有限 Evidence Packet 提取输入、输出、条件、数据副作用和待确认问题；
- 将 Advisor / 人工 review 的处置记录转换为候选标签草案。

不适合：
- 一次性理解整个大型仓库；
- 确认生产行为、数据血缘或真实调用目标；
- 输出未经验证的 1:1 转换代码；
- 替代 Business Reverse Engineering 的完整工作流和最终人工审核。

Tiny LLM 输出必须带有精确的源文件、行号、symbol ID / Evidence ID；引用必须由调用方按 packet 范围验证。证据不足时必须允许输出 `unknown`，不能为了追求 JSON 完整而补造事实。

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

不应为所有任务指定同一种算法。模型选择应按输入和输出形态决定：

| 任务形态 | 首选模型 | 原因 |
|---|---|---|
| AST / Evidence Graph 等结构化特征排序 | GBDT | 训练成本低、CPU 推理快、特征可解释，适合作为第一条生产基线 |
| 函数源码分类、代码模式分类 | 小型 Code Encoder 或 GBDT + Encoder | Encoder 能从源码 token 和局部上下文学习模式，GBDT 可补充图结构特征 |
| 变量、字段、业务术语关联与相似度检索 | Embedding Encoder | 适合向量化、近邻检索、候选召回，不需要生成长文本 |
| 有明确输入证据包、需要输出受限 JSON 的语义任务 | Tiny LLM + LoRA / SFT | 能完成短摘要、分类理由、业务规则候选和结构化提取 |
| 跨模块业务综合、复杂歧义和高风险结论 | 现有 Strong LLM + Advisor + 人工 | 不应让几百 M 参数模型承担最终判断 |

第一阶段仍建议以 GBDT 建立 Semantic Candidate Ranker 基线，但不预先断言它一定优于 Encoder 或 Tiny LLM。相同数据集、相同候选范围和相同审查预算下，应比较 GBDT、Encoder 和 Tiny LLM 的真实效果。

GBDT 的优势：

- 结构化特征任务适配度较高；
- CPU 推理成本低，不需要 GPU；
- 对数值与枚举编码后的特征较合适；
- 树结构可以导出并由 TypeScript 执行；
- 训练和生产推理可以完全分离。

小型 Encoder 与 Tiny LLM 的优势是能直接利用源码 token、注释、标识符和局部上下文；代价是模型依赖、推理内存、训练数据和部署复杂度更高。

### 6.2 训练与推理分离

所有方案都遵循训练与生产推理解耦，但数据形态和运行时不同：

```text
                 确定性分析
       Scanner / AST / Clang / Evidence Graph
                       |
             +---------+----------+
             |                    |
       结构化特征              源码局部片段
             |                    |
        GBDT Dataset       Encoder / SFT Dataset
             |                    |
        Python 训练          Python 训练
             |                    |
       model.bin          Encoder / LoRA 权重
             |                    |
      TypeScript 树推理    ONNX / 本地 LLM Runtime
             |                    |
             +---------+----------+
                       |
           排序 / 分类 / 语义候选
                       |
       现有 Evidence 校验与人工审核
```

约束：

- 训练代码和训练依赖不进入 Node.js 生产依赖。
- 不允许为了模型推理访问外部训练平台或模型 API。
- GBDT 可以直接导出紧凑树结构，由 TypeScript 推理。
- Encoder 可评估导出 ONNX，并用受支持的 Node.js Runtime 推理；不能把 ONNX 导出成功等同于所有算子和量化路径均已验证。
- Tiny LLM 可评估将微调权重合并、量化并转换为 GGUF，再由 llama.cpp 等本地原生运行时加载。若采用独立本地进程或原生绑定，必须明确进程生命周期、资源上限、错误处理和跨平台安装方式；不能隐式执行任意命令。
- 本项目生产环境不需要安装 Python，也不需要 GPU。是否引入 ONNX Runtime 或 llama.cpp 属于后续依赖评估，不能在本设计阶段预设已选型。

训练代码不进入生产运行依赖。生产进程不得访问外部模型服务；本地推理运行时必须有明确的调用接口和资源限制。

### 6.3 模型包契约

模型包应根据模型家族提供不同文件，但统一通过 manifest 管理：

- `manifest.json`：模型任务、版本、模型家族、基础模型及 revision、微调方法、量化格式、特征 / 输入契约版本、训练集摘要、评估报告摘要和构建信息；
- `model.bin`：GBDT 树结构及权重；
- `model.onnx`：Encoder 导出的 ONNX 模型（若该模型路径通过验证）；
- `adapter/` 或量化后的 `model.gguf`：Tiny LLM 的 LoRA Adapter 或本地推理权重；
- `feature-schema.json`：结构化特征名称、顺序、类型、缺省值和范围；
- `evaluation.json`：独立测试集指标、基线比较、推理资源和已知限制；
- `LICENSES.md`：基础模型、训练数据、训练代码、打包代码和第三方组件的许可记录。

不同模型格式不能混用。加载器必须依据 `modelFamily` 和 `runtimeFormat` 选择明确适配器，不允许把未知权重格式当作 GBDT 或 ONNX 载入。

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


### 6.5 深度学习与 Tiny LLM 的具体选型

以下是可作为第一轮 Benchmark 起点的公开模型，不代表它们已通过本项目验收。模型卡、训练数据、许可和运行格式应在每次引入时重新核验。

| 模型 | 规模 / 类型 | 更适合的任务 | 注意事项 |
|---|---|---|---|
| [Qwen3-0.6B](https://huggingface.co/Qwen/Qwen3-0.6B) | 0.6B，生成式 LLM，Apache-2.0 | 中文 / 英文混合的结构化分类、短摘要、业务规则候选提取 | 模型卡声明支持 100+ 语言、32K 上下文；这不等于掌握 COBOL 或企业业务 |
| [SmolLM2-360M-Instruct](https://huggingface.co/HuggingFaceTB/SmolLM2-360M-Instruct) | 360M，生成式 LLM，Apache-2.0 | 英文短文本分类、摘要和指令跟随对照 | 模型卡强调其主要理解和生成英语；中文业务数据不能未经评测就采用 |
| [CodeT5-small](https://huggingface.co/Salesforce/codet5-small) | 约 60M，Encoder-Decoder | 代码摘要、分类微调、代码与自然语言关联实验 | 是代码预训练模型，不是通用聊天模型；训练语言覆盖与 COBOL 任务不等价 |
| [CodeBERT-base](https://huggingface.co/microsoft/codebert-base) | 约 125M，代码 / 自然语言 Encoder | 源码分类、代码搜索、代码与注释关联 | 公开训练语言主要为 Python、Java、JavaScript、PHP、Ruby、Go，不能当作 COBOL 专用模型 |
| [F2LLM-v2-330M / 0.6B](https://huggingface.co/codefuse-ai/F2LLM-v2-0.6B) | 330M / 0.6B，多语言 Embedding 模型 | 业务术语、变量、字段、函数和文档之间的语义检索与候选召回 | 是 embedding 模型，不是用来直接生成业务规则的 Chat LLM；需按模型卡的任务方式构造输入 |

选型原则：

1. **先确认模型家族是否匹配任务。** Embedding 模型用于相似度和召回，Encoder 用于向量及分类，生成式 LLM 用于受限结构化生成；不能只按参数量比较。
2. **先测基础模型，再决定微调。** 如果基础模型对本项目固定评测集已经足够好，微调的维护成本可能得不偿失。
3. **先选已有代码 / 多语言预训练基础，再补领域样本。** 不从零训练几百 M 参数的通用模型。
4. **不要仅凭模型宣传的语言数量推断 COBOL 能力。** COBOL、JCL、CICS、DB2、Copybook、C++ 宏和大型企业框架应有独立测试集。
5. 基础模型、Tokenizer、训练脚本、数据集和派生权重都需要分别审核许可；基础模型许可不能自动覆盖训练数据许可。

### 6.6 微调方式：优先 SFT / LoRA，不从零预训练

三种训练方式必须区分：

| 方式 | 训练目标 | 数据形式 | 本项目判断 |
|---|---|---|---|
| 从零预训练 | 学习通用语言 / 代码规律 | 海量原始文本和代码 Token | 不做，算力和数据规模不合理 |
| 继续预训练（DAPT / CPT） | 让模型熟悉特定领域词汇和代码分布 | 未标注的领域文本 / 源码 Token | 暂不做，只有在基础模型明显不懂领域语料且拥有合法大规模语料时再评估 |
| 有监督微调（SFT） | 学会指定输入到指定输出的任务行为 | 输入 / 输出样本、对话或 prompt-completion | 首选，适合规则候选、分类、短摘要和受限 JSON |
| LoRA / QLoRA | 以较少可训练参数完成适配 | 与 SFT 相同，训练方式不同 | 0.xB LLM 的首选实验方法 |

LoRA 冻结基础模型主体，只训练适配参数；QLoRA 在低比特量化基础模型上训练 LoRA Adapter，减少训练显存。它们减少资源消耗，但不保证少量标签就能学会领域知识，也不保证输出正确。

建议先采用如下训练策略：

- 先保留基础模型权重不变，进行固定提示词和 Schema 的零样本 / 少样本基线；
- 再用高质量人工审核样本进行 SFT；
- 仅当标签足够且任务稳定时，才尝试偏好优化或复杂训练方法；
- 不把所有任务混在一个训练目标里。函数分类、规则提取、术语映射应先分别评测；
- 先训练 Adapter，独立版本化；部署时再比较 Adapter 加载和权重合并、量化后的效果。

### 6.7 GPU 是否必需：区分训练和推理

**GPU 不是机器学习训练在理论上的绝对要求，但对 Tiny LLM 微调来说，GPU 是现实中最推荐的选择。** 必须把模型训练与生产推理的硬件要求分开：

| 任务 | GPU 要求 | 实用建议 |
|---|---|---|
| GBDT / 传统分类器 | 不需要 | CPU 训练和推理 |
| 小型 MLP / 线性分类器 | 不需要 | CPU 即可 |
| 60M–150M Encoder 微调 | 非绝对必需 | CPU 可做小实验；有 8–12GB 显存更方便 |
| 0.3B–0.6B LLM LoRA / QLoRA | 非绝对必需，但强烈建议 | 8GB 显存可尝试受限实验；12–16GB 更适合调参和较长输入 |
| 1B–1.5B LLM LoRA / QLoRA | 强烈建议 | 建议从 12–24GB 显存的配置评估 |
| 从零预训练数百 M 模型 | 本项目不应做 | 不属于单机低成本微调范围 |

以上显存是实验规划范围，不是兼容性保证或硬件最低规格。实际峰值取决于：
- 基础模型精度和是否 4-bit 量化；
- LoRA rank、目标层和优化器；
- 最大序列长度、批大小和梯度累积；
- Gradient Checkpointing、Flash Attention 和框架实现；
- Tokenizer / Dataset packing、评估批次和训练框架的额外缓存。

QLoRA 的 4-bit 权重量化和 PEFT Adapter 能显著降低训练资源；Hugging Face 文档给出了 4-bit NF4、双重量化和 LoRA 的实现说明。是否能在一张特定显卡上跑通，必须用目标模型、目标序列长度和实际训练脚本做峰值显存测试，不能只按参数量除以 2 估算。

训练和推理的硬件要求不同：训练可以在单独的 GPU 主机或获准的云端训练环境完成；导出的量化模型可以在 CPU 上推理。生产环境不需要因为微调而部署 GPU。

### 6.8 数据量：按任务和标签质量规划，不设置伪精确门槛

数据量没有通用硬性下限。几百条样本可以验证可行性，但不等于足以证明跨仓库泛化；几千条样本也不能弥补标签错误、数据泄漏和语言覆盖不足。

下面数字是本项目的**实验规划区间**，不是模型保证值：

| 任务 | 初步可行性实验 | 较充分的实验目标 |
|---|---:|---:|
| GBDT 结构化候选排序 | 数百条人工审核样本 | 1,000–5,000+ |
| Encoder 函数 / 代码分类 | 500–2,000 条标签样本 | 3,000–10,000+ |
| Encoder 语义检索 / 对比学习 | 1,000–3,000 组正负样本 | 5,000–20,000+ 组 |
| Tiny LLM 格式、分类和短摘要 SFT | 500–1,500 条高质量样本 | 2,000–5,000+ |
| Tiny LLM 业务规则候选提取 | 1,000–3,000 条高质量输入 / 输出样本 | 5,000–20,000+ |
| 多语言、多业务类型联合任务 | 3,000–5,000 条起步 | 10,000–50,000+，按语言和任务分层 |

样本条数不能替代 Token 数。每条 100 Token 的分类样本和每条 2,000 Token 的源码证据包，训练成本和有效信息量差别很大。数据报告必须同时给出样本数、Token 分布、每类样本数、语言分布、仓库 / 程序分布和人工复核比例。

数据规划原则：

1. 每个类别都要有足够的正例、负例及边界样本；不能让多数类掩盖少数类。
2. 多语言任务必须分别报告 COBOL、C++、Java 等数据量，不能只报告汇总总数。
3. unknown、未分析、被截断、解析失败和未人工复核样本不能自动当作负例。
4. 对排序任务，必须随机抽查旧策略排在后面的候选，避免训练数据仅代表历史优先级策略。
5. 对规则提取任务，样本要有准确源码引用和人工核验的目标结果；格式正确但语义错误的合成数据不能当高质量标签。
6. 可以用强模型生成弱标签来辅助标注，但必须单独标记并抽样人工复核，不与人工确认标签混为一谈。

公开研究中的小样本结果只能说明值得进行低成本试验，不能当作本项目的样本量保证。例如，一项 2025 年 EMNLP 研究在若干文本分类任务中观察到专用小模型平均约 100 个标注样本可达到与通用大模型相近的表现，但不同任务差异明显，考虑结果方差后所需标签数可能增加 100%–200%。代码语义、COBOL 业务规则和跨仓库泛化复杂得多，不能直接套用这个数字。

### 6.9 建议的分层模型架构

不建议让一个 0.xB 模型承担所有分析工作。建议按成本与任务复杂度逐层处理：

| 层级 | 模型 | 输入 | 输出 / 职责 |
|---|---|---|---|
| 第一层 | 确定性 Parser / Clang / Evidence Graph | 原始源码与配置 | 语法、符号、可解析关系和来源证据 |
| 第二层 | GBDT | 图拓扑、调用关系、复杂度、解析覆盖等结构特征 | 候选优先级、审查预算分配 |
| 第三层 | Code Encoder / Embedding | 函数源码、注释、标识符、业务术语 | 函数类别、相似函数、术语关联、候选召回 |
| 第四层 | Tiny LLM（0.xB） | 有界源码片段、局部图、已知业务上下文 | 业务规则候选、短摘要、受限结构化解释 |
| 第五层 | Strong LLM + Advisor + Human | 汇总证据、复杂歧义和关键 Claim | 深度分析、独立质疑、审核与授权 |

推荐的调用逻辑：

- 全量候选先由确定性程序产生；
- GBDT 低成本排序；
- 需要源码语义理解的候选再交给 Encoder；
- 需要生成结构化业务解释的有限候选才调用 Tiny LLM；
- 高风险、冲突、unknown、低置信度或关键业务内容升级到现有 Strong Review；
- 任一模型失败都保留原始候选和 unknown 状态，不中断确定性主流程。

### 6.10 第一轮模型对照实验

不要先凭主观判断决定 GBDT 或 Tiny LLM 更好。使用相同数据和独立测试集建立三组对照：

| 组别 | 模型方案 | 输入 |
|---|---|---|
| A | 当前确定性优先级 / GBDT | 结构化特征 |
| B | Code Encoder 微调 | 函数源码 + AST 摘要 + 局部上下文 |
| C | Qwen3-0.6B LoRA / QLoRA | 有界源码 / Evidence Packet，输出受限 JSON |

实验要求：

1. 先选一个边界清晰任务，例如 Business Function 分类，另选 Semantic Candidate 排序作补充实验；不要一开始同时训练所有任务。
2. 同一仓库、同一程序或同一模块的样本必须放在同一数据分组中，训练 / 验证 / 测试之间不得串组。
3. 使用相同的人工审核标签和相同的最终测试集；保留 unknown / conflict，不将其伪装成负类。
4. 比较 Macro-F1、各类别 Precision / Recall、Top-K Recall、证据引用有效率、人工纠正率、CPU 推理速度、内存和模型包体积。
5. Tiny LLM 额外测量 JSON Schema 通过率、引用越界率、幻觉字段率和每条有效结果的推理成本。
6. 先用基础模型零样本 / 少样本作为基线，再与微调后模型比较；若微调收益不明显，就不引入训练和部署复杂度。
7. 先 Shadow Mode 记录预测，不允许试验模型改变业务 Claim、证据状态、候选覆盖和审批。

首轮建议的数据启动目标：先整理约 2,000 条人工复核样本，覆盖多个独立仓库 / 应用、主要语言和目标类别；保留独立的仓库级测试集。若一时没有足够样本，可以先用数百条做可行性试验，但报告必须明确结论仅限于已测数据分布。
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

按目标任务选择数据规模：数百条人工复核样本用于可行性测试；第一轮横向比较建议以约 2,000 条复核样本作为启动目标，并覆盖多个独立仓库 / 应用、主要语言和类别。Tiny LLM 的业务规则候选提取通常需要更丰富的输入 / 输出样本，建议逐步向 5,000–20,000 条高质量样本积累。所有规模均为实验规划，不是泛化保证。

交付物：可复现 JSONL 数据集、数据质量报告和分组切分清单。

### 阶段 2：训练与导出

- 首先训练 GBDT Semantic Candidate Ranker，建立结构化特征基线。
- 选取 Business Function 分类或规则候选提取作为第二个窄任务，分别训练 Code Encoder 和 Tiny LLM 对照版本。
- Tiny LLM 优先采用 Qwen3-0.6B LoRA / QLoRA；同时评估基础模型零样本 / 少样本结果。
- 不从零预训练；没有明确收益证据前不做继续预训练。
- 输出特征重要性、分类 / 排序指标、分组评估、错误样本、推理资源和已知适用范围。
- 导出 GBDT、Encoder 或 Tiny LLM 对应格式的模型包及统一 manifest。
- 编写 Python 训练端与 Node.js 推理端的一致性测试样本。

交付物：模型文件、评估报告、数据质量报告、模型格式规范和推理测试向量。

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

建议批准的是**先建立模型对照实验，而不是立即把某个模型接入生产主流程**：

1. P0 仍以 Semantic Candidate Ranker 为切入点，先建立 GBDT / 当前确定性算法基线。
2. 同时选取一个有人工标签、边界明确的 Business Function 分类任务，评估 Code Encoder。
3. 对一个需要结构化生成的任务（例如业务规则候选提取）评估 Qwen3-0.6B LoRA / QLoRA；先做基础模型基线，再微调。
4. 第一轮数据目标约 2,000 条人工复核样本；可先用数百条做可行性实验，但不得夸大泛化能力。
5. 训练可以使用独立 GPU 主机，部署推理优先 CPU；第一轮验证并不要求改变现有 Node.js 生产部署。
6. 只有当 Encoder / Tiny LLM 在分组测试和 Shadow Mode 中证明有稳定净收益，才增加相应本地推理运行时和生产模型包。

分层策略为：**GBDT 解决“先看什么”，Encoder 解决“这段代码像什么”，Tiny LLM 解决“这段代码可能在做什么”，Strong LLM + Advisor + 人工审核负责复杂业务理解和最终决定。**

不要求追求特定模型体积，也不预设某个 Accuracy。验收重点是在相同数据与预算下，能否提高重要候选召回、降低人工与 LLM 调用成本，并且不增加业务事实误判或证据覆盖缺口。

## 13. 深度学习路线的决策门槛

本项目不因模型参数较小或可在本地运行，就默认应该微调并长期维护它。进入生产前必须证明相对简单基线的净收益：

- 如果 GBDT 已经达到目标 Recall@K，且没有明显的审查成本问题，不必为了使用 Tiny LLM 而更换模型。
- 如果 Code Encoder 能明显改善函数分类或语义检索，优先采用 Encoder，而不是让生成式 LLM 做本来不需要生成文本的任务。
- 如果任务必须结合自然语言上下文并输出多个相关字段，且 Tiny LLM 相比基础模型与 Encoder 有稳定收益，才值得采用 LoRA / QLoRA。
- 若 COBOL / JCL 等目标语言样本过少，必须明确限定适用语言和范围；不可用 C++ / Java 的好结果暗示 COBOL 也达到相同效果。
- 模型引入必须降低整体分析成本或显著提高重要问题召回；模型服务、运行时、训练、数据治理和人工纠错的总成本都要计入。

最终的目标不是拥有更多模型，而是用最低的可验证成本，把正确的候选送到正确的分析层级。

## 14. 业界生产实践与可复用模式

本节补充公开的企业案例、厂商案例、研究基准和开源项目，验证“用传统机器学习或小模型处理窄任务，把复杂任务留给更强模型”的可行性。需要区分证据成熟度：企业工程文章、厂商客户案例、研究基准和竞赛数据不是同一等级的证据；公开成本数字也不等于经过审计的实际账单。

### 14.1 企业生产实践

| 案例 | 任务与模型分工 | 公开结果 | 证据边界 |
|---|---|---|---|
| AT&T + H2O.ai | 对客服通话转录 / 摘要分类，覆盖 80 类；50 类由传统分类器处理，20 类由微调的 H2O Danube 1.8B 处理，10 类由 Llama 处理。 | 案例页报告准确率 91%、速度约 3 倍、延迟降低 75%、可扩展性提高 5 倍。 | **成本数字存在内部口径冲突**：页面标题 / 摘要声称成本降低 90%，正文又称整体方案成本约为此前方案的 35%（即约降低 65%）。不能把 90% 当作已审计的精确节省比例；需要合同、流量和计费明细才能核实。 |
| Airbnb | 对高频政策类任务做专用分类器评估，使用微调的 Gemma 4 E2B（约 2B 级）处理定价 / 付款透明度分类；工作负载达到每分钟数千次调用。 | 2026-11-03 发布的工程文章报告：加权留出集 F1 从 0.563 提升到 0.902；中位延迟约 35 ms；按公开 API 价格和单 GPU 成本估算，单位成本约为 frontier API 的 1%。 | 这是面向生产任务的 benchmark 和高流量部署经济性分析。成本是按公开价格与 GPU 成本建模，不是对所有生产账单的审计；不能据此断言任意分类任务都能达到 1%。 |
| Shopify | GraphQL Agent 回答商家 Admin GraphQL API 问题；采用持续学习流水线，从低分生产对话中收集成功轨迹，再进行 SFT 与 GRPO。模型参数规模没有在该文章中披露。 | PyTorch 文章称，在其估算口径下，始终使用 frontier 模型的年度服务成本约 2,700 万美元，而微调方案接近 100 万美元；另通过 gist 压缩把上下文从约 6,000 token 降至约 1,500 token，负载测试中端到端延迟降低约 38%。 | 2,700 万到 100 万美元是基于平均 token 成本的预测 / 估算，不是已审计的实际节省。该案例也说明上下文压缩、轨迹学习和推理服务优化可以与模型微调共同降本，不能把收益全部归因于“小模型参数量”。 |
| Salesforce Agentforce | 将单步分类、意图识别、路由、提示注入 / 毒性判断、输出评估和检索重排交给专用决策模型或分类器；复杂多步推理仍交给通用大模型。Koa Decisions 面向单步、单 token 决策。 | Salesforce 工程材料给出 HyperClassifier 约 26 ms、通用模型约 1,446 ms 的任务对比；另一篇 Koa 材料报告其路由决策约快 30 倍。部分安全分类任务准确率由 95% 提高到 99%。 | 这是明确的生产架构和延迟 / 质量案例，但不同文章的任务与比较口径不同，不能把 55 倍和 30 倍合并成统一指标。公开材料没有给出可核验的全公司美元节省比例。 |
| Knowunity + Distil Labs | 教育应用将学生问题按学科分类，使用由 Qwen3-235B 教师模型蒸馏出的专用小模型；供应商称模型参数量低于 8B。 | 厂商案例报告准确率从 81% 到 93%，P50 延迟从 0.49 s 降至 0.27 s，每百万请求成本从 109 美元降至 35 美元（约降低 68%）。 | 这是供应商撰写的客户案例，不是独立审计。文章中的基准突发流量最高约 10 RPS，而客户生产流量超过 130 RPS；成本比较还涉及实例运行时间与按 token 计费两种不同口径。结果应视为案例数据，不是可直接复用的报价承诺。 |

上述案例共同说明：模型应按任务粒度拆分，而不是把整个请求一律交给最贵模型。传统分类器适合高频、标签稳定的任务；小型微调模型适合需要有限上下文的语义分类；通用大模型保留给复杂、多步和开放式推理。

### 14.2 小模型、蒸馏与领域任务案例

**CFM（Capital Fund Management）金融实体识别。** Hugging Face 的案例介绍了金融新闻 / 标题中的实体识别流程：先用 Llama 3.1 70B 生成预标注，再由人工在 Argilla 中复核，随后训练 GLiNER 等小型抽取模型。案例涉及约 50M、90M、0.3B 参数级别的 GLiNER 变体；微调后 GLiNER 的 F1 从 87.0 提高到 93.4，使用单张 NVIDIA A10 进行微调。案例还报告了标注时间下降。页面用小时级 GPU / CPU endpoint 价格与大模型价格比较，并据此给出很高的成本效率倍数；但小时价格没有按吞吐量和实际完成请求数归一化，因此不能把“80 倍”直接解释为每条请求节省 80 倍。这个案例更适合证明“强模型辅助标注 + 人工复核 + 小模型专用抽取”的数据建设路线。

**Qualcomm + Context.ai。** 供应商客户案例称方案部署在 Qualcomm VPC，覆盖 85 个团队、2,500 多名工程师和 1,600 个生产工作流；先通过上下文工程把留出任务准确率从 23% 提高到 94%，再用生产工作流蒸馏 32B 和 8B 学生模型，使其学习文件检索、记忆选择和停止条件等行为。案例给出的每个已解决任务约 45 倍成本优势是**建模后的单位经济性估算**，不是已经核对的实际现金账单；上下文工程与模型蒸馏的贡献也应分开理解。

这些案例对本项目的启示是：不必从零训练，也不必只靠模型本身提升效果。可以先用更强模型生成候选标签或轨迹，再由人工复核；随后针对一个稳定、可测量的任务训练专用模型，并通过独立测试集验证是否真正减少强模型调用。

### 14.3 模型路由、研究基准与开源实现

| 资源 | 内容 | 应如何解读 |
|---|---|---|
| RouteLLM | LMSYS 开源的模型路由框架，支持根据请求在较便宜模型和较强模型之间选择；包含矩阵分解、偏好 / 排名、BERT 分类器和因果 LLM router 等方法。README 报告在特定 benchmark 上最高可节省约 85% 成本，同时保持约 95% 的 GPT-4 相对表现。 | 是可复用的开源实现和 benchmark 结果，不等于已证实的企业生产节省。其价值在于展示可以用偏好数据训练路由器，并通过阈值控制质量 / 成本折中。 |
| IBM Research 模型路由研究 | 2026 年发布的研究 / 工程文章在 AppWorld CodeAct benchmark 上联合考虑质量、成本和延迟，报告某配置相对 Opus 成本降低约 21%、延迟降低约 9%，准确率约低 4 个百分点；路由本身增加的开销约为毫秒级。 | 这是特定基准与配置下的实验结果，不是通用生产 SLA。文章的重要观点是路由不应只按“简单 / 困难”判断，还要考虑缓存、基础设施状态、合规和延迟预算。 |
| AWS Bedrock Smart Routing | AWS 于 2026-12-01 公布的预览能力，在多个模型家族之间进行请求路由；AWS 公布的早期结果称部分工作负载推理成本可降低约 40%–50%，并报告 monday.com 内部评测平均降低约 57% 成本且质量相当。 | 属于厂商公布的预览能力和早期客户评测，不代表所有模型、区域和工作负载都能达到同等节省。应按实际任务重新评估质量与账单。 |
| Hugging Face / Kaggle 的 LMSYS Arena 数据 | RouteLLM 使用的公开偏好数据，以及 Kaggle 的 LMSYS Chatbot Arena 人类偏好预测竞赛，提供成对回答偏好样本，可用于训练 / 评估“哪个模型更适合该请求”的路由器。 | 数据集与竞赛是研究和训练资源，不是生产部署案例，也不能直接代表本项目的代码分析分布。使用前需核对数据许可、采样偏差、时间分布和训练 / 测试泄漏。 |

参考实现与数据：
- [RouteLLM GitHub 仓库](https://github.com/lm-sys/RouteLLM)
- [RouteLLM 的 BERT 路由模型](https://huggingface.co/routellm/bert)
- [RouteLLM 的 LMSYS Arena 偏好数据集](https://huggingface.co/datasets/routellm/lmsys-arena-human-preference-55k-thresholds)
- [Kaggle：LMSYS Chatbot Arena 人类偏好预测竞赛](https://www.kaggle.com/competitions/lmsys-chatbot-arena)
- [IBM Research：模型路由并非简单的难度分类](https://huggingface.co/blog/ibm-research/model-routing-is-simple-until-it-isnt)
- [AWS：Bedrock Gateway / Smart Routing 早期成本结果](https://www.aboutamazon.com/news/aws/amazon-bedrock-gateway-smart-routing-reduced-ai-costs)

### 14.4 对 legacy-to-new 的可复用设计

结合上面的企业实践，建议把“模型路由”和“模型训练”作为两个相关但独立的问题处理：

1. **确定性规则 / GBDT：先决定看什么。** 利用 AST、Evidence Graph、调用拓扑、数据读写关系等结构特征，对候选排序或做高频、稳定标签分类。它是 P0 Semantic Candidate Ranker 的首选基线。
2. **小型 Encoder：判断代码片段属于什么模式。** 对函数分类、代码模式识别、相似函数检索等不需要生成文本的任务，优先验证 Encoder；不要为一个分类任务默认使用生成式 LLM。
3. **Tiny LLM / 专用 SLM：提取局部业务语义候选。** 对有界函数或 Evidence Packet 生成摘要、规则候选、字段映射和待确认问题。输出必须受结构化 Schema 约束，并验证 Evidence ID、文件和行号引用。
4. **Strong LLM + Advisor + 人工：处理复杂推理和最终确认。** 跨模块歧义、业务流程综合、证据冲突和高风险结论仍由现有高能力分析流程处理。

路由策略应优先以任务类型、所需输出、输入证据完整度、历史评估质量、置信度和预算为依据，不应只按输入长度或表面复杂度选择模型。对低置信度、分布外输入、证据缺失或模型输出验证失败的请求，升级到更强模型或人工审核；路由器不得把任务静默丢弃。

建议记录每次路由的 task、候选模型层级、模型版本、路由理由、置信度、fallback 原因、输入 / 输出 token、耗时、成本估算及最终人工处置。这样才能区分“模型变小带来的收益”“上下文压缩带来的收益”“路由减少调用带来的收益”，并支持回归评估。

所有新路由均先进入 Shadow Mode：记录小模型建议，但不改变现有调用路径；在相同任务集、质量门槛和预算下对照实际结果。只有在 Recall、错误升级率、证据引用有效率、端到端成本和人工纠正率均满足门槛后，才逐步启用。模型路由的目标是降低不必要的强模型调用，而不是降低必要的分析覆盖率。

## 15. 外部技术资料

以下资料用于模型选型和训练方案核对。模型卡和框架文档可能更新，实际实施前应再次确认模型 revision、许可、硬件后端和训练接口。

### 模型与代码理解

- [Qwen3-0.6B 模型卡](https://huggingface.co/Qwen/Qwen3-0.6B)：0.6B 参数、Apache-2.0、模型卡列出 100+ 语言与 32,768 上下文。
- [SmolLM2-360M-Instruct 模型卡](https://huggingface.co/HuggingFaceTB/SmolLM2-360M-Instruct)：360M 级指令模型；其资料说明模型主要针对英语。
- [CodeT5-small 模型卡](https://huggingface.co/Salesforce/codet5-small)：代码理解与生成方向的 Encoder-Decoder 预训练模型。
- [CodeBERT 模型卡](https://huggingface.co/microsoft/codebert-base) 与 [官方仓库](https://github.com/microsoft/CodeBERT)：公开训练语言包括 Python、Java、JavaScript、PHP、Ruby、Go。
- [F2LLM-v2 模型卡](https://huggingface.co/codefuse-ai/F2LLM-v2-0.6B)：多语言 Embedding 模型家族，适合检索与语义匹配方向的实验。

### 微调与训练硬件

- [Hugging Face PEFT：量化模型微调](https://huggingface.co/docs/peft/developer_guides/quantization)：说明 4-bit 量化与 LoRA / QLoRA 的组合方式。
- [Hugging Face Transformers：bitsandbytes](https://huggingface.co/docs/transformers/quantization/bitsandbytes)：量化和训练后端说明。
- [Hugging Face TRL：SFT Trainer](https://huggingface.co/docs/trl/en/sft_trainer)：监督微调的数据格式和训练接口。

### 小样本研究

- [Comparing Specialised Small and General Large Language Models on Text Classification](https://aclanthology.org/2025.emnlp-main.9/)：讨论小模型在若干文本分类任务中所需的标注样本数及结果方差。结论不能直接外推到遗留代码业务语义任务。
- [Simple Baseline Machine Learning Text Classifiers for Small Datasets](https://link.springer.com/article/10.1007/s42979-021-00480-4)：小数据集文本分类研究；适合作为“先建立简单基线”的参考，不是本项目模型效果承诺。
