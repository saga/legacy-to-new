# 现代化工作流

## 1. 核心原则

工作流由 Skill 定义，TypeScript CLI 执行确定性步骤并管理状态。模型只负责需要语义判断的分析，不负责解析源码、修改状态或批准阶段。

关键决策见 [ADR](adr/README.md)。

## 2. 最短入口

```bash
npm ci
cp .env.example .env
npm run dev -- shard /path/to/repository
```

这条命令会自动初始化工作区，完成清点、分片 AST 和实体关系图。小仓库也使用同一入口，不需要选择 discover / shard 或填写默认参数。

随后由负责人填写 INTENT.md、PREFLIGHT.md，并按阶段批准：

```bash
npm run dev -- approve preflight /path/to/repository
npm run dev -- assess /path/to/repository
npm run dev -- approve assessment /path/to/repository
npm run dev -- plan /path/to/repository
npm run dev -- approve plan /path/to/repository
```

可选的 `semantic` 命令用于导入编译器、LSP、OpenTelemetry 和跨仓库证据，并提取 COBOL / JCL / DDL 等静态候选关系。COBOL / Copybook 使用项目自有 Tree-sitter WASM 语法；JCL、BMS、CSD、PSB、DBD 等仍主要由平台语义证据层处理，并在覆盖报告中标记未解析源码。

## 3. 阶段与门禁

1. 工作区初始化：生成意图、预检、基线模板和任务状态。
2. 只读清点：记录文件、语言、清单、排除项和截断情况。
3. AST 与实体图：生成语法、导入、调用点和关系证据。
4. 人工预检：确认范围、版本、负责人、环境和禁止操作。
5. 现代化评估：模型结合有限证据提出事实、假设、风险、路径和试点。
6. 人工批准评估：确认分析范围与建议路径。
7. 迁移计划：提出工作包、依赖顺序、验收、回滚和责任人。
8. 人工批准计划：批准计划本身，不代表批准执行。

完整拓扑映射、业务规则抽取、基线执行、版本差异、受控执行、安全加固和独立验证仍为未完成阶段。当前仅提供 COBOL 平面 01 级记录到 Java record 的受限试点；不代表业务过程翻译、编译或行为等价验证已经完成。

## 4. 工作区

目标仓库下的 `.legacy-modernization/` 是控制面：

- `context.json`：目标、范围、版本、工作流及产物登记。
- `tasks.json`：唯一任务状态、依赖、检查项和证据。
- `INTENT.md`：业务问题、预期结果、约束和非目标。
- `PREFLIGHT.md`：源码边界、版本、工具链、负责人和禁止操作。
- `BASELINE.md`：基线状态；初始化不会执行构建或测试。
- `discovery.json`、`ast.json`、`entities.json`：确定性证据。
- `semantic-graph.json`：可选语义证据叠加层。
- `ASSESSMENT.md`、`MODERNIZATION_BRIEF.md`：评估和计划产物。
- `shards/`、`evidence/`、`logs/`、`cache/`：分片、证据、日志和缓存。

目录权限默认限制为当前用户；写入采用原子替换，并拒绝符号链接。工作区初始化时会写入 `.legacy-modernization/.gitignore`（内容为 `*`），使目标仓库无需修改自身 `.gitignore` 即可忽略工作区。

## 5. 证据新鲜度

扫描记录目录和文件的修改时间、文件大小及排除清单。后续评估与计划会验证扫描快照；检测到仓库变化即停止，要求重新扫描。

重新扫描会撤销预检及所有下游审批，并删除旧评估、计划和语义图。重新生成语义图会撤销评估和计划审批。重新生成评估会撤销计划审批。审批记录包含所审阅文件的 SHA-256，文件变化后不可沿用旧审批。

## 6. 安全边界

扫描只读，不执行目标项目命令。密钥文件和凭据路径在进入模型上下文前排除；日志对敏感字段做结构化遮蔽。模型工具默认关闭。转换试点只把生成结果写入现代化工作区的 output/java，不修改源仓库。更广泛的迁移修改、目标构建、测试和部署仍需要独立的隔离执行器与明确审批。

测试通过只表示本工具代码通过自动化验证，不代表目标业务系统行为等价。

## 7. 受限代码转换试点

当前唯一开放的转换命令是 COBOL 平面 01 级数据记录到 Java 17+ record：

```bash
npm run dev -- transform cobol-java /path/to/repository src/CUSTOMER.cbl
```

执行前必须完成迁移计划人工审批，且源码版本必须与发现快照一致。生成的源 IR、CodeChangeSet、Java 文件和验证报告只写入 `.legacy-modernization/`；任务状态标记为 partial。遇到未支持的数据布局或子句会直接拒绝生成。当前不转换 Paragraph / PERFORM / CALL、CICS、IMS、JCL、DB2 或 VSAM 业务过程，也不执行 Java 编译和行为等价测试。
