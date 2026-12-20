# ADR-0017：模块分层业务审查、风险聚合与可重放转换审查

- 状态：已接受
- 日期：2026-12-20

## 背景

大型遗留仓库会生成大量 Business Function 单元和 Claim。若全局综合只取排序后的前 N 项，可能遗漏后续模块；若 Advisor 只看到少量 Claim 却仅保存完整索引的哈希，也容易把“索引已绑定”误解为“全量内容已审查”。

另外，缺少运行时基线证据可能在每条业务 Claim 上重复产生相同类别的风险；逐项登记会使风险列表膨胀。大量风险需要人工处置时，单条 CLI 也会产生不必要的操作成本。

Transform 阶段的 Advisor 审查输入来自原始源码与转换产物。过去只能随转换执行，缺少使用相同输入重审的入口。

## 决策

1. 全局 Business Function 综合仍使用有界上下文，但采用按模块轮询的确定性样本；输入同时包括每个模块的单元数、Claim 数、状态分布、实际纳入数和省略数。省略项必须明确标为 unknown，不得把样本描述为全量分析。
2. Advisor Business Function review brief 按模块轮询分配最多 35 条优先 Claim 详情，并逐模块报告总量、实际提供量和未逐条审查量。完整索引 SHA-256 用于审批新鲜度，不表示 Advisor 已审查完整索引。
3. 关键业务行为缺少 runtime / test / data evidence 的风险按模块聚合，relatedBusinessItemIds 保留关联 Claim。旧版逐 Claim 风险进入 archivedEntries，保留原状态、history、责任人及决定；不静默删除，也不继续作为重复活动风险计数。
4. 提供 risk-batch / uncertainty-batch。先校验所有 ID，再执行同一事务；每个条目单独写入 history 和 AUDIT_TRAIL.jsonl。任何一个 ID 不存在时，整批不修改。
5. Transform 运行时保存输入路径及 SHA-256，不保存原始源文件内容副本。review advisor transform 按任务 ID 定位快照，逐项读取原路径并校验摘要后才允许重新调用 Advisor。
6. Business Function manifest 记录批次、单元请求、Contract 回退请求和逻辑请求合计。该计数不冒充 SDK / 服务端实际 HTTP 重试次数。
7. 所有用户可见分析文档和 Specialist memo 默认使用简体中文。每个 Specialist prompt 明示实际提供的章节范围，并记录章节清单与输入字符数。

## 后果

- 模块不会因全局截断策略而完全从摘要中消失，但样本仍然不是全量业务审查。
- 人工审批仍需审阅完整产物和未逐条审查的 Claim；不能仅依赖 Advisor 的 35 条 Claim 样本。
- 风险列表活动部分更聚焦；历史逐项记录仍保存在归档区，工作区不会因聚合而丢失先前的人工决定。
- 批量决策降低操作次数，但 CLI actor 仍是自报身份，不是企业 IAM 认证。
- Transform 重审只能针对原输入未变化的快照；输入变化时必须重新生成或建立新的转换任务，不能复用旧审查。
- 真实 Advisor 服务端覆盖率、运行时基线和百万 LOC 混合语言端到端能力仍需外部服务与真实语料验证。
