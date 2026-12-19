# legacy-to-new

面向遗留应用现代化的 **Skill 驱动、证据优先** 工作流。业务流程由 Agent Skills 定义，TypeScript CLI 负责确定性编排；静态 AST 与实体关系图在任何 LLM 调用之前生成。

当前仓库提供工作流工具链，不包含待迁移的业务系统源码，因此不会声称已完成某个业务应用的迁移。

## 核心设计

### Working folder：一个迁移项目的总控状态

目标仓库下创建 `.legacy-modernization/`：

| 文件 | 用途 |
|---|---|
| `context.json` | 全局控制：目标仓库、workflow Skill 版本、当前阶段、状态、产物索引 |
| `tasks.json` | 进度状态机：依赖、pending/in_progress/done/blocked、必需检查项和证据 |
| `discovery.json` | 源码清单、语言、构建系统、manifest、入口 |
| `ast.json` | 本地 AST 解析、声明、imports、calls、行范围、语法错误与不支持的语言 |
| `entities.json` | 带 provenance 的实体图和有类型关系边 |
| `assessment.md` | 静态证据完成之后的语义评估 |
| `migration-plan.md` | 人工批准评估之后的迁移方案 |

样板位于 [templates/working-folder](templates/working-folder)。

### Workflow 由 Agent Skills 驱动

- [Workflow Skill](skills/workflows/legacy-modernization/SKILL.md) 的 YAML metadata 定义阶段、依赖、执行类型和 required checks。
- [Capability Skills](skills/capabilities/) 定义每个阶段的行为与输出要求。
- CLI 读取并校验 Skill，将其步骤生成 `tasks.json`，然后按 Skill 顺序执行确定性步骤、记录检查项与证据。
- SDK Provider 只负责文本生成；不管理流程状态、审批、工作区或产物生命周期。

### 静态 AST / 实体图先于 LLM

`discover` 不调用模型，顺序固定：

1. TypeScript 实现只读文件清单和 manifest 检测。
2. TypeScript / JavaScript 使用 TypeScript Compiler API；Python 使用本地 Python 标准库 `ast`。语法解析不执行目标代码。
3. 用确定性 TypeScript 逻辑生成 files / symbols / packages / unresolved references 节点，以及 `contains` / `imports` / `depends_on` / `calls` 关系。
4. 记录解析错误和尚未支持的扩展名；不伪装成已完成的调用图或业务知识图。
5. 最后才允许 LLM 进行业务语义解释和迁移方案分析。

TypeScript 7 原生 `tsc` 用于 build/typecheck；AST 工具通过 TypeScript 6 compatibility API 运行，这是 TypeScript 官方公布的 7.0 并行兼容模式。其他语言先显式标记为 unsupported；可通过专用 AST 或 Tree-sitter grammar adapter 扩展。机械转换优先由 AST codemod/程序实现。

## 环境

- Node.js >= 22.13
- npm
- Python 3：需要解析 Python 源码时使用；无法调用 Python 时会在 `ast.json` 中记录 parser error
- Copilot：完成 Copilot SDK 支持的认证
- Tencent：配置 CodeBuddy / WorkBuddy SDK 运行环境和认证

安装：

```bash
npm install
cp .env.example .env
```

不要提交真实 token、API key 或企业凭据。

## CLI

```bash
# 初始化工作目录
npm run init -- /path/to/legacy-repository

# 确定性 inventory + AST + entity graph（零 LLM 调用）
npm run discover -- /path/to/legacy-repository

# 语义评估
AI_PROVIDER=copilot npm run assess -- /path/to/legacy-repository
# 人工读完并批准 assessment.md 后，才能 plan
npm run approve -- assessment /path/to/legacy-repository

# 迁移计划
npm run plan -- /path/to/legacy-repository
# 审阅迁移计划
npm run approve -- plan /path/to/legacy-repository

# 查看任务/检查项进度
npm run status -- /path/to/legacy-repository
```

也支持 `--provider copilot|tencent`、`--model name`、`--timeout-ms value`。

## Verification

```bash
npm run verify
```

运行 build、typecheck 和 tests。测试覆盖 AST 解析、实体图 provenance、Skill workflow 校验、working-folder 状态依赖与审批门禁。

## Safety boundary

- 不执行遗留仓库的脚本、安装钩子、build/test/deploy 命令。
- 不把密钥、token 或 credential 文件放入模型上下文。
- 不允许 LLM 重建或捏造 parser 已经能确定的结构性事实。
- 不允许生成评估自动触发迁移执行。
- `controlled-execution` 在 workflow Skill 中保持 blocked，直到沙箱、审批、工具白名单、独立验证、审计和回滚齐备。

详细设计见 [docs/modernization-workflow.md](docs/modernization-workflow.md)。
