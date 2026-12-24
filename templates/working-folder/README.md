# 工作区模板（结构版本 2）

CLI 会在目标仓库下创建私有目录 `.legacy-modernization/`。UUID、绝对路径、时间戳和任务状态由工作流自动生成。

## 控制与决策文件

- `workspace-state.json`：唯一权威状态快照，包含 schema 版本、revision、context 和 tasks；由 CLI 原子更新。
- `context.json`、`tasks.json`：为旧工具保留的兼容镜像，不是权威状态来源。旧工作区缺少快照时，加载器仍会从这两个文件迁移读取。
- `INTENT.md`：人工填写业务问题、期望结果、首选路径、约束、非目标和负责人。
- `PREFLIGHT.md`：人工确认范围、环境、工具链、历史尝试、源码版本、负责人和禁止操作。
- `BASELINE.md`：基线状态和源码 / 环境版本；初始化不会运行构建或测试。
- `agent-routing.json`：模型档位、角色路由、并发上限和摘要长度。
- `code-evidence-graph.json`：唯一根级持久化关系图，包含实体、语义、resolver、原始来源 ID、解析状态和受限查询索引；`semantic` 命令更新其语义补充区域。
- `shards/<id>/entities.json`：仅供分片增量分析使用的 EntityGraph 内部缓存；Semantic 读取前会校验源码输入、AST / 图哈希及构建指纹。
- `coverage-ledger.json`：独立记录文件解析覆盖、截断、未解析关系和语义证据覆盖状态。
- `discovery.json` / `ast.json`：模型调用前生成的本地清点和原始语法证据。
- `ASSESSMENT.md`：预检批准后生成的评估。
- `MODERNIZATION_BRIEF.md`：评估批准后生成的迁移计划。

任务是否完成，以 `workspace-state.json` 中的任务状态和必需检查证据为准。直接编辑 `tasks.json` 兼容镜像不会产生有效状态变更或人工审批。

## 后续阶段产物

TOPOLOGY.json、TOPOLOGY.html、DATA_OBJECTS.md、BUSINESS_RULES.md、BUSINESS_LOGIC.md、RULE_REVIEWS.json、DELTA_CATALOG.md、PLAYBOOK.md、VERIFICATION.md、VERIFICATION.json、SECURITY_FINDINGS.md、REPORT.html 和 EVIDENCE_MANIFEST.json 预留为后续产物。对应执行阶段尚未启用，不会在初始化时伪造这些文件。

## 目录

以下是初始化后的工作区结构示意。`workspace-state.json` 由 CLI 生成；`context.json` 和 `tasks.json` 是兼容镜像。

```text
.legacy-modernization/
├── workspace-state.json
├── context.json
├── tasks.json
├── INTENT.md
├── PREFLIGHT.md
├── BASELINE.md
├── discovery.json
├── ast.json
├── code-evidence-graph.json      # 唯一根级持久化关系图
├── coverage-ledger.json
├── BUSINESS_LOGIC.md          # 增强 Markdown 业务语义规格，业务规则阶段启用后填写
├── ASSESSMENT.md
├── MODERNIZATION_BRIEF.md
├── agent-routing.json
├── semantic-evidence/
├── shards/
│   ├── manifest.json
│   ├── portfolio.json
│   └── <shard-id>/
│       ├── ast.json
│       ├── entities.json           # 分片内部缓存，不是根级产物
│       └── checkpoint.json
├── baseline/
├── evidence/
│   ├── inventory/
│   ├── ast/
│   ├── topology/
│   ├── rules/
│   ├── build/
│   ├── tests/
│   ├── verification/
│   └── security/
├── shards/business-rules/
├── equivalence/
│   ├── canary/
│   └── fresh/
├── logs/
├── cache/
└── scratch/
```

## 状态与来源契约

任务只有在必需检查全部完成、每项检查都有证据、依赖任务均完成后才可标记 done。任务状态由 `workspace-state.json` 维护；人工审批是独立任务，不得由模型输出或直接编辑兼容镜像代替。

扫描记录目录和文件指纹。源码发生变化时，必须重新扫描；相关下游产物和审批会自动失效。审批记录绑定被审阅文件的 SHA-256，文件修改后不可沿用。

所有运行产物应记录源码版本、工具版本、生成时间和证据引用。工作区保持本地、当前用户可访问并被 Git 忽略。不得保存凭据、原始生产数据或完整源码副本。

## 业务逻辑规格

`BUSINESS_LOGIC.md` 使用增强 Markdown 保存语言无关的业务语义。一个文件包含一个 `@logic` 根定义，下面可以有流程、规则、计算、状态、实体和场景 Block。每个 Block 下的 Claim 分别记录源码观察、文档结论和推断；Evidence 统一存放并由 ID 引用。LLM 不得生成 `confirmed`，必须由宿主在身份和权限检查后写入人工 Review。
