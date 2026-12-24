# ADR-0020：统一代码证据图是唯一持久化关系图

- 状态：已接受
- 日期：2026-12-24
- 取代关系：补充并收敛 ADR-0018 的持久化边界；不撤销其证据优先、分片缓存和 Economy 预分析决策。

## 背景

项目曾同时持久化 EntityGraph、SemanticGraph 和 CodeEvidenceGraph。三者表达的事实有重叠，但消费者分散：业务、评估、计划、函数级提取和遗留风险审计分别拼装实体关系与语义关系。这样会重复序列化、重复压缩和重复维护指纹；独立更新其中一份图还可能导致审批输入与实际分析输入不一致。

同时，AST 原始事实、文件 Coverage 与关系证据并不是同一种数据，不能为了“只保留一张图”而将它们强行合并。

## 决策

1. `code-evidence-graph.json` 是下游唯一持久化的完整关系图，负责统一节点身份、边、原始来源 ID、provenance、resolver、resolution、confidence、候选目标及有界查询索引。
2. CodeEvidenceGraph 的 `semantic` 区域承载 SemanticGraph 的完整补充信息：repository、生成元数据、覆盖率、统计、platforms、unresolved、COBOL findings，以及节点/边来源映射。
3. SemanticGraph 保留为 semantic builder 的内存中间模型，不再单独持久化 `semantic-graph.json`。semantic 命令完成后，将语义证据合并进 CodeEvidenceGraph，并清理旧工作区中遗留的独立语义图文件。
4. EntityGraph 保留为 discover/shard 的内存中间模型。非分片流程从 DiscoverySnapshot + AST 重建；分片流程只在 `.legacy-modernization/shards/<id>/entities.json` 保留带 checkpoint 的内部缓存，读取时校验源码输入、AST / 图哈希和构建指纹。工作区根目录不再持久化 `entities.json`。
5. AST 继续保存原始语法事实与准确源码位置；Coverage Ledger 继续保存 inventory、逐文件解析状态、排除、截断和覆盖缺口。二者不由 CodeEvidenceGraph 替代。
6. Business、Assessment、Planning、Business Function extraction、Legacy Hazard Audit、Graph query、Coverage 和 Semantic Queue 均通过 CodeEvidenceGraph 读取关系证据。任何输入图变化都必须进入相应 manifest / approval fingerprint。

## 原始来源与信息完整性

统一图必须保留原始 EntityGraph / SemanticGraph 的 record ID，以便从合并后的节点和边反向追溯来源。节点合并不得丢失 AST 完整起止行；同一逻辑节点来自不同 repository 时不得合并。未解析和歧义不能升级为已解析；静态推断不能升级为运行时 observed。

`semantic` 补充区域中的 unresolved 项保留原始 source / candidate ID，并增加对应统一图 node ID；COBOL findings 保留原始来源路径和行号。对超限的模型证据包必须显式报告 included / omitted 数量，不得将截断结果描述为完整证据。

## 迁移与兼容

- discover 在内存中从清点与 AST 构建 EntityGraph，并只持久化 CodeEvidenceGraph。
- shard 为增量解析保留每片 `shards/<id>/ast.json`、`shards/<id>/entities.json` 与 checkpoint；合并后的 EntityGraph 只在内存存在，根目录只写 `ast.json`、CodeEvidenceGraph、Coverage Ledger 和 Semantic Queue。
- semantic 有有效分片 manifest 时，重新校验源码输入和分片缓存指纹后合并分片 EntityGraph；没有分片 manifest 时直接从 DiscoverySnapshot + AST 重建。随后将语义区域并入 CodeEvidenceGraph；旧 `semantic-graph.json` 与根级旧 `entities.json` 在新产物成功后清理。
- 旧工作区不要求人工手工删除文件；下一次 semantic 成功运行时自动清理重复文件。
- Business artifacts 的输入指纹绑定 CodeEvidenceGraph 文件内容。图文件单独变化也会使已有业务 manifest 和审批失效。
- EntityGraph 不在工作区根目录持久化；分片级缓存仅服务于增量解析和跨分片合并。缓存无效时必须拒绝继续使用并要求重新执行 shard。

## 不选择的方案

- **继续同时持久化三张完整图**：维持多事实源与重复下游拼装，容易造成输入指纹和审批不一致。
- **删除 EntityGraph 内部模型和所有分片缓存**：当前增量 AST、模块绑定和跨分片解析仍依赖它；只移除根级整图副本，保留受指纹约束的分片缓存。
- **把 AST/Coverage 合并进关系图**：会混淆语法事实、文件覆盖与关系解析状态，降低覆盖缺口的可解释性。

## 后果

下游只需维护一套关系图读写和指纹契约；根目录只持久化 CodeEvidenceGraph，semantic 数据不再单独落盘。EntityGraph 只在上游内存及分片缓存中存在，不再作为业务阶段的权威输入。后续阶段需要建立固定 golden corpus，验证跨分片合并、节点/关系精度与召回、resolution 分类以及 Coverage Ledger 一致性。
