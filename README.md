# legacy-to-new

面向遗留系统现代化的证据优先工具。先用确定性扫描建立源码证据，再由模型辅助评估和制定计划；所有关键决策都保留人工审批。

## 快速开始

环境要求：Node.js 26 或更高版本、npm。

```bash
npm ci
cp .env.example .env
npm run dev -- shard /path/to/repository
```

**先记住这一条命令即可。** 它会自动创建工作区，完成文件清点、分片 AST 分析、EntityGraph、统一 CodeEvidenceGraph 和有界语义候选队列构建；不需要再执行 init、discover 或手动设置分片参数。Graphify-style 图方法由项目内部实现，不安装或调用 Graphify。

在 WorkBuddy 宿主会话内运行 `assess` / `plan` 时，会自动使用宿主注入的本地模型代理（默认 `tencent` 提供方与 `hy4flash` 模型），无需额外配置；在外部终端运行则需要本机 CodeBuddy/WorkBuddy CLI 已登录。

模型档位路由：`agent-routing.json` 将角色映射到 `strong` / `balanced` / `economy` 档位，可用 `profiles.<档位>.model` 或环境变量 `<PROVIDER>_MODEL_<PROFILE>`（如 `TENCENT_MODEL_STRONG`）配置不同模型；`--model` 会强制覆盖所有角色，日志中的 `modelSource` 标明实际来源（`profile` / `env` / `forced` / `default`）。审批时可附加 `--actor` 与 `--comment` 记录审阅人。

结果保存在目标仓库的 `.legacy-modernization/` 目录中。该目录已加入 Git 忽略规则。

## 后续流程

1. 填写 `.legacy-modernization/INTENT.md` 和 `PREFLIGHT.md`。
2. 执行 `npm run dev -- approve preflight /path/to/repository`。
3. 执行 `npm run dev -- business /path/to/repository`，先按 AST 函数/过程和文件级残余上下文增量提取 Business Function，再合并生成五项 AS-IS 业务 artifacts；函数级明细与缓存索引另存为 `BUSINESS_FUNCTIONS.json`，Advisor 审查摘要为 `BUSINESS_FUNCTIONS_REVIEW.md`。
4. 检查 RISK_REGISTER.json、UNCERTAINTY_REGISTER.json 和 Advisor 多视角审查。先对每项 critical/high 风险执行 decision risk <ID> accepted|mitigating|resolved <仓库路径> --actor <审阅人> --comment <理由>；风险登记变化后运行 review advisor business <仓库路径> 刷新独立审查，再按报告执行 approve advisor business（若需要）和 approve business。
5. 执行 `npm run dev -- approve business /path/to/repository`，然后执行 `npm run dev -- assess /path/to/repository`。评估会调用架构、安全和 Critical Reviewer 三个独立角色的 Advisor 请求；是否使用不同模型由 Advisor 服务端 profile 配置决定。
6. 检查 `advisor-reviews/assessment.json`；若报告要求人工处置，先执行 `approve advisor assessment <仓库路径> --actor <审阅人> --comment <处置理由>`，再执行 `approve assessment`。
7. 执行 `npm run dev -- plan /path/to/repository`，审阅迁移计划。
8. 检查 `advisor-reviews/plan.json`，必要时执行 `approve advisor plan <仓库路径> --actor <审阅人> --comment <处置理由>`，再执行 `approve plan`。

已有 v2 工作区必须先执行 `npm run dev -- migrate /path/to/repository`。迁移会使旧评估、计划和下游审批失效，之后重新生成并审批业务 artifacts。

如需补充 SQL、COBOL、JCL、编译器 / LSP 或 OpenTelemetry 证据，可在扫描后执行：

```bash
npm run dev -- semantic /path/to/repository
```

语义分析是可选步骤。外部证据必须先按文档整理为规范 JSON；工具不会自动启动编译器、LSP 或采集运行轨迹。

COBOL / Copybook 已接入项目自有 Tree-sitter WASM 语法（语法源码为 TypeScript，构建时临时生成 CLI 所需入口）；`dev`、`build`、`test` 和 `start` 会自动生成并验证 WASM，无需手工安装全局 Tree-sitter CLI。JCL、BMS、CSD、DDL、DCL、PSB、DBD、汇编和调度器仍通过语义证据层分析，不会被误报为已完成 AST 解析。`shard` 会在 `shards/portfolio.json` 中记录未解析源码；静态候选不得当作编译器或运行时证据。

## 命令

| 命令 | 用途 |
|---|---|
| `npm run dev -- shard <仓库>` | 默认入口：清点、分片、AST 和依赖图 |
| `npm run dev -- graph neighbors|impact <仓库> <节点 ID>` | 查询统一证据图的有界邻居或影响范围 |
| `npm run dev -- coverage <仓库> [--files]` | 查看同一份 inventory / AST / CodeEvidenceGraph semantic coverage ledger；`--files` 展开逐文件状态 |
| `npm run dev -- graph path <仓库> <起点 ID> <终点 ID>` | 查询有界最短证据路径，并返回搜索预算 / 截断状态 |
| `npm run dev -- semantic <仓库>` | 构建可选语义证据图，并合并统一证据图 |
| `npm run dev -- cpp-semantic <仓库> <翻译单元.cpp...>` | 使用 compile_commands.json 执行 Clang C++ 语义解析 |
| `npm run dev -- business <仓库>` | 运行遗留风险审计、Business Function 增量提取与合并，生成五项 AS-IS 业务 artifacts、函数级索引及风险登记 |
| `npm run dev -- baseline import|compare <仓库> phase-a|phase-b <run.json>` | 导入版本固定的脱敏行为记录并比较新旧结果 |
| `npm run dev -- approve <阶段> <仓库>` | 记录人工审批：preflight / business / assessment / plan |
| `npm run dev -- migrate <仓库>` | 显式升级已有工作区到当前工作流版本 |
| `npm run dev -- assess <仓库>` | 生成现代化评估 |
| `npm run dev -- plan <仓库>` | 生成迁移计划 |
| `npm run dev -- status <仓库>` | 查看阶段状态 |
| `npm run dev -- review advisor <阶段> <仓库>` | 对当前 business / assessment / plan artifacts 重新运行多视角审查 |\n| `npm run dev -- review advisor transform <仓库> <任务 ID>` | 校验原输入快照后独立重跑转换审查 |
| `npm run dev -- approve advisor business|assessment|plan <仓库>` | 对阶段 Advisor findings / 不可用结果作人工处置 |
| `npm run dev -- approve advisor transform <仓库> <任务 ID>` | 对指定转换任务的 Advisor findings 作人工处置 |
| `npm run dev -- decision risk|uncertainty <ID> <状态> <仓库>` | 更新单条风险 / 不确定性登记 |\n| `npm run dev -- decision risk-batch|uncertainty-batch <状态> <仓库> --risk-ids|--uncertainty-ids <IDs>` | 批量处置指定记录，并逐项写入决策历史 |

常用开发脚本包括 `dev`、`build`、`test`、`verify`、`start`，以及固定分析夹具评估 `evaluate:analysis`。命令行参数直接传给统一 CLI，不再为每个子命令单独设置 npm 脚本。

## Repository Census、SCIP 与 Clang 证据

`shard` 会为每个清点文件记录 `fileRole`：`source`、`test`、`fixture`、`generated`、`configuration`、`resource`、`legacy-artifact` 或 `unknown`。测试源码默认保留；Fixture 和生成代码只生成可审阅的排除建议，不会自动跳过；Copybook、JCL、BMS、CICS / IMS 控制文件和数据定义被保留为遗留资产。角色计数、样例及建议写入 `coverage-ledger.json`。

对支持 SCIP 的语言，可将官方 SCIP CLI 导出 JSON 放入 `.legacy-modernization/semantic-evidence/scip.json`：

```bash
REPOSITORY=/path/to/repository
mkdir -p "$REPOSITORY/.legacy-modernization/semantic-evidence"
GIT_REVISION="$(git -C "$REPOSITORY" rev-parse HEAD)"
scip print --json "$REPOSITORY/index.scip" | GIT_REVISION="$GIT_REVISION" node --input-type=module -e 'let input = ""; for await (const chunk of process.stdin) input += chunk; const index = JSON.parse(input); index.revision = process.env.GIT_REVISION; process.stdout.write(JSON.stringify(index) + String.fromCharCode(10));' > "$REPOSITORY/.legacy-modernization/semantic-evidence/scip.json"
npm run dev -- semantic "$REPOSITORY"
```

适配器只读取 JSON 导出，不读取原始 Protobuf `.scip`；仅在仓库内存在唯一目标定义时生成 compiler 关系，未覆盖、外部符号和歧义目标保留为 unresolved。只有 SCIP revision 与当前 Git HEAD 可验证一致时，覆盖文件才取得调用 / 符号引用关系的 authority，并抑制同文件较弱的语法 / 模式猜测；revision 不一致时拒绝导入索引关系，revision 缺失或仓库 revision 不可用时只作附加证据、不取得 authority。

C++ 项目可先运行 `npm run dev -- cpp-semantic <仓库路径> <翻译单元.cpp...>`，再运行 `semantic`。Clang AST 报告中的继承和成员声明会作为 compiler 证据写入 CodeEvidenceGraph 的 `semantic` 区域；对可绑定到 virtual 方法声明的调用点，工具会按当前报告中的类层次输出可能的 override 候选集合，使用 medium confidence，并在多候选时保留歧义。这仍不证明运行时对象类型、实际派发目标或跨翻译单元完整调用图。

运行固定夹具的关系 precision / recall / F1、耗时和 RSS 评估：

```bash
npm run evaluate:analysis
```

该评估仅用于小型固定夹具回归，不代表大型仓库容量、真实多语言编译器准确率或模型成本节省。

## 多语言与转换

项目采用语言无关的 Modernization Core，通过 Language Adapter 和 Platform Adapter 分别扩展源码语言及运行平台。COBOL 是首个源语言，后续可接入 Legacy C++、Java 等。Contract 统一使用 Zod，Agent 评估与迁移计划以结构化 JSON 输出并经过运行时校验。

当前提供受限的 COBOL 平面 01 级数据记录到 Java 17+ record 试点：先完成计划审批，再运行 `npm run dev -- transform cobol-java <仓库路径> <相对源码路径>`。生成物位于 `.legacy-modernization/output/java/`；它不修改原源码，不代表业务过程翻译或行为等价已经完成。支持范围和限制见 `docs/architecture-and-transformation.md`。

## 设计边界

- 扫描、AST 和图构建在调用模型前完成；扫描期间不执行目标仓库脚本、安装钩子、构建或测试。
- 所有覆盖缺口、忽略目录、超大文件和符号链接都会进入清点结果；截断结果不能宣称完整。
- 源码、预检、评估和计划发生变化时，下游审批必须重新完成。
- 调用关系必须区分 resolved、inferred、ambiguous 与 unresolved；同文件唯一匹配和跨文件名称匹配不会被混成同一种可信度。编译器 / LSP / 运行时证据仍需独立接入；静态模式与 COBOL/JCL 结果都是待核验线索。
- 受控修改源仓库、构建、安装、测试和部署仍处于禁用状态；COBOL→Java 试点只生成隔离工作区中的数据记录模型，计划批准不等于执行授权。

## 统一代码证据图与 Economy 预分析

`shard` 会先生成内部 EntityGraph，再生成持久化 CodeEvidenceGraph；`semantic` 将编译器、LSP、OpenTelemetry 和跨仓库证据合并进同一份 CodeEvidenceGraph 的 `semantic` 区域，不单独持久化 SemanticGraph。统一图支持节点/路径索引、受限邻居和最短路径查询。语法调用点会尝试做保守绑定：同文件、词法作用域唯一目标可以标记为 resolved；相对路径 JavaScript / TypeScript ES Module 支持 named/default/namespace import、别名、re-export 链和公开导出可见性；模块绑定由语言适配器规范化为统一的 import/export contract；通用 EntityGraph 根据导出策略、声明查找权限、命名空间限定路径和再导出边绑定调用。Python 适配器支持静态 `__all__`、模块级 star-import 再导出、包相对导入、`import package.submodule`、`import package.submodule as alias`、`from package import submodule` 与 `from . import submodule` 的仓库子模块候选。动态 `__all__`、namespace package、`sys.path` 和已安装第三方包仍不解析；JS/TS bare package、tsconfig path mapping、CommonJS require、条件导出和运行时 import() 也未支持。C/C++ 双引号 include 会按包含文件目录查找；扫描器识别 `.c/.cc/.cpp/.cxx/.C`、`.h/.hh/.hpp/.hxx/.H`、`.ipp/.tpp/.inl` 和 `.cppm/.ixx`。系统头文件、宏、跨函数指针别名和虚派发仍需要编译器或更强证据；当前对文件内唯一函数指针赋值和常见回调注册只生成带置信度的静态候选。COBOL `CALL identifier` 也会尝试绑定调用点之前同文件唯一的 `MOVE` 字面量赋值；多个候选、未声明字段或未知数据来源继续 unresolved。semantic builder 产生的关系在并入 CodeEvidenceGraph 时统一保留 resolver ID、版本、策略、resolution、confidence 和原始来源 record ID；运行时 observed 只用于 OpenTelemetry 轨迹，静态关系不能升级成运行时事实。详见 [语义证据契约](docs/semantic-evidence-and-outcomes.md)。

每次 `shard` 都会生成 `coverage-ledger.json`，记录文件 inventory、AST 每文件状态、统一图关系解析状态、排除/截断原因及当前语义缺口；`semantic` 执行后会在同一账本上追加 CodeEvidenceGraph `semantic` 区域的覆盖信息。可通过 `npm run dev -- coverage <仓库>` 查看摘要，追加 `--files` 可查看逐文件状态。静态分析会把 unresolved、ambiguous、inferred 和语法调用点整理成有界 evidence packets。只有 `.legacy-modernization/agent-routing.json` 或相应 `<PROVIDER>_MODEL_ECONOMY` 明确配置低成本模型后，Business 阶段才会调用 Economy 预分析；未配置时不会自动调用主模型。模型结果只能作为待复核候选，不能自动确认业务事实。详见 [ADR-0018](docs/adr/0018-deterministic-code-evidence-graph-and-economy-preanalysis.md)、[ADR-0020](docs/adr/0020-single-persisted-code-evidence-graph.md) 和 [静态分析 Action List](docs/static-analysis-graph-action-list.md)。

## 验证

```bash
npm run verify
```

执行 TypeScript 构建和全部自动化测试。CI 使用 Node.js 26。

## 架构决策与审查

关键约束和取舍记录在 [架构决策记录](docs/adr/README.md)。维护流程见 [现代化工作流](docs/modernization-workflow.md)，大仓库策略见 [大仓库操作手册](docs/large-codebase-playbook.md)。当前组件关系与命令执行时序见 [当前架构图](docs/architecture/legacy-to-new-current-architecture.md) 和 [关键时序图](docs/architecture/legacy-to-new-sequence-diagrams.md)；几十万至百万行项目的适配性、Sub-agent 与 Advisor 瓶颈见 [大型遗留系统适配性审查](docs/large-codebase-readiness-review.md)。


## C++ 转换

可在审批迁移计划后，将单个受限 C++ class / struct 数据声明转换为 Java 或 Python：

~~~bash
npm run dev -- transform cpp <仓库路径> <相对源码路径> --target java
npm run dev -- transform cpp <仓库路径> <相对源码路径> --target python
~~~

默认目标和 Java 包名、Python 模块名及项目自定义类型映射可配置在 .legacy-modernization/transformation.json。支持范围与限制见 [多语言现代化与代码转换架构](docs/architecture-and-transformation.md)。

## 遗留系统风险审计

`business` 会在模型进行业务反向工程之前执行静态遗留风险审计，生成 `LEGACY_HAZARDS.json` 和 `LEGACY_HAZARDS.md`，并把候选项纳入风险 / 不确定性登记。当前检查覆盖宏条件分支、部分未引用 C/C++ 内部函数、文档失效链接和符号引用、TODO/FIXME、重复源码、语义图高连接度节点、共享数据表和静态分析覆盖缺口。

这些都是审核候选，不是自动删除建议。宏分支必须结合实际编译配置判断；函数指针、反射、插件注册、外部调度器和跨仓库依赖可能使“没有静态调用点”的代码仍然有效。注释/文档的自然语言语义一致性也不能靠正则证明。详见 [遗留系统风险清单](docs/legacy-system-hazards.md) 和 [ADR-0014](docs/adr/0014-legacy-hazard-archaeology.md)。

## 业务逻辑规格

项目内嵌了独立的增强 Markdown 业务逻辑解析器和 Zod IR（`src/business-logic/`），用于把 COBOL、C++ 等源码反向工程的业务语义保存为可审查、可追踪的 `BUSINESS_LOGIC.md`。它区分 Claim、Evidence 和人工 Review；LLM 输出不能自行标记为 confirmed，代码生成前必须通过结构门禁。实现仅使用项目现有的 Zod，不依赖 `common-agent-lib` 或 `@saga/markdown-business-logic`。详见 [业务逻辑规格设计](docs/business-logic-specification.md)。可执行行为基线导入和哈希差异比较见 [行为基线与差异测试](docs/behavior-baseline-and-differential-testing.md)；该功能不代替项目级旧/新系统执行适配器。

业务反向工程对 1:1 保真翻新、业务重写和混合现代化一律强制。CLI 的 `business` 命令会先运行遗留风险审计，生成 `LEGACY_HAZARDS.json` / `LEGACY_HAZARDS.md`，再生成并校验五项业务 artifacts；审批绑定相关报告和风险登记的 SHA-256。`approve business` 会绑定 manifest 与五项文件的 SHA-256；`assess`、`plan` 和 `transform` 均要求当前业务产物审批有效。长期运行且业务专家不可获得的系统，以当前稳定生产行为作为默认保真基线；默认先完成 Phase A 应用翻新并稳定运行，再单独规划 Phase B re-platform。详见 [ADR-0010](docs/adr/0010-mandatory-business-reverse-engineering.md)、[ADR-0011](docs/adr/0011-renovate-before-replatform.md)。


C++ 工程如有 compile_commands.json，可先运行 npm run dev -- cpp-semantic <仓库> <翻译单元.cpp...> 生成 Clang 语义证据。transform cpp 会在发现根目录编译数据库时自动执行 Clang 检查；无数据库时只运行受限 Tree-sitter 试点，不具备编译器级语义证明。


## 并发、长任务与独立审查

同一工作区的 CLI 写操作通过本机文件系统 run lock 串行化，避免多个进程同时覆盖扫描、语义图、业务 artifacts 或转换结果。任务状态使用带 revision 的 `workspace-state.json` 原子快照，并通过 PID/host/token lease 与 heartbeat 表示长阶段所有权。评估和计划内部仍会按 `maxParallelAgents` 并行运行隔离专家；多个 CLI 不应同时修改同一工作区。此锁只适用于单机本地文件系统，不是分布式锁。

business、assessment、plan、transform 会尝试通过 `@saga/advisor-service` 执行多视角独立审查。Transform 的报告与人工处置分别按转换任务 ID 保存在 `advisor-reviews/transform/<任务 ID>/` 中，重新审查会使该任务旧的人工处置失效。配置 `ADVISOR_SERVICE_URL`、`ADVISOR_SERVICE_TOKEN`、`ADVISOR_WORKER_MODEL` 和 `ADVISOR_REVIEW_MODE=auto|required|off`。默认 auto：三个角色 profile 以独立请求并行审查，长输入按每批最多 50,000 字符、单项最多 18,000 字符分批；默认每个 profile 最多 300 批，超限会记录覆盖缺口并要求人工处置。可通过 `ADVISOR_WORKER_MODEL_DOMAIN`、`ADVISOR_WORKER_MODEL_ARCHITECT`、`ADVISOR_WORKER_MODEL_SECURITY`、`ADVISOR_WORKER_MODEL_CRITICAL_REVIEWER`、`ADVISOR_WORKER_MODEL_ENGINEERING` 分别覆盖各 profile 的请求模型，未设置时回退到 `ADVISOR_WORKER_MODEL`。审查记录同时保存请求模型和服务端实际返回模型；若服务未返回模型 ID，不会把请求值冒充实际执行值。Advisor 对 429/部分 5xx 和瞬时网络故障执行有限重试。若服务未配置、审查不可用、存在 critical/high findings、结论不是 accept、存在未决问题、置信度不足或上下文未完整覆盖，必须通过 `approve advisor` 记录人工处置，然后才能执行对应的业务 / 评估 / 计划审批。Advisor 不能替代人工批准或行为等价测试。

风险和不确定性状态通过 `decision risk|uncertainty` 更新，每次决策追加到 history。当前 CLI actor 是自报值，不是经过身份认证的企业身份。


## 大仓库分析加固

容量基准命令：

```bash
npm run benchmark:large-repo -- --loc=100000
npm run benchmark:large-repo -- --loc=500000
npm run benchmark:large-repo -- --loc=1000000
```

该基准测量合成 TypeScript 仓库的 scanner / AST / shard / EntityGraph 和缓存性能，不代表真实主机语义或模型端到端成本。GitHub Actions → Large Repository Capacity Benchmark 还提供 100k / 500k / 1M LOC 手动运行并归档报告。详见 [大型遗留系统操作手册](docs/large-codebase-playbook.md)。

- [大仓库加固记录](docs/large-codebase-hardening.md)
- [ADR-0016：大仓库有界规划和审查批次](docs/adr/0016-large-codebase-bounded-planning-and-review.md)

## 测试

- `npm test`：默认快速回归，测试数量以当前分支执行结果为准。
- `npm run test:extended`：扩展回归，低频边界组合与更细粒度的 parser/provider/transformer 用例。
- `npm run test:all` / `npm run verify:all`：运行默认与扩展回归；GitHub Actions → Extended Regression Tests 可手动触发。普通 CI 在构建与快速回归后还会执行 `node dist/cli.js --help`，验证发布入口可以启动。

测试分层和删除的慢测试记录见 [测试策略](docs/testing-strategy.md)。


## SmartFunc：Prompt + Context → 结构化结果

SmartFunc 是一次性的结构化函数调用，不创建独立 Agent 工作流，也不配置第二套模型。它直接复用当前项目的 `AppConfig`、`createAgentProvider()` 和 Zod 结构化输出校验。

```ts
import { z } from "zod";
import { createSmartFunc, loadConfig } from "./src/index.js";

const extract = createSmartFunc(loadConfig());

const result = await extract({
  prompt: "从材料中识别关键业务规则和未确认事项。",
  context: [
    { type: "text", name: "补充说明", text: "只分析当前行为，不推测新需求。" },
    { type: "file", path: "docs/business-notes.md" },
    { type: "image", path: "screenshots/current-screen.png" },
  ],
  schema: z.object({
    rules: z.array(z.object({
      name: z.string(),
      description: z.string(),
      evidence: z.array(z.string()),
    })),
    unknowns: z.array(z.string()),
  }),
  name: "business-rule-extraction",
});

console.log(result.rules);
```

也可以直接调用 `smartFunc({ prompt, context, schema })`，它会在调用时读取当前 `loadConfig()`。已有流程若已经加载了配置，建议使用 `createSmartFunc(appConfig)`。如果当前任务经过 `createAgentResolver()` 选出了 profile，则将该任务的 `AgentSelection` 传给 `createSmartFunc(selection)`，即可复用该任务实际使用的 Provider、Model 和 Timeout，而不是重新回到全局默认路由。

Provider、模型和超时完全沿用项目配置：`AI_PROVIDER`、`AI_MODEL`、`COPILOT_MODEL`、`TENCENT_MODEL`、`AI_TIMEOUT_MS`。SmartFunc 不接受 provider/model 覆盖参数，也没有 `SMART_FUNC_PROVIDER` 等独立环境变量，不会因为图片输入而切换 Provider。

上下文支持字符串、内存文本、仓库相对路径的 UTF-8 文件，以及 PNG/JPEG/WebP/GIF 图片。文件路径以 `cwd` 为安全根目录（默认当前工作目录），拒绝路径穿越和符号链接；文本文件单个最多 512 KiB，文本总量最多 1,000,000 字符，单次最多 4 张图片且每张最多 8 MiB。截图可通过 `{ type: "image", data, mimeType }` 直接传入内存数据。

图片由当前 Provider 负责传递：Copilot 使用 SDK blob 附件；CodeBuddy 仅在有图片时临时开放 `ViewImage`，且权限回调只放行当前请求临时目录中的精确图片路径；WorkBuddy 本地代理则使用 OpenAI 兼容的 image URL 数据块。其他工具、MCP、Skill 和宿主设置仍保持关闭。模型本身需要具备视觉能力，才可以理解图片。

SmartFunc 返回通过 Zod 校验的对象，而不是 JSON 文本。模型输出不合法时，沿用现有结构化输出的一次修复和瞬时错误有限重试逻辑。
