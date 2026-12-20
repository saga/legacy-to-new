# 风险与不确定性登记及 Advisor 审查流程

## 为什么要分开记录风险和不确定性

遗留系统中，原始业务专家和开发者可能已经离职。源码能告诉我们程序写了什么，却不一定能证明某条路径在当前生产环境中实际执行；历史设计文档也可能早已过时。

因此要把证据状态、风险和业务决策区分开：
- source-derived：从源码静态分析得出的候选行为。
- runtime-observed：在明确环境和版本中观察到的实际行为。
- test-observed：由固定输入和可复现测试观察到的行为。
- documented：文档记录的行为，不代表当前生产行为。
- inferred：根据现有线索推断，尚未证实。
- conflict：多个证据来源互相矛盾。
- unknown：目前没有足够证据。

unknown / inferred / conflict 不是模型可以自行补齐的空白。缺少运行时证据不代表源码行为可以删除；它仍然是默认保留候选，但不能被描述为已验证的生产行为。

## 自动生成的登记文件

执行 business 后生成：

- RISK_REGISTER.json：分析覆盖不足、业务规则冲突、关键流程 / 计算 / 状态 / 作业缺少运行时或测试证据、未映射源码资产。
- UNCERTAINTY_REGISTER.json：业务条目为 unknown / inferred / conflict、明确提出的 open questions、文件业务用途未知和范围覆盖缺口。
- AUDIT_TRAIL.jsonl：人工风险处置的追加记录。
- advisor-reviews/：Advisor 每个阶段的审查、人工处置和追加审批历史。

风险与不确定性条目包含稳定 ID、类别、标题、描述、严重性（风险登记）、来源证据、相关业务 ID、固定源码版本、分析指纹、当前状态、处置意见和 history。风险等级是审核优先级，不等价于已证实缺陷。

新一轮分析不会因为模型没有再次提及某项风险就把它删除；原条目会保留为当前分析未重现、需要人工核验。证据改变时追加 evidence-refreshed 历史。

## 风险处置

critical / high 风险未记录责任人处置前，不能批准业务理解。medium / low 项目也应有明确处理人和后续动作，但不会一律阻断所有阶段。

示例命令：

    npm run dev -- decision risk <ID> investigating <repo> --actor <reviewer> --comment "需要固定生产样例和批处理重跑证据"
    npm run dev -- decision risk <ID> accepted <repo> --actor <reviewer> --comment "Phase A 保留现有行为，风险进入 Phase B 评估"
    npm run dev -- decision risk <ID> mitigating <repo> --actor <reviewer> --comment "已建立补充回归验证和运维监控"
    npm run dev -- decision uncertainty <ID> resolved <repo> --actor <reviewer> --comment "已由固定版本的回归记录确认"

状态可以是 open、investigating、accepted、mitigating 或 resolved。每次决策都会更新条目并追加 AUDIT_TRAIL。重新生成业务分析时保留既有人工处置；若证据变化，必须重新核验，不得仅凭模型输出将其关闭。

当前 actor 是 CLI 自报字符串，不是经企业身份认证的账户。团队生产流程应由受信任的身份提供方填充 actor 并保护决策接口。

## Advisor multiple-eyes review

business、assessment、plan 和 transform 使用独立 Advisor profile。每个 profile 在 Advisor service 中启动独立咨询，不共享实现 Agent 的对话上下文，也不提供可执行工具。

| 阶段 | 审查视角 |
|---|---|
| business | domain、architect、critical-reviewer |
| assessment | architect、security、critical-reviewer |
| plan | architect、security、critical-reviewer |
| transform | engineering、security、critical-reviewer |

每份报告保存在 advisor-reviews/{stage}.json，记录模型、审查视角、输入文件 SHA-256、结构化 findings、recommendation、confidence、unresolved questions、usage、服务状态和 review ID。人工处置保存在 advisor-reviews/{stage}-approval.json，并追加到 approvals.jsonl。

以下情况会要求显式人工处置：recommendation 不是 accept；存在 critical / high finding；有未解决问题；confidence 低于 0.65；某个独立视角不可用或预算耗尽；输入上下文被裁剪；不同视角结论不一致；Advisor 被显式设置为 off。

配置项：

    ADVISOR_REVIEW_MODE=auto
    ADVISOR_SERVICE_URL=http://127.0.0.1:4318
    ADVISOR_SERVICE_TOKEN=<service-auth-token>
    ADVISOR_WORKER_MODEL=<Advisor service modelPairs 允许的 Worker model>
    ADVISOR_REVIEW_TIMEOUT_MS=180000

auto：默认模式。尝试执行全部独立视角；未配置或服务不可用时保存 unavailable 报告，并要求人工明确处置。
required：服务未配置或任一视角不可用时，直接阻断当前阶段。
off：不调用 Advisor，但会持久化 disabled 报告；仍需人工批准关闭 Advisor 的例外，不能静默跳过。

服务端必须配置 host-owned authorize callback。客户端传 Bearer token，但不传 budgetKey；Advisor host 使用已认证调用者和可信 Run metadata 计算预算键。服务 URL 仅接受 HTTPS，或本机 loopback HTTP。

当风险登记或业务 artifacts 在首次审查后发生变化，旧报告的输入 SHA-256 不再匹配。先执行以下命令重新审查并批准：

    npm run dev -- review advisor business <repo>
    npm run dev -- approve advisor business <repo> --actor <reviewer> --comment "逐项处理新的 findings；保留当前生产行为"
    npm run dev -- approve business <repo>

assessment 和 plan 阶段也可用 review advisor assessment / plan 重新审查。transform 阶段的 Advisor 审查随 transform 命令自动执行。

Advisor 是独立质询者，不是审批人。它不能批准业务规则偏离、生产执行、部署或 re-platform，也不能替代人工审批、characterization test 或新旧行为等价验证。

## 当前审计能力的边界

目前的风险 / 不确定性登记并不是完整的缺陷管理或合规 GRC 系统；actor 仍是自报值，人工决策没有企业 IAM 身份证明。机器可验证的 preservation exception / approved-change schema、逐 Claim 的例外审批和 Phase A / Phase B 独立执行门禁仍需继续实现。


## 行为基线比较登记

受控运行记录可通过 `baseline import` / `baseline compare` 形成 Phase A、Phase B 独立的哈希比较报告。导入基线只保存 case 的输入 / 输出摘要，不保存原始载荷；不同数据集指纹、源码版本或已有基线内容不得静默覆盖。

比较报告中的 changed、missing、added、unknown 都应转为风险 / 不确定性处置项，并关联 BUSINESS_LOGIC Claim 与 preservation exception。当前 CLI 在 baseline compare 后会自动把 changed / missing / added / unknown case 写入 RISK_REGISTER / UNCERTAINTY_REGISTER。若同一条目的比较证据指纹变化，旧的 accepted / resolved 处置会失效并重新打开审核。比较器也不执行旧程序或新程序，不证明数据库、文件、消息和外部副作用等价。

运行格式和边界见 [行为基线与差异测试](behavior-baseline-and-differential-testing.md)。
