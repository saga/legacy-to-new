# Bank of Z 局部实验问题报告

- 日期：2026-12-22
- 工具：`/Users/saga/code-repos/legacy-to-new`（v0.3.1，Node 26.15.1）
- 目标：`/Users/saga/code-repos/Bank-of-Z`，固定提交 `d61b8b9954413cf313bb565aee8c63848496c4e9`
- 实验副本：`/Users/saga/code-repos/legacy-to-new/.tmp/bank-of-z-e2e-pilot`（原始仓库未修改）
- 范围：UPDACC 局部切片 14 个文件（工具清点 12 个：1 COBOL、8 Copybook、2 JSON、1 YAML；2 个 `.dai` 被排除）
- 模型：WorkBuddy 宿主本地模型代理 `tencent/hy4flash`（`modelSource=forced`）
- 流程结果：`shard → business → assess → plan → transform cobol-java` 端到端跑通，但需绕过 `npm run dev`，并在每个阶段人工 override Advisor、处置 1 项 high 风险、重跑 1 次 Advisor 与业务审批
- 耗时：business 141.5s；assess 231.3s；plan 176.9s；transform <1s（12 文件切片，合计约 9 分钟）

## 问题清单

### 1. 高：`npm run dev` 在本机 WorkBuddy 环境直接失败，README 唯一入口不可用

- 复现：`npm run dev -- status <pilot>`（任何子命令同样失败）
- 实际输出：
  - `npm error [safe-delete] broker denied delete: path=/Users/saga/.npm/_npx/99a6ab696aef46ae/concurrency.lock`
  - `Tree-sitter 命令执行失败：generate`
- 根因：`src/parsers/cobol/prepare.ts:74-75` 在每次 CLI 启动时无条件执行 `npx --yes --package=tree-sitter-cli@0.27.3 tree-sitter generate` 与 `test`，即使 `tree-sitter-cobol.wasm` / `tree-sitter-cpp.wasm` 已存在且无需重建；在 WorkBuddy 沙箱下 npx 清理自身缓存锁被 safe-delete 拦截，导致所有 `npm run dev` / `npm run build` / `npm test` 失败。
- 绕过：直接执行 `node --env-file-if-exists=.env --import tsx src/cli.ts ...` 或 `node dist/cli.js ...` 可正常工作。
- 影响：用户按 README“先记住这一条命令”操作会在第一步失败；所谓“无需手工安装 Tree-sitter CLI”仍依赖每次运行 npx/网络。
- 证据：`bank-of-z-e2e-evidence-03-approve-preflight.log`（`npm run dev` 失败）；其余成功日志均使用直接 node 调用。

### 2. 高：plan 阶段把 sourceExcerpts 计数硬编码为 0，向最终计划注入虚假证据冲突

- 代码：`src/modernization/service.ts:1007-1008` 调用 `coverageFacts(snapshot, ast, entities, 0)` 与 `suppliedArtifacts(..., 0)`；assess 阶段传的是真实 `contextFiles.length`（8）。
- 产物：`MODERNIZATION_BRIEF.md:41,261,269` 声称“权威证据 suppliedArtifacts 与 coverage 标记 `sourceExcerpts supplied=false、selectedFiles=0`”，并把 `ASSESSMENT.md` 中正确的 `selectedFiles=8 / omittedSourceExcerptFiles=4` 判为“冲突”。
- 影响：计划模型基于错误权威值生成风险与假设；跨阶段证据自相矛盾；plan 阶段专家/综合看不到实际摘录计数。
- 证据：实验副本 `.legacy-modernization/MODERNIZATION_BRIEF.md`；`BUSINESS_ARTIFACTS.json:32-33` 记录 `sourceExcerptFiles=8, omittedSourceExcerptFiles=4`。

### 3. 高：转换门禁不检查计划中工作包的 blocked 状态与范围绑定

- 产物：`MODERNIZATION_BRIEF.md:145-148` 明确将 M1（受限 Java 17+ 数据记录试点）标为 `blocked`，原因包括字段表示、请求/响应角色、SORTCODE、日期格式和运行时基线未闭环。
- 实际：`approve plan` 后执行 `transform cobol-java <pilot> src/api/.../UPDACC_request_0.cpy` 直接成功写盘并完成任务，无任何阻断或提示。
- 代码：`runTransform`（`src/cli.ts:975-985`）只校验 `MODERNIZATION_BRIEF.md` 的 SHA-256 审批、业务审批与 business/assessment/plan 的 Advisor 处置，不读取计划内容、不校验工作包状态、不校验转换源文件是否属于计划批准范围。
- 另外：`ASSESSMENT.md:394` 自己写明“在冲突、未知和运行时证据闭环前，不生成迁移计划”，`approve assessment` 仍直接通过并进入 plan。
- 影响：一次计划审批变成对 blocked 工作包及仓库内任意 `.cbl/.cpy` 的通用执行授权。

### 4. 高：transform 的 Advisor 处置未强制，且多任务共享同一个报告文件

- 实际：Advisor 服务未配置（`status=unavailable, decisionRequired=true`）时，transform 仍立即写入 `output/java/.../Updaccz.java`，任务状态置 `partial` 且全部 check 为 done；控制台只打印“需要执行 approve advisor transform”，但后续没有任何命令要求该处置（`assertAdvisorReviewDisposition` 从未以 `transform` 调用）。
- 共享文件：`src/cli.ts:1150` 固定写入 `.legacy-modernization/advisor-reviews/transform.json`。第二次转换（response copybook）覆盖第一次的报告；执行 `review advisor transform <taskId>` 又覆盖第二次的报告。`approve advisor transform` 只记录 stage 级处置，不绑定 taskId。
- 证据：`bank-of-z-e2e-evidence-20-transform-request.log`、`21-transform-response.log`、`23-approve-advisor-transform.log`、`24-review-advisor-transform.log`；`workspace-state.json` 两个 `transform-cobol-java-*` 任务均 `partial`。

### 5. 高：业务反向工程出现可验证事实错误，且无确定性校验，错误贯穿 assess/plan

- 事实：`UPDACC.cbl:378-386` 定义了 `GET-ME-OUT-OF-HERE SECTION`（`GMOOH010`，`EXEC CICS RETURN`）；`BUSINESS_FUNCTIONS.json` 中单元 `BF-f271bece05319862c4` 覆盖 382-386 行并摘要为“只包含 EXEC CICS RETURN”。
- 错误：`BUSINESS_GAPS.md:18` 写“GET-ME-OUT-OF-HERE 未提供实现……证据包未给出该例程体”；`BUSINESS_CONTEXT.md:22`、`ASSESSMENT.md:203-208,356`、`MODERNIZATION_BRIEF.md:40,63,179,238,252` 全部沿用并升级为 high/阻断级风险。
- 根因：AST 只抽取段落标签（`GMOOH010` 等）为 function，不抽取 SECTION 名（`GET-ME-OUT-OF-HERE`），导致模型无法把 `PERFORM GET-ME-OUT-OF-HERE` 与 `GMOOH010` 单元关联；业务产物生成后没有对“未提供实现”类断言做源码/AST 交叉校验。
- 影响：AS-IS 业务基线、评估和迁移计划都包含可被源码直接推翻的结论。

### 6. 中：`sourceRevision` 混入 Markdown 反引号

- 原因：`PREFLIGHT.md` 填写为 ``- **固定源码版本（commit / tag）：** `d61b...` ``；`parseSourceRevision`（`business-reverse-engineering.ts:121-127`）与 `legacy-hazards.ts:52-57` 只去 `*` 不去反引号。
- 产物：`LEGACY_HAZARDS.json`、`BUSINESS_ARTIFACTS.json`、`BUSINESS_FUNCTIONS.json`、`BUSINESS_TRACEABILITY.json`、`RISK_REGISTER.json`、`UNCERTAINTY_REGISTER.json`、`PRESERVATION_EXCEPTIONS.json`、`BUSINESS_LOGIC.md` 均记录为 `` `d61b8b9954413cf313bb565aee8c63848496c4e9` ``。
- 影响：版本字段不再是纯 commit hash，与 git/行为基线/外部审计比对会失配；两处重复解析函数存在同样缺陷。

### 7. 中：12 文件小切片也被强制判为 coverage partial，触发多余门禁

- 原因：`DISCOVERY_CONTEXT_LIMITS.filesPerModule = 4`，模块键取路径前两段（`src/api`、`src/base`）。本切片 `src/api` 7 个文件、`src/base` 5 个文件，只选 8 个摘录、4 个被省略。
- 结果：`BUSINESS_ARTIFACTS.json` coverage 为 `partial`（`sourceExcerptFiles=8, omittedSourceExcerptFiles=4`），生成 high 风险 `analysis-coverage`（`risk-af5c2cb8762d1f7452e9`）；必须 `decision risk` → `review advisor business` → `approve advisor business` → `approve business` 才能继续，评估也被强制 `preliminary`。
- 影响：小切片/小仓库无法达到 complete，审批流程空转；模块分组粒度过粗。

### 8. 中：COBOL→Java 试点在 Bank of Z 上只命中生成的请求/响应 copybook，且二者冲突

- 9 个可清点源码仅 2 个可转换：
  - `UPDACC_request_0.cpy`、`UPDACC_response_0.cpy` 均生成 `output/java/src/main/java/Updaccz.java`，内容与 SHA-256 完全相同（`be84ba6c05a0...`）。
  - `UPDACC.cbl` 被拒：`记录包含 COPY 语句；当前试点不会展开 Copybook`。
  - `ACCOUNT.cpy`、`UPDACC.cpy`、`COMMAREA.cpy`、`ABNDINFO.cpy`、`ACCDB2.cpy`、`SORTCODE.cpy` 均被拒：`未找到 01 级记录；当前试点只转换单个 01 级数据记录`。
- 实际执行两次 CLI 转换（request 与 response）均成功，产生两个 task 指向同一个输出文件；本次内容相同未报错，若内容分化第二次会报“已有不同内容，拒绝覆盖”，且请求/响应角色信息丢失。
- 命名：`UPDACCZ` → `Updaccz`，缩写大写丢失；日期/金额字段仅映射为 `long`/`BigDecimal`，无 scale/precision 与布局等价保证（文档已声明限制）。
- 报错文案：对 copybook 片段统一报“未找到 01 级记录”，未指出“非独立记录/缺少 01 级或含嵌套/REDEFINES”。
- 证据：`bank-of-z-e2e-evidence-17-transform-probe.log`、`20-transform-request.log`、`21-transform-response.log`、`22-transform-account.log`。

### 9. 中：z/OS Connect 入口未进入静态关系图，真实入口被列为无引用候选

- `zosAsset.yaml` 声明 `program: UPDACC`、`transid: OMEN`、`connectionRef: bankzCicsConnection`，但 `LEGACY_HAZARDS.md` 仍把 `UPDACC.cbl`、`COMMAREA.cpy`、`UPDACC_request_0.cpy`、`UPDACC_response_0.cpy` 列为 `unreferenced-module-candidate`（4 条）；`inventory.entryPoints` 为空。
- 影响：产生 4 条低价值候选，且静态入口识别未利用 z/OS Asset 配置；依赖关系图的下游判断可能把真实入口当作孤立模块。

### 10. 中/低：失败转换任务残留 pending 状态；`status` 不显示 partial

- 对 `ACCOUNT.cpy` 执行 transform 失败后，`workspace-state.json` 留下 `transform-cobol-java-520aee394a` 任务，`status: "pending"`，note 为“代码生成…失败；请检查工作区并重新执行”，所有 check 为 pending；无法与从未执行区分。
- `src/cli.ts:1209` 的 `printStatus` 只渲染 `done/in_progress/blocked`，其余（包括已完成但 `partial` 的转换任务）一律显示 `[ ]`，与 pending 相同，易误判。
- 证据：`bank-of-z-e2e-evidence-22-transform-account.log`、实验副本 `workspace-state.json`、`status` 输出。

### 11. 低：业务 Claim 状态枚举与项目约定不一致

- `BUSINESS_LOGIC.md` 实际状态分布：`observed` 15、`documented` 4、`conflict` 1（函数级 59 条 Claim 为 observed 49 / documented 10）；没有 `source-derived`、`runtime-observed`、`test-observed`。
- AGENTS.md 要求区分 `runtime-observed`、`source-derived`、`test-observed`、`documented`、`inferred`、`conflict`、`unknown`；当前 DSL 用 `observed` 表示“源码可见”，仅靠 `@note` 解释，容易被审计者误读为运行观察。

### 12. 低：Advisor 不可用时的审批摩擦与流程提示不一致

- 本机未配置 `ADVISOR_SERVICE_URL`，business / assessment / plan / transform 四个阶段均产出 `unavailable`，需逐个 `approve advisor <stage>` 人工处置；处置 high 风险后还必须 `review advisor business` 重审、再 `approve advisor business`、再 `approve business`。
- `approve advisor transform` 实际不影响任何门禁（见问题 4），但 transform 输出仍提示“需要执行”；`approve business` 的证据字符串重复列出两份相同的 artifacts 摘要。
- 规模成本：12 文件切片已耗时约 9 分钟、多次模型调用；Bank of Z 全量 507 个 `src` 文件（11 MB，含 190 YAML、96 Copybook、45 COBOL、17 ASM、3 JCL、36 DAI 等）未做全量运行，按此推算成本与上下文截断风险很高。

## 未覆盖与边界

- 未执行全量 Bank of Z 分析/转换；仅上述 UPDACC 切片。
- 未运行 `semantic` 语义图；`semantic-graph.json` 缺失（评估中已标为 unknown）。
- Advisor 多视角审查未真实执行（服务未配置，全部人工 override）。
- 仅验证了 `UPDACC_request_0.cpy` 与 `UPDACC_response_0.cpy` 的 Java record 生成与 `javac 21` 编译通过；行为等价为 `not-run`。
- 原始 `/Users/saga/code-repos/Bank-of-Z` 未修改；所有工作区与产物位于 `.tmp/bank-of-z-e2e-pilot/.legacy-modernization/`。
- 证据日志：`.tmp/bank-of-z-e2e-evidence/`
