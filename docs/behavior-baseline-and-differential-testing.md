# 可执行行为基线与差异比较

## 目标与边界

业务场景文档不是可执行测试。行为基线导入功能把经过脱敏的受控运行结果转为可重复比较的数据集；它不启动旧系统或新系统，也不自动生成输入数据。旧系统和新系统的执行由项目自己的测试、批处理或试点环境负责。

## 运行记录格式

输入 JSON 必须符合以下结构：

\`\`\`json
{
  "schemaVersion": 1,
  "runId": "legacy-prod-like-2026-12-20",
  "phase": "phase-a",
  "sourceRevision": "legacy-git-sha-or-release",
  "capturedAt": "2026-12-20T02:00:00.000Z",
  "environment": "approved-mask-test",
  "runtime": "z/OS-release-or-container-runtime",
  "datasetFingerprint": "64-character-lowercase-sha256",
  "redactionVerified": true,
  "cases": [
    {
      "scenarioId": "daily-interest",
      "caseId": "account-active-001",
      "input": { "account": "MASKED-001", "balance": "1000.00" },
      "output": { "interest": "12.34", "status": "posted" },
      "outcome": "passed",
      "evidenceRefs": ["BUSINESS_SCENARIOS.md#daily-interest"]
    }
  ]
}
\`\`\`

`scenarioId + caseId` 必须唯一。输入和输出可以是 JSON 对象、数组或标量。数据集指纹应由受控数据集版本、脱敏规则版本和必要的参数清单共同计算；不能只使用文件名。

## 导入与比较

\`\`\`bash
npm run dev -- baseline import <repo> phase-a <legacy-run.json>
npm run dev -- baseline compare <repo> phase-a <renovated-run.json>
\`\`\`

Phase B 使用独立命名空间：

\`\`\`bash
npm run dev -- baseline import <repo> phase-b <phase-b-legacy-run.json>
npm run dev -- baseline compare <repo> phase-b <replatform-run.json>
\`\`\`

基线文件为 `BEHAVIOR_BASELINE_PHASE_A.json` / `BEHAVIOR_BASELINE_PHASE_B.json`。比较报告为对应的 `BEHAVIOR_COMPARISON_PHASE_*.json`。

导入时只持久化每个 case 的 input/output SHA-256，不持久化原始业务载荷。候选运行文件由调用方保管；比较报告同样只输出哈希、case ID、状态和证据引用。

状态含义：

- `unchanged`：输入哈希、输出哈希和 outcome 一致。
- `changed`：输入或输出变化，或 outcome 变化。
- `missing`：候选运行缺少旧基线中的 case。
- `added`：候选运行出现基线中没有的 case。
- `unknown`：任一侧 outcome 未知。

任何差异都不是自动批准的行为变化。baseline compare 要求先存在业务 artifacts，并把 changed / missing / added / unknown 自动登记到 RISK_REGISTER.json 与 UNCERTAINTY_REGISTER.json。风险登记变化后，必须重新执行 `review advisor business`，逐项审查并处置；审核人仍需关联业务 Claim，并通过保真例外审批授权任何行为偏离。

## 强制限制

- 不允许用不同 `datasetFingerprint` 做直接等价比较。
- 已存在的基线不可被不同源码版本或数据集版本静默覆盖。
- `redactionVerified: true` 是导入方声明，不代表工具完成了隐私扫描。不得导入生产凭据、个人信息或未批准的生产载荷。
- 哈希相同只证明导入 JSON 字段相同，不证明数据库状态、文件、消息、外部接口、副作用顺序、时间窗口、并发行为或重启语义相同。
- 环境、运行时、配置、依赖和外部服务必须单独记录并审查。当前比较器不会推断环境等价，也不执行数值容差比较。
- JSON 字段的语义规范化由测试语料生产方负责。例如金额精度、时区、排序和浮点容差必须在生成 run JSON 前定义；不能在比较时随意忽略差异。

## 尚未覆盖

当前实现是受控运行记录的导入和哈希差异比较，不是自动化 characterization harness。仍需为具体技术栈提供旧系统/新系统执行适配器、数据库快照比较、文件与消息副作用采集、批处理重启和重试场景、性能基线及可配置容差。每种适配器都应独立版本化，并将采集配置纳入 dataset/environment 指纹。
