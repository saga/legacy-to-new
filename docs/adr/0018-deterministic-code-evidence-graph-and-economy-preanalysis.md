# ADR-0018：确定性代码证据图与 Economy 语义预分析

- 状态：已接受
- 日期：2026-12-20
- 关联：ADR-0001、ADR-0005、ADR-0014、ADR-0015、ADR-0016、ADR-0017

## 背景

大型遗留系统的源码事实、业务语义和运行时行为不能混为一谈。直接把大量源码、AST 和关系图交给强模型，会带来高输入成本、上下文截断和难以审核的推断。另一方面，单纯的语法调用点也不能冒充已经解析的真实调用关系。

项目需要一种不依赖 Graphify 包、CLI 或服务的内部证据模型，并把静态分析无法确定的少量问题整理成可缓存、可追踪的模型输入。

## 决策

### 1. 确定性分析先行

- Scanner、AST、EntityGraph、SemanticGraph 和 Legacy Hazard Audit 先于业务 LLM 分析运行。
- AST call expression 首先只表示语法调用点。当前确定性 EntityGraph 仅对同文件、词法作用域内的唯一符号匹配标记 resolved；直接导入文件中的唯一名称匹配标记 inferred；多候选标记 ambiguous；其它情况保留 unresolved。它不等同于编译器、LSP 的完整语义绑定。
- 不确定的节点、关系和业务行为必须保留为 unknown / unresolved，不得推断为不存在。
- 分析覆盖缺口、截断和未解析数量必须随产物记录。

### 2. 项目内统一证据图，不引入 Graphify 运行时依赖

- 新增 CodeEvidenceGraph 作为 EntityGraph 与 SemanticGraph 的统一适配层。
- 保留原始 EntityGraph、SemanticGraph 和 provenance；统一图是查询与证据组织层，不取代原始事实来源。
- 节点/边保留证据来源、解析器、文件路径、行号、置信度和 resolution 分类。外部依赖、缺失 COPY、缺失双引号 include 和未绑定调用不能被伪标为 RESOLVED；ambiguous 边携带候选目标 ID。
- 未识别的节点/关系类型映射为 unknown，不能静默降级为 external 或 references。
- 所有查询必须有深度、路径数量或结果数量上限。

### 3. 分片图缓存与合并

- AST 和 EntityGraph 按 analysis shard 持久化；未变化的 shard 复用 checkpoint 和图缓存。AST/parser fingerprint、EntityGraph builder fingerprint、repository resolution fingerprint 分开记录。
- shard 图构建时使用全仓库文件清单解析跨 shard imports。
- 源码输入哈希或 AST/parser 指纹变化时才重新解析 AST；EntityGraph builder fingerprint 或全仓库文件清单（resolution fingerprint）变化但当前 shard 源码未变时，复用 AST，仅重建该 shard 的 EntityGraph 并更新 checkpoint。这样解析规则变化、图构建规则变化与跨 shard import 解析环境变化不会互相混为一类缓存失效。
- 合并时恢复全仓库文件清单节点和稳定索引。
- 当前仍会在内存中物化完整兼容图；在完成百万级规模测试和流式查询前，不宣称支持千万级边的低内存图查询。

### 4. Economy semantic pre-analysis

- 只将静态候选队列中的未解析关系、语法调用、推断关系和 unknown 节点交给 economy model。
- 每个 evidence packet 包含有界局部子图、来源路径/行号、脱敏源码摘录和待确认问题。
- COBOL 的数据声明层级与简单字段读写候选保留在 SemanticGraph 中；只有同文件唯一声明可生成 data_flow，复杂/动态/跨程序语义仍留在 unresolved，不允许由 Economy model 将候选关系升级为已确认事实。
- 单 packet、总字符数、源文件读取数、批大小和每轮处理数量均有上限。
- 通过 semantic.pre-analysis 路由到独立 economy profile。必须显式配置 provider model；未配置时默认跳过，不自动使用 Business 主模型。
- 使用严格结构化输出；所有节点、边和源码引用必须属于当前 packet。引用无效、输出缺失或调用失败时记录 failed/unknown，不阻断 Business 流程。
- 缓存 key 绑定 packet 内容、prompt 版本、provider 和 model；源码或证据变化后通过上游 artifact invalidation 重新生成。
- requiresStrongReview 将非 high-confidence supported、冲突、unknown 和失败结果交给 Business Advisor；跳过项保持 pending，不自动升级。

### 5. 受控上下文压缩

- 仅对带精确源码行引用、且被 economy model 标记为 high-confidence supported 的调用点，在 Business 全局 synthesis prompt 中压缩重复的 AST call 与 EntityGraph call relation 摘要。
- 完整 AST、EntityGraph 和 CodeEvidenceGraph 原始产物保持不变；Business Function 单元级抽取仍使用原始证据。
- 压缩字符数/4 只能作为粗略上下文估算，不得称为净 token 节省。净成本和质量必须通过固定语料 A/B 测量。

## 替代方案

1. 直接依赖 Graphify：不采用。增加外部运行时依赖会引入版本、部署、许可和图 schema 耦合；项目已有 AST、EntityGraph 和 SemanticGraph 可复用。
2. 将整个仓库直接交给强模型：不采用。无法保证上下文完整性，也难以稳定复现和审计。
3. 让 economy model 重新解析源码：不采用。语法/符号/引用等可确定事实应由解析器和确定性规则生成。
4. 让模型输出直接覆盖静态图或业务 Claim：不采用。模型输出只能作为带引用的候选解释，不能自动成为运行时事实或人工确认结论。

## 后果

正面：
- 强模型不再承担重复的文件清点、语法抽取和简单候选分类。
- 证据可追踪到具体节点、关系和源码行；模型结果可以缓存、重放和审核。
- 对未知和覆盖缺口保留显式状态，降低误判 dead code、遗漏动态调用和误删业务行为的风险。

代价与限制：
- 需要维护统一图 schema、缓存版本、evidence packet schema 和模型 prompt 版本。
- economy pre-analysis 会产生额外模型调用；是否降低总成本取决于其能否减少强模型输入和人工修正。
- 当前尚未完成真实 Haiku/Luna 模型质量验证、百万 LOC 基准、强模型独立升级路由和固定语料 A/B。
- 当前的图合并仍会在内存中物化全图，不能据此宣称百万级节点/千万级边已通过容量验收。

## 验收要求

- 对同一固定源码快照重复运行，未变化 shard 命中缓存，删除文件后不残留关系。
- 任何模型输出引用都必须通过 packet 级校验；非法引用不能写入成功缓存。
- economy model 未配置或被禁用时，工作流继续运行并保留 pending/unknown。
- Business Artifact Manifest 绑定 pre-analysis 输入摘要；Advisor 能看到压缩后的升级候选。
- 通过固定真实语料比较原流程与静态图 + economy pre-analysis，报告 Claim precision/recall、输入/输出 token、请求数、人工修正量、总成本和耗时。
