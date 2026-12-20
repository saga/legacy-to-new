# 现代化工作流

## 1. 核心原则

工作流由 Skill 定义，TypeScript CLI 执行确定性步骤并管理状态。模型只负责需要语义判断的分析，不负责解析源码、修改状态或批准阶段。

业务与领域需求反向工程是所有现代化路径的强制前置条件，包括保真 1:1 转换、业务驱动重写和混合方式。关键决策见 [ADR](adr/README.md)，尤其是 [ADR-0010](adr/0010-mandatory-business-reverse-engineering.md)。

## 现代化阶段顺序

默认先完成 Phase A 应用翻新，再启动 Phase B re-platform。Phase A 以当前稳定生产行为作为事实业务需求基线，尽量保持现有平台、数据库和外部契约；当翻新版本完成新旧行为验证、部署 / 回滚验收并稳定运行后，才能单独批准 Phase B。

不要在同一个迁移计划中默认同时进行大规模代码重写、数据库替换、平台迁移和部署拓扑重构。若外部支持终止、合规或安全要求迫使阶段重叠，必须有独立 ADR 和额外风险控制。详见 [ADR-0011](adr/0011-renovate-before-replatform.md)。

## 2. 最短入口

```bash
npm ci
cp .env.example .env
npm run dev -- shard /path/to/repository
```

这条命令会自动初始化工作区，完成清点、分片 AST 和实体关系图。小仓库也使用同一入口，不需要选择 discover / shard 或填写默认参数。

随后填写 INTENT.md、PREFLIGHT.md，并按以下顺序执行。业务反向工程和审批是最终评估的强制前置条件：

```bash
npm run dev -- approve preflight /path/to/repository
npm run dev -- business /path/to/repository
npm run dev -- approve business /path/to/repository
npm run dev -- assess /path/to/repository
npm run dev -- approve assessment /path/to/repository
npm run dev -- plan /path/to/repository
npm run dev -- approve plan /path/to/repository
```

已有 v2 工作区必须显式升级，不能直接沿用旧工作流审批：

```bash
npm run dev -- migrate /path/to/repository
```

迁移会追加新任务，并使旧评估、计划及下游审批失效。

可选的 `semantic` 命令用于导入编译器、LSP、OpenTelemetry 和跨仓库证据，并提取 COBOL / JCL / DDL 等静态候选关系。COBOL / Copybook 使用项目自有 Tree-sitter WASM 语法；JCL、BMS、CSD、PSB、DBD 等仍主要由平台语义证据层处理，并在覆盖报告中标记未解析源码。

## 3. 阶段与门禁

1. 工作区初始化：生成意图、预检、基线模板和任务状态。
2. 只读清点：记录文件、语言、清单、排除项和截断情况。
3. AST 与实体图：生成语法、导入、调用点和关系证据。
4. 人工预检：确认范围、版本、负责人、环境和禁止操作。
5. **业务需求反向工程**：按业务能力和模块分片，恢复业务上下文、流程、规则、计算、状态、实体、数据语义、接口、副作用和行为场景。
6. **业务理解人工审核**：审阅五项业务 artifacts、来源证据、覆盖范围、冲突和未知项。业务专家不可获得时，由项目 / 系统负责人、架构师和 QA 审核 AS-IS 保真基线；任何偏离当前稳定生产行为的例外必须由有权决策人单独批准。
7. 最终现代化评估：在业务理解基线上比较保真转换、业务重写和混合方式，说明逐模块选择理由。
8. 人工批准评估：批准范围、路径、关键假设和仍需解决的缺口。
9. 迁移计划：提出工作包、依赖顺序、保真边界、兼容策略、验收、回滚和责任人。
10. 人工批准计划：批准计划本身，不代表批准执行。

业务反向工程对所有路径强制，不能因为选择 1:1 转换而跳过。其产物契约见 [ADR-0010](adr/0010-mandatory-business-reverse-engineering.md)。

CLI 已接入第 5、6 阶段：business 生成五项 artifacts，approve business 校验 manifest 和文件摘要并记录审批；assess、plan、transform 会验证业务审批及产物新鲜度。完整拓扑映射、基线执行、版本差异、受控执行、安全加固和独立验证仍有未完成部分。当前 COBOL 平面 01 级记录到 Java record 试点不代表业务过程翻译、编译或行为等价验证已经完成。

## 4. 工作区

目标仓库下的 `.legacy-modernization/` 是控制面：

- `context.json`：目标、范围、版本、工作流及产物登记。
- `tasks.json`：唯一任务状态、依赖、检查项和证据。
- `INTENT.md`：业务问题、预期结果、约束和非目标。
- `PREFLIGHT.md`：源码边界、版本、工具链、负责人和禁止操作。
- `BASELINE.md`：基线状态；初始化不会执行构建或测试。
- `BUSINESS_CONTEXT.md`、`BUSINESS_LOGIC.md`、`BUSINESS_TRACEABILITY.json`、`BUSINESS_SCENARIOS.md`、`BUSINESS_GAPS.md`：所有路径必需的业务反向工程 artifacts；证据不足时也必须存在并明确标注缺口。
- `discovery.json`、`ast.json`、`entities.json`：确定性证据。
- `semantic-graph.json`：可选语义证据叠加层。
- `ASSESSMENT.md`、`MODERNIZATION_BRIEF.md`：评估和计划产物。
- `shards/`、`evidence/`、`logs/`、`cache/`：分片、证据、日志和缓存。

目录权限默认限制为当前用户；写入采用原子替换，并拒绝符号链接。工作区初始化时会写入 `.legacy-modernization/.gitignore`（内容为 `*`），使目标仓库无需修改自身 `.gitignore` 即可忽略工作区。

## 业务反向工程产物契约

每个项目和模块均必须交付以下五项文件，不能只为计划重写的模块生成：

| Artifact | 内容 |
|---|---|
| `BUSINESS_CONTEXT.md` | 系统目的、业务能力、参与者、边界、上下游、业务事件和领域词汇 |
| `BUSINESS_LOGIC.md` | 流程、规则、计算、状态、实体和业务场景，以 Claim / Evidence / Review 表达 |
| `BUSINESS_TRACEABILITY.json` | 业务 ID 到源码、ProgramIR / 图、数据、SQL、接口、消息、作业、配置、测试和运行证据的双向映射 |
| `BUSINESS_SCENARIOS.md` | 正常、边界、拒绝、异常、重试、幂等、重启和恢复场景，以及数据变化和外部副作用 |
| `BUSINESS_GAPS.md` | 未知、冲突、推断、未分析范围、待确认问题、影响和责任人 |

所有 artifacts 必须绑定源码修订版本和分析范围。每项关键结论必须有可复查证据；模型只能生成待审查 Claim，不能自行确认。证据不足不是跳过文件的理由，应显式记录 unknown / partial / conflict / not assessed / not applicable。关键缺口未解决时可以继续只读调查或隔离原型，但不能批准生产现代化路径。

## 5. 证据新鲜度

扫描记录目录和文件的修改时间、文件大小及排除清单。后续评估与计划会验证扫描快照；检测到仓库变化即停止，要求重新扫描。

重新扫描会撤销预检及所有下游审批，并删除旧评估、计划和语义图。重新生成语义图会撤销评估和计划审批。重新生成评估会撤销计划审批。审批记录包含所审阅文件的 SHA-256，文件变化后不可沿用旧审批。业务 artifacts 或其来源证据变化时，也必须撤销依赖它们的评估、路径选择、计划和后续审批。

## 6. 安全边界

扫描只读，不执行目标项目命令。密钥文件和凭据路径在进入模型上下文前排除；日志对敏感字段做结构化遮蔽。模型工具默认关闭。转换试点只把生成结果写入现代化工作区的 output/java，不修改源仓库。更广泛的迁移修改、目标构建、测试和部署仍需要独立的隔离执行器与明确审批。

测试通过只表示本工具代码通过自动化验证，不代表目标业务系统行为等价。

## 7. 受限代码转换试点

当前唯一开放的转换命令是 COBOL 平面 01 级数据记录到 Java 17+ record：

```bash
npm run dev -- transform cobol-java /path/to/repository src/CUSTOMER.cbl
```

执行前必须完成迁移计划人工审批，且源码版本必须与发现快照一致。生成的源 IR、CodeChangeSet、Java 文件和验证报告只写入 `.legacy-modernization/`；任务状态标记为 partial。遇到未支持的数据布局或子句会直接拒绝生成。当前不转换 Paragraph / PERFORM / CALL、CICS、IMS、JCL、DB2 或 VSAM 业务过程，也不执行 Java 编译和行为等价测试。
