# legacy-to-new

面向遗留系统现代化的证据优先工具。先用确定性扫描建立源码证据，再由模型辅助评估和制定计划；所有关键决策都保留人工审批。

## 快速开始

环境要求：Node.js 26 或更高版本、npm。

```bash
npm ci
cp .env.example .env
npm run dev -- shard /path/to/repository
```

**先记住这一条命令即可。** 它会自动创建工作区，完成文件清点、分片 AST 分析和依赖图构建；不需要再执行 init、discover 或手动设置分片参数。

在 WorkBuddy 宿主会话内运行 `assess` / `plan` 时，会自动使用宿主注入的本地模型代理（默认 `tencent` 提供方与 `hy4flash` 模型），无需额外配置；在外部终端运行则需要本机 CodeBuddy/WorkBuddy CLI 已登录。

结果保存在目标仓库的 `.legacy-modernization/` 目录中。该目录已加入 Git 忽略规则。

## 后续流程

1. 填写 `.legacy-modernization/INTENT.md` 和 `PREFLIGHT.md`。
2. 执行 `npm run dev -- approve preflight /path/to/repository`。
3. 执行 `npm run dev -- assess /path/to/repository`，审阅评估结果。
4. 执行 `npm run dev -- approve assessment /path/to/repository`。
5. 执行 `npm run dev -- plan /path/to/repository`，审阅迁移计划。
6. 执行 `npm run dev -- approve plan /path/to/repository`。

如需补充 SQL、COBOL、JCL、编译器 / LSP 或 OpenTelemetry 证据，可在扫描后执行：

```bash
npm run dev -- semantic /path/to/repository
```

语义分析是可选步骤。外部证据必须先按文档整理为规范 JSON；工具不会自动启动编译器、LSP 或采集运行轨迹。

COBOL / Copybook 已接入项目自有 Tree-sitter WASM 语法；`dev`、`build`、`test` 和 `start` 会自动生成并验证 WASM，无需手工安装全局 Tree-sitter CLI。JCL、BMS、CSD、DDL、DCL、PSB、DBD、汇编和调度器仍通过语义证据层分析，不会被误报为已完成 AST 解析。`shard` 会在 `shards/portfolio.json` 中记录未解析源码；静态候选不得当作编译器或运行时证据。

## 命令

| 命令 | 用途 |
|---|---|
| `npm run dev -- shard <仓库>` | 默认入口：清点、分片、AST 和依赖图 |
| `npm run dev -- semantic <仓库>` | 构建可选语义证据图 |
| `npm run dev -- approve <阶段> <仓库>` | 记录人工审批：preflight / assessment / plan |
| `npm run dev -- assess <仓库>` | 生成现代化评估 |
| `npm run dev -- plan <仓库>` | 生成迁移计划 |
| `npm run dev -- status <仓库>` | 查看阶段状态 |

常用开发脚本只有五个：`dev`、`build`、`test`、`verify`、`start`。命令行参数直接传给统一 CLI，不再为每个子命令单独设置 npm 脚本。

## 设计边界

- 扫描、AST 和图构建在调用模型前完成；扫描期间不执行目标仓库脚本、安装钩子、构建或测试。
- 所有覆盖缺口、忽略目录、超大文件和符号链接都会进入清点结果；截断结果不能宣称完整。
- 源码、预检、评估和计划发生变化时，下游审批必须重新完成。
- 语法调用关系不等于编译器解析出的真实调用图；静态模式与 COBOL/JCL 结果都是待核验线索。
- 执行迁移、构建、安装、测试、部署和源代码修改仍处于禁用状态；计划批准不等于执行授权。

## 验证

```bash
npm run verify
```

执行 TypeScript 构建和全部自动化测试。CI 使用 Node.js 26。

## 架构决策

关键约束和取舍记录在 [架构决策记录](docs/adr/README.md)。维护流程见 [现代化工作流](docs/modernization-workflow.md)，大仓库策略见 [大仓库操作手册](docs/large-codebase-playbook.md)。
