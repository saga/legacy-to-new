# ADR-0012：工作区并发控制、风险审计与 Advisor 多视角审查

- 状态：已接受
- 日期：2026-12-20

## 背景

遗留系统现代化分析可能持续数十分钟甚至更久。一个阶段内部可以启动多个 Specialist Agent，用户也可能在另一个终端重复执行命令。如果缺少跨进程协调，多个执行器可能基于不同的旧状态覆盖 tasks、context、业务 artifacts 或审批结论。仅记录 in_progress 无法表达任务所有权，也无法安全判断进程崩溃后谁有权恢复。

业务和代码转换过程中会持续出现未知、推断、冲突、覆盖缺口以及高风险假设。只把这些项目写在 Markdown 段落里，无法支持稳定 ID、状态追踪、决策历史和审批门禁。

生成 Agent 与审查 Agent 不应共用同一个角色视角。高影响判断需要独立 Advisor 会话，以多个专业视角挑战结论；Advisor 只能提供审查建议，不能替代人工授权。

## 决策

### 1. 工作区采用 single-writer command 模型

- 同一工作区一次只允许一个写入型 CLI 命令持有 run lock。
- 整条命令持有本地文件系统锁；锁文件记录随机 token、PID 和 host，并通过 heartbeat 更新 mtime。
- 工作区状态修改另使用短事务锁，避免长模型调用期间持有状态锁。
- 阶段 lease 包含 lease id、PID、host、attempt、heartbeatAt 和 expiresAt；提交检查项或完成任务时必须匹配 lease。
- workspace-state.json 是 canonical context + tasks 单文件快照，并带单调递增 revision；context.json 和 tasks.json 仅为兼容镜像。
- 评估 / 计划内部的 Specialist Agent 可有限并行；每个 Agent 只接收其职责所需证据，由协调器唯一汇总并写入工作区。
- 不同工作区可以并行执行；同一工作区不能并发执行多个修改型 CLI 命令。

本地锁只适用于单机本地文件系统。多主机或不可靠的共享文件系统部署必须由外部数据库 / 分布式协调器提供租约和 fencing token；不能复用本地 PID 判断冒充分布式锁。

### 2. 长任务可以心跳和安全重试

阶段开始先取得 lease，再执行 LLM、Clang、解析或转换等长操作。每次结果写入前必须仍持有对应 lease。新的执行器只有在锁保护下确认原执行进程已经退出后，才可以清理旧 lease 并重试。即使心跳暂时迟到，也不能仅凭 TTL 抢占一个仍存活的本地进程，以免产生双写。

动态转换任务必须先持久化注册，再开始执行，防止只存在于进程内存中的任务状态被丢失。

### 3. 风险与不确定性必须结构化登记

- RISK_REGISTER.json：覆盖缺口、运行时基线缺失、未映射资产、业务规则冲突及其他需要控制的风险。
- UNCERTAINTY_REGISTER.json：unknown、inferred、conflict、开放问题和未证明的业务语义。
- 条目包含稳定 ID、来源证据、source revision、analysis fingerprint、严重性 / 类别、状态、处置意见和 history。
- 重新分析时保留人工 disposition 和历史；旧条目若未被新分析再次检出，不得自动删除或改成 resolved，而是标记需要人工核验。
- critical/high 风险在业务理解审批前必须显式接受、进入 mitigation 或解决。decision 命令要求责任人和理由。
- AUDIT_TRAIL.jsonl 追加记录人工风险处置事件。批量处置必须先验证全部 ID，再一次性提交；每个 ID 单独更新 history 并追加审计事件，不能发生半批成功。\n- 缺少运行时 / 测试证据属于覆盖缺口，按模块聚合为风险；旧版逐 Claim 风险记录迁移到 archivedEntries，保留原始状态、责任人、决定和 history，不再重复进入活动风险计数。

当前 CLI actor 是自报值，除非接入宿主 IAM，否则不声称身份已经认证。

### 4. 高影响阶段使用 Advisor Multiple-eyes Review

business、assessment、plan、transform 阶段调用独立 Advisor 服务，并行使用不同 profile：

- business：domain、architect、critical-reviewer；
- assessment：architect、security、critical-reviewer；
- plan：architect、security、critical-reviewer；
- transform：engineering、security、critical-reviewer。

通过 common-agent-lib advisor-service 的 HTTP 接口调用。每次咨询由服务创建隔离、无工具的会话；客户端只提供经脱敏、裁剪并经授权的上下文。每个阶段保存结构化响应、profiles、worker/advisor model、源文件摘要、review ID、usage 和审查状态。

以下任一条件会将 decisionRequired 置为 true：建议不是 accept；出现 critical/high findings；存在未解决问题；置信度低于约定阈值；某个 Advisor 不可用；上下文被裁剪；不同视角结论不一致；或 Advisor 被显式关闭。

此时必须执行 approve advisor <stage>，由人工记录处置理由。Transform 阶段保存只含路径与 SHA-256 的输入快照，可按转换任务 ID 重新执行 review；重审前逐项校验原始输入没有变化。Advisor 的 accept 也不构成业务批准或代码发布授权。若人工先变更了风险 / 不确定性登记，原 Advisor 报告因输入摘要变化失效，可使用 review advisor <stage> 基于新证据重新审查。

默认 ADVISOR_REVIEW_MODE=auto。服务没有配置时生成 unavailable 记录，并阻断对应审批，除非人工明确记录处置。required 模式在服务不可用或部分失败时直接阻断当前阶段。off 模式会写入 disabled 报告，但仍要求人工明确批准关闭 Advisor 的例外。

服务端必须通过 host-owned authorize callback 验证身份，并由 getBudgetKey 根据已认证身份和受信 Run metadata 计算预算键。客户端不传 budgetKey。

## 替代方案

- 只用 tasks.json 原位写入：无法提供跨进程互斥或单文件一致性。
- 只用 TTL 抢占：长模型调用期间可能误判执行器失活，导致 split-brain。
- 将所有 Specialist 串行执行：安全但不必要地降低吞吐量；本项目需要协调器内部有限并发。
- 在客户端直接引入 Advisor SDK：把 Agent SDK 生命周期和服务治理耦合进转换 CLI；HTTP 服务更利于隔离部署和权限控制。
- 让 Advisor 自动修改或批准代码：违反决策与执行分离原则。

## 后果

- 同一工作区的多个 CLI 操作被串行化；扩展吞吐量应使用独立工作区或阶段内部的受控 Agent 并行。
- 本地锁不能用于多主机共享状态。
- Advisor 需要独立部署和配置；未配置时会产生明确的 unavailable 状态，不能被误认为通过。
- 风险与不确定性记录会随项目长期保留，工作区体积增加，但审核和追踪能力也随之增强。
- 当前 CLI actor 尚未通过企业身份提供方认证；生产环境需由受信任宿主注入身份或扩展审批接口。
- shard / Business Function 级抽取、可执行 golden-master 测试、生产运行基线采集和机器可验证的 preservation exception 仍是独立的后续工作。
