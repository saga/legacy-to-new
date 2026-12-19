# legacy-to-new

面向遗留应用现代化的证据优先工作流。当前仓库没有可迁移的业务源码，因此第一阶段先建立可执行的 **Discovery → Assessment → Migration Planning** 基础，而不是虚构旧系统结构或直接生成代码补丁。

## 当前能力

- **Repository Discovery**：扫描源码、构建清单、入口文件和语言分布；绑定本次扫描时间与仓库路径。
- **Modernization Assessment**：把静态发现结果和受限的安全文件摘录交给 AI，生成带路径证据、风险和未知项的评估。
- **Migration Planning**：生成按依赖顺序组织、可人工审阅的迁移计划，要求每个工作项明确前置条件、验收方式和回滚策略。
- **双 Agent Provider**：支持 Microsoft Copilot SDK 与 Tencent CodeBuddy Agent SDK；调用层统一为 provider-neutral contract。

本版本不自动修改源文件、不执行构建脚本、不运行未知项目的安装命令，也不部署生产系统。自动执行应在旧系统基线、目标架构、行为等价 Judge、审批和隔离工作区准备好之后单独实现。

## 环境要求

- Node.js >= 22.13
- npm
- 使用 Copilot 时：已完成 Copilot SDK 支持的认证（例如已登录的 Copilot CLI 凭据或受支持的 token / BYOK 配置）。
- 使用 Tencent 时：安装并配置 CodeBuddy / WorkBuddy 支持的 CLI 与认证方式。

## 安装

```bash
npm install
cp .env.example .env
```

不要把 token、API key 或企业凭据提交到仓库。SDK 使用其支持的现有登录态或环境凭据；本项目不保存凭据。

## 使用

```bash
# 静态发现，不调用模型
npm run discover -- /path/to/legacy-repository

# 生成现代化评估
AI_PROVIDER=copilot npm run assess -- /path/to/legacy-repository

# 或切换腾讯 Agent SDK
AI_PROVIDER=tencent npm run assess -- /path/to/legacy-repository

# 读取已保存的 assessment 并生成迁移计划
npm run plan -- /path/to/legacy-repository
```

也可以直接运行 CLI：

```bash
npx tsx src/cli.ts discover /path/to/repository
npx tsx src/cli.ts assess /path/to/repository --provider tencent --model deepseek-v4.1-flash
npx tsx src/cli.ts plan /path/to/repository --provider copilot
```

产物写入目标仓库下的 `.legacy-modernization/`：

- `discovery.json`：静态扫描快照。
- `assessment.md`：系统现状、现代化差距、风险、证据和待确认问题。
- `migration-plan.md`：依赖 DAG 风格的分阶段任务、验收标准和回滚要求。

建议先在目标仓库副本上运行。扫描器会跳过常见生成目录、依赖目录、环境文件、密钥文件和疑似凭据路径；模型上下文只包含有限数量的安全文本摘录。评估前仍应审查本地数据分级和组织的数据出境策略。

## Provider 选择

| Provider | SDK | 默认模型 | 运行方式 |
|---|---|---|---|
| `copilot` | `@microsoft/copilot-sdk` | `auto` | 使用 `mode: "empty"`，不开放 ambient tools |
| `tencent` | `@tencent-ai/agent-sdk` | `deepseek-v4.1-flash` | 使用 `query()`，不加载用户 / 项目 settings，不开放工具，不持久化 SDK session |

`AI_PROVIDER` 可选 `copilot` 或 `tencent`。`COPILOT_MODEL`、`TENCENT_MODEL` 可以分别设置模型；`AI_MODEL` 提供通用覆盖。通过命令行传入的 `--provider` / `--model` 优先级最高。

## 工程边界

1. 静态分析和真实文件是代码事实来源；LLM 输出是待审阅的解释，不是系统事实。
2. 每条重要判断必须引用仓库路径；无法确认的业务规则标记为 unknown / needs-owner-confirmation。
3. 先建立旧系统可重复的构建、测试、接口和数据基线，再开始变更。
4. 机械迁移优先使用确定性 codemod / AST 工具；LLM 处理需要语义判断的任务。
5. 计划先于执行；Agent 不能自行批准高风险操作、扩大文件范围或访问生产环境。
6. 验证应由独立执行器提供日志、退出码、测试报告和行为对比结果，不能接受 Agent 自述作为通过证据。

详细流程见 [docs/modernization-workflow.md](docs/modernization-workflow.md)。
