# 架构决策记录（ADR）

本目录记录影响长期架构、运行边界、安全模型和团队协作方式的关键决策。已接受的决策不应只存在于聊天记录、代码注释或临时文档中。

新增决策时，复制相邻编号并记录背景、决策、替代方案、后果和状态。不要覆盖已接受 ADR 的历史结论；后续变化应新增 ADR 并注明取代关系。

| 编号 | 决策 | 状态 |
|---|---|---|
| [ADR-0001](0001-evidence-first-and-skill-workflow.md) | 证据优先、Skill 定义流程、CLI 管状态 | 已接受 |
| [ADR-0002](0002-nodejs-26-runtime.md) | 统一使用 Node.js 26 及以上版本 | 已接受 |
| [ADR-0003](0003-single-cli-entrypoint.md) | 一个 CLI 入口，精简 npm scripts | 已接受 |
| [ADR-0004](0004-workspace-filesystem-security.md) | 工作区拒绝符号链接并记录扫描覆盖缺口 | 已接受 |
| [ADR-0005](0005-evidence-freshness-and-approval-invalidation.md) | 证据变化后撤销下游产物和审批 | 已接受 |
| [ADR-0006](0006-chinese-first-party-documentation.md) | 自有文档和注释统一使用简体中文 | 已接受 |
| [ADR-0007](0007-parser-coverage-and-partial-tasks.md) | 覆盖率门禁与部分完成状态 | 已采纳 |
| [ADR-0008](0008-markdown-business-logic-specification.md) | 内嵌 Markdown 业务逻辑规格、Claim/Evidence IR 与人工审核门禁 | 已接受 |
| [ADR-0009](0009-dual-track-modernization-and-clang-semantic-frontend.md) | 保真迁移与业务驱动重写双轨策略、Clang 语义前端 | 已接受 |
| [ADR-0010](0010-mandatory-business-reverse-engineering.md) | 业务需求反向工程是所有现代化路径的强制前置条件 | 已接受 |
| [ADR-0011](0011-renovate-before-replatform.md) | 以当前稳定生产行为为保真基线；先翻新、稳定，再独立 re-platform | 已接受 |

| [ADR-0012](0012-concurrency-audit-and-advisor-review.md) | 单工作区 single-writer、长任务 lease、风险与不确定性登记、Advisor multiple-eyes review | 已接受 |
| [ADR-0013](0013-versioned-behavior-baselines.md) | 版本化、不可覆盖的行为基线与哈希差异比较 | 已接受 |
| [ADR-0014](0014-legacy-hazard-archaeology.md) | 遗留风险考古：死代码、条件编译、文档漂移和证据化审核 | 已接受 |
| [ADR-0015](0015-business-function-incremental-extraction.md) | Business Function 级增量提取、checkpoint 和确定性合并 | 已接受 |\n| [ADR-0017](0017-module-stratified-business-review.md) | 按模块分层汇总与 Advisor 审查、风险聚合和可重放的 transform review | 已接受 |

- [ADR-0016：大仓库分析的有界规划和审查批次](0016-large-codebase-bounded-planning-and-review.md)

| [ADR-0018](0018-deterministic-code-evidence-graph-and-economy-preanalysis.md) | 确定性代码证据图、分片图缓存与 Economy 语义预分析 | 已接受 |

| [ADR-0019](0019-smart-func-shared-provider-and-context.md) | SmartFunc 复用项目 Provider 配置、文件 / 图片上下文和结构化输出门禁 | 已接受 |
| [ADR-0020](0020-single-persisted-code-evidence-graph.md) | CodeEvidenceGraph 是唯一持久化关系图；SemanticGraph 仅作为内存构建模型 | 已接受 |
