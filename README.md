# legacy-to-new

面向遗留应用现代化的 **Skill 驱动、证据优先** 工作流。业务流程由 Agent Skills 定义，TypeScript CLI 负责确定性编排；静态 AST 与实体关系图在任何 LLM 调用之前生成。

当前仓库提供工作流工具链，不包含待迁移的业务系统源码，因此不会声称已完成某个业务应用的迁移。

## 核心设计

### 1. Working folder：每个 engagement 的控制面

目标仓库下创建私有工作目录 .legacy-modernization/（Git 忽略）：

| 文件 | 用途 |
|---|---|
| context.json | 全局控制：source revision / scope、read-only 边界、目标、track、preflight/baseline 状态、工作流版本和产物索引 |
| tasks.json | 唯一进度状态机：依赖、执行模式、开关、required checks、证据和时间戳 |
| INTENT.md | 人工表达业务问题、目标结果、约束、非目标和期望迁移路径 |
| PREFLIGHT.md | 人工确认全量或切片范围、toolchain、测试环境、历史尝试、owner 和禁止事项 |
| BASELINE.md | 旧系统基线状态；初始化不会执行 build/test |
| discovery.json / ast.json / entities.json / semantic-graph.json | LLM 之前生成的静态与语义依赖证据（按证据类型和覆盖度分层） |
| ASSESSMENT.md | 证据驱动的现代化评估，preflight 批准之后才允许生成 |
| MODERNIZATION_BRIEF.md | 人工批准评估之后生成的、按迁移路径划分的执行计划 |

其余 topology、business rules、delta catalog、verification、security 和 report 产物也预先注册。证据目录按 inventory / AST / topology / rules / build / tests / verification / security 分区，业务规则使用 shards，等价性验证使用 canary 和 fresh cases 分区。

完整样板与运行时契约见 [templates/working-folder](templates/working-folder)。

### 2. Agent Skills 驱动的产品流程

- [Workflow Skill](skills/workflows/legacy-modernization/SKILL.md) 的 YAML metadata 定义阶段、依赖、执行类型和 required checks。
- [Capability Skills](skills/capabilities/) 定义每个阶段的行为与输出契约。
- CLI 加载并校验 Skill，将其定义转换为 tasks.json，并强制执行 task dependency 与审批门禁。
- SDK Provider 只负责模型文本生成；不管理工作流状态、人工审批、文件或产物生命周期。
- 从 Claude 官方 [code-modernization 插件](docs/reference/claude-plugins-official/code-modernization/) 强化吸收了 preflight、拓扑映射、业务规则二次复核、三类迁移路径、pilot/canary、独立验证和安全加固方法。原始上游目录按 Apache-2.0 许可完整镜像并保留来源快照。

### 3. 确定性 AST / 实体图先于 LLM

discover 不调用模型，顺序固定：

1. TypeScript CLI 执行有边界的只读文件清单和 manifest 检测。
2. 所有支持的源码统一使用官方 `web-tree-sitter` WASM runtime 和预编译 `tree-sitter-wasm` grammar；不运行目标仓库的脚本、构建钩子或本地编译过程。
3. 语言 grammar 自带的 `tags.scm` 查询负责提取 class / function / method / call 等语法标签；对 TypeScript / TSX 补充标准 Tree-sitter query。import 节点由 grammar AST 定位，再提取模块字面量。
4. 确定性逻辑生成 files / symbols / packages / unresolved references 节点，以及 contains / imports / depends_on / calls 关系；语法错误、query 不支持和未安装 grammar 都明确记录。
5. 只有静态证据阶段完成且人工批准 PREFLIGHT.md 后，才允许 LLM 进行业务语义解释和迁移方案分析。

当前 grammar 覆盖 JS / TS / JSX / TSX、Python、Java、Kotlin、Groovy、Scala、Go、Rust、C / C++、C#、PHP、Ruby、R、Objective-C、Swift、Dart、SQL、Protobuf、GraphQL 和 HCL / Terraform。个别 grammar 若没有上游 `tags.scm`，仍可提供语法树，但不会虚报已提取完整 symbol / call 信息。Tree-sitter 提供语法结构而非编译器级类型分析；跨文件类型绑定、反射、动态 dispatch 和完整 semantic call graph 仍需对应语言的 compiler / language-server indexer 补充。现在可单独运行 `npm run semantic -- /path/to/repo` 构建语义证据 overlay：导入规范化 compiler/LSP 和 OpenTelemetry 数据，并提取 SQL、C/C++ 文件/队列、CMake/vcpkg/submodule、COBOL/JCL 候选关系；启发式边均保留其证据渠道和低/中置信度，不等同于完整语义解析。详见 [语义证据与 POC](docs/semantic-evidence-and-outcomes.md)。机械转换优先使用经过测试的 AST codemod/程序实现。

### 4. 迁移路径不是单一 upgrade

评估和计划必须比较并选择合适路径：

- **Uplift**：同一技术栈升级；pin 版本与工具链，建立“实际被源代码使用”的 breaking-change delta catalog，dual-target harness，先迁移一个 pilot，再按依赖批次推进。
- **Transform**：模块级转换；先写 characterization tests，旧/新实现并行，用相同输入做等价性比较。
- **Reimagine**：从经确认的业务规则和规格重建目标架构；独立架构评审及人工批准前不开始脚手架或并行实现。
- **Rehost / replace / investigate**：明确系统切片、外部契约和迁移边界，不把替换项目伪装成逐行等价迁移。

### 5. 证据与安全原则

- 规则写成 Given / When / Then，带精确 path:line-line 来源；要求第二次独立质疑和业务 owner 确认。
- 先保存可复现 baseline，再运行 characterization tests、pilot、canary 和 clean reruns。
- 独立验证需要测试覆盖 accepted rules、证明测试对故障敏感、使用新鲜边界用例，并输出可重放的 proof pack。
- Secrets 在扫描和模型上下文之前隔离。patch 需人工审阅，不会自动应用到遗留源仓库。
- 报告不等于批准，测试通过不等于业务等价，LLM 的回答不能完成任务状态。
- 控制执行和所有扩展执行阶段保持 blocked，直到隔离环境、工具/路径白名单、credential isolation、审计、取消、回滚和独立验证落实。

### 6. Large-codebase operating mode

对于几十万至百万行代码、多仓库或主机系统，不能把整仓源码直接交给模型。采用分层证据与 shard 工作方式：固定源码 revision，先建立规模/覆盖清单和目录地图，再以 AST、LSP、构建依赖、数据结构、批处理作业与获批的运行时证据构建关系；按业务能力/部署单元切片；文件级、模块级、子系统级逐层汇总；业务规则由独立复核和 owner 确认；最终按依赖波次渐进迁移并独立做新旧行为对照。

详细步骤、shard manifest、交付物、COBOL/批处理特别注意事项、质量门禁和当前 CLI 限制见 [docs/large-codebase-playbook.md](docs/large-codebase-playbook.md)。

**当前边界：** 普通 `discover` 仍是轻量模式（默认 3,000 文件 / 2,000 AST 文件）。大型仓库改用 `shard`：默认最多清点 100,000 文件、深度 24，按 manifest/module 与路径哈希分片，默认每片 500 文件，支持检查点和内容哈希增量重算。达到 inventory 上限时 coverage 仍标记为 truncated。shard runner 不等于 compiler/LSP 类型解析或 runtime/data lineage；动态 dispatch、reflection、数据库/队列/作业隐式耦合仍需专门证据。

## 环境

- Node.js >= 22.13
- npm
- Copilot：完成 Copilot SDK 支持的认证
- Tencent：配置 CodeBuddy / WorkBuddy SDK 运行环境和认证

安装：

~~~bash
npm ci
cp .env.example .env
~~~

不要提交真实 token、API key 或企业凭据。

## CLI：当前已启用路径

~~~bash
# 初始化工作目录（写入 INTENT / PREFLIGHT / BASELINE 样板和证据目录）
npm run init -- /path/to/legacy-repository

# 轻量 inventory + AST + entity graph（零 LLM 调用）
npm run discover -- /path/to/legacy-repository

# 大仓库：分片 AST / graph，支持断点续跑与增量缓存
npm run shard -- /path/to/legacy-repository --max-files 100000 --max-depth 24 --shard-size 500 --concurrency 4

# 强制重建分片（忽略缓存）
npm run shard -- /path/to/legacy-repository --force

# 建立语义证据 overlay（可选 compiler.json / lsp.json / runtime.json / repositories.json）
npm run semantic -- /path/to/legacy-repository

# 人工完成 INTENT.md 和 PREFLIGHT.md，再批准 preflight
npm run approve -- preflight /path/to/legacy-repository

# 语义评估
AI_PROVIDER=copilot npm run assess -- /path/to/legacy-repository
# 人工审阅 ASSESSMENT.md 后批准
npm run approve -- assessment /path/to/legacy-repository

# 迁移计划 / brief
npm run plan -- /path/to/legacy-repository
# 人工审阅 MODERNIZATION_BRIEF.md 后批准
npm run approve -- plan /path/to/legacy-repository

# 查看任务/检查项进度
npm run status -- /path/to/legacy-repository
~~~

也支持 --provider copilot|tencent、--model name、--timeout-ms value。模型按 Skill / sub-agent 配置于 `.legacy-modernization/agent-routing.json`；role 路由优先于 Skill 路由，再回落到默认 profile。profile 填写 provider 支持的确切 model ID；strong / balanced / economy 是策略标签，不是跨 provider 通用模型别名。

**重要：** 当前 CLI 启用的是 workspace → discovery → AST → entity graph → 可选 semantic evidence → preflight approval → assessment → assessment approval → plan → plan approval。拓扑、业务规则抽取、baseline 执行、delta catalog、transform/reimagine 执行、security hardening、controlled execution 和独立 verification 已定义 Skill / task 合约，但在 runner 与安全控制实现前保持 disabled，不可当作已执行功能。

## Verification

~~~bash
npm run verify
~~~

运行 build、typecheck 和 tests。测试覆盖 AST 解析、分片稳定性/缓存命中/单片重算、跨片 import 合并、sub-agent 隔离调用、模型路由、JSONL 日志脱敏、working-folder schema、任务依赖与审批门禁。

详细设计见 [docs/modernization-workflow.md](docs/modernization-workflow.md) 和 [docs/semantic-evidence-and-outcomes.md](docs/semantic-evidence-and-outcomes.md)。
