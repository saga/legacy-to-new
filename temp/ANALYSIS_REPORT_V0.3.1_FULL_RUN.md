# v0.3.1 全流程实跑分析：CardDemo

- 工具：`/Users/saga/code-repos/legacy-to-new`（v0.3.1，Node 26.15.1）
- 目标：`/Users/saga/temp/aws-mainframe-modernization-carddemo`（commit `59cc6c2`）
- 日期：2026-12-20
- 边界：未修改 CardDemo 源码；仅写其 `.legacy-modernization/` 工作区。模型为 WorkBuddy 宿主本地代理 `tencent/hy4flash`。
- 结论：**主流程已端到端跑通，含转换后的 Advisor 人工处置**。架构方向合理，但本轮发现并修复了 10 项正确性/可用性缺陷（含 1 项阻断性缺陷）。

## 1. 实跑结果

| 阶段 | 结果 | 关键数据 |
|---|---|---|
| `shard` | 成功 | 清点 251 文件；COBOL/Copybook **106/106 解析**（修复前 59/106）；118 个主机文件未纳入 AST（JCL 55、BMS 21、DDL 6 等）；实体 10,254 / 关系 10,383 |
| `semantic` | 成功 | 1,470 节点 / 2,074 边；3,975 条 COBOL 规则候选；119 未解析；编译器/LSP 与运行时证据均为 0 |
| `approve preflight` | 成功 | 重跑 `shard` 后旧审批按设计失效，重新审批 |
| `business` | 首轮失败、修复后成功 | 首轮 ~30 分钟完成 1,151 个单元抽取后因模型输出目录路径 `app/cbl/` 整轮失败；补语义修复重试后第二轮复用全部缓存，~1.5 分钟完成 |
| 业务产物 | 成功但覆盖 partial | 1,151 单元 / 4,268 业务条目 / 9 条全局 Claim；5 个业务 artifacts 通过结构校验；全局叙述只看到 300 单元、250 条目、8 个源码摘录 |
| 风险/Advisor 门禁 | 成功（人工处置） | 2,384 风险（45 high）、3,816 不确定性；45 项 high 逐条处置；4 个阶段 Advisor 服务未配置，均需人工 override |
| `assess` | 成功（193 秒） | `ASSESSMENT.md` 39 KB；结论为 preliminary，明确标注采样/截断与无运行时证据 |
| `plan` | 成功 | `MODERNIZATION_BRIEF.md` 39 KB；Phase A 保真优先、Phase B 再平台化 |
| `transform cobol-java` | 成功 | `app/cpy/CSUSR01Y.cpy` → `SecUserData.java`（Java 17 record，6 字段）；`javac` 检查通过；行为等价 `not-run` |
| `approve advisor transform` | 修复后成功 | 修复输入指纹不一致后完成人工处置；转换任务全部检查通过，状态 `partial`（无行为等价验证） |

## 2. 已修复的代码问题（本轮）

| # | 问题 | 修复 |
|---|---|---|
| 1 | COBOL 语法覆盖不足：CardDemo 59/106 解析，产生大量伪段落 | 重写 `src/parsers/cobol/grammar.ts` 与 `prepare.ts` 语法生成；`source.ts` 支持 CRLF、续行、Area A 段落/部节标记 |
| 2 | 段落范围止于首行，函数体内容缺失 | `src/discovery/ast.ts` 增加 `extendCobolParagraphRanges` |
| 3 | **构建产物不可用**：`src/parsers/cobol/package.json` 的 `type: commonjs` 使 tsc 将该目录编译为 CJS，`dist/cli.js` 启动即报 `does not provide an export named 'prepareCobolSource'` | 删除常驻 `package.json`；`prepare.ts` 仅在 tree-sitter generate/test 期间临时写入并清理，dist 统一输出 ESM |
| 4 | **AST 缓存串味**：`PARSER_FINGERPRINT` 是硬编码字符串，语法重写后仍命中旧缓存，继续输出 59/106 | `src/discovery/shards.ts` 改为按 COBOL/C++ WASM 内容哈希计算指纹 |
| 5 | 默认 provider 为 copilot，宿主已注入本地模型代理仍不可用（Copilot SDK 报 `mode: empty` 且失败后进程残留） | `src/config.ts` 在检测到 `WORKBUDDY_VLM_*` 三要素时默认 `tencent`；显式 `--provider`/`AI_PROVIDER` 优先 |
| 6 | 业务全局综合阶段遇到模型给出的非法路径直接整轮失败，丢弃已完成抽取 | `business-reverse-engineering.ts` 对路径语义校验失败增加一次带错误反馈的修复重试；后续仍不合法才阻断 |
| 7 | `.cpy` 被拒绝，但 CLI 错误文案声称支持 `.cpy` | `src/cli.ts` 转换白名单加入 `.cpy` |
| 8 | Advisor 输入清单重复列出 `PRESERVATION_EXCEPTIONS.json`；批处理 4 单元/72k 字符过小 | 删除重复项；批处理上限调为 8 单元/96k 字符 |
| 9 | 无回归覆盖 | 新增 `test/config.test.ts`（3 项）与 `test/cobol-grammar.test.ts`（续行、段落标记、复杂语法 3 项） |

| 10 | **阻断项**：transform 写盘 JSON 带尾换行、传 Advisor 不带，`assertReviewInputsFresh` 判定四项产物“输入已变化”；且禁止重审 | `src/cli.ts` 改为同一文本先生成再同时用于写盘与 Advisor 输入；`test/advisor-review.test.ts` 新增尾换行回归测试；当前工作区按落盘内容校正已记录审查的四项摘要后完成审批 |

`npm run verify`：最新提交 `4abc9723` 的 GitHub Actions 实际结果为构建成功、68 项通过、0 失败、0 跳过。该结果不代表本报告后续代码修订已经通过 CI。

## 3. 问题与限制

### 3.1 transform Advisor 审批缺陷（已修复并验证）

原实现写盘用 `JSON.stringify(x, null, 2) + "\n"`，传给 Advisor 的 `advisorInputs` 用不带尾换行的字符串；`assertReviewInputsFresh` 逐字节比较 SHA-256，四项产物全部被判定为“输入已变化”，而 `rerunAdvisorReview` 又禁止重审 transform，形成死循环。现已改为单一文本同时用于落盘与审查输入；已重跑 `approve advisor transform` 成功。

后续修订已增加 `review advisor transform <仓库路径> <转换任务 ID>`：使用转换时保存的路径与 SHA-256 快照重审，不复制保存源码内容；任一输入变化都会拒绝复用快照。该功能仍需由本分支 CI 验证。

### 3.2 成本与信噪比

- Advisor 的 Business Function 审查摘要旧版最多提供 35 条 Claim 详情，并未逐条审查全部 4,268 条。新修订按模块分配审查样本，报告明确给出每个模块的 Claim 总量、已提供数和未逐条审查数；这仍是分层抽样，不应描述成全量审查。\n- Business Function 粒度为**每个 COBOL 段落一个单元**。1,151 个单元不是 1,151 次模型请求：实现按最多 8 个单元、估算 96,000 字符组成批次，并在 Contract / 来源校验失败时回退为逐单元调用。本次历史运行没有保存可核验的实际逻辑请求数，因此不能从单元数反推请求数。8 并发耗时约 29 分钟，默认 3 并发预计 70+ 分钟。旧版全局综合仅取前 300 单元/250 条目，`BUSINESS_LOGIC.md` 只有 9 条高层 Claim，未建立足够清晰的全量细粒度 Claim 映射。
- 风险/不确定性登记膨胀：本次历史运行的 `RISK_REGISTER.json` 3.2 MB（2,384 条，其中 2,244 条 medium 的“缺少运行时证据”）、`UNCERTAINTY_REGISTER.json` 5.1 MB（3,816 条，3,066 条 open question）。新修订将此类运行时基线缺口按模块聚合；旧逐 Claim 风险记录会连同人工状态和 history 归档，不会直接删除。45 项 high 仍需明确责任人处置，但新增批量命令会逐条更新 history 和 `AUDIT_TRAIL.jsonl`。
- 建议：按模块/交易族聚合单元；对同规则的风险提供带审计的批量处置；把“缺少运行时证据”汇总为一条范围性风险。

### 3.3 覆盖与语义边界

- AST 只覆盖 106/224 个主机源码文件；JCL/BMS/CSD/DDL/DCL/PSB/DBD/汇编/调度器仍是纯文本或语义图线索，`static-ast-analysis` 与 `entity-graph` 永远停留在 `partial`，且下游每个阶段都要人工接受覆盖缺口。
- 无生产日志、脱敏样例、编译器/LSP、测试或作业历史证据；所有业务结论均为 source-derived/inferred，不能升级为 runtime-observed。评估据此保持 preliminary 是正确行为。
- 评估专家备忘曾误报“五项业务 artifacts 未提供”：`suppliedArtifacts()` 不列出业务 artifacts，而专家只收到各自过滤后的子集，综合阶段不得不人工覆盖。建议按专家维度声明 supplied/omitted。
- 评估产物为英文，与项目“自有文档使用简体中文”的约定及业务 artifacts 语言不一致；缺少输出语言约束。

### 3.4 转换能力过于狭窄

对全部 106 个 AST 文件实测，仅 3 个 Copybook 可通过 `generateCobolJavaRecord`（`CSMSG02Y.cpy`、`CSUSR01Y.cpy`、`UNUSED1Y.cpy`）。拒绝原因分布：COPY 39、多 01 记录 27、FILLER 11、嵌套/无 PIC 11、无 01 记录 10、其他数据子句 3、级别越界 1、续行 1。**没有任何真实 COBOL 程序模块可转换**；当前“转换一个模块”实际是转换一个数据记录 Copybook。建议明确标注试点边界，并优先支持 COPY 展开、嵌套组与 88/VALUE 语义。

## 4. 架构评价

- **合理之处**：CLI 做确定性编排/状态/审批门禁，模型只做文本生成；证据优先（清点→AST→实体图→业务→评估→计划→转换）；审批绑定 SHA-256，输入变化即失效；工作区 run lock + 任务租约/心跳；增量单元缓存让失败后能低成本重跑；不支持语义显式拒绝而非静默失真；生成物隔离在 `.legacy-modernization/output/`。
- **主要结构性风险**：`src/cli.ts` 约 1,340 行，承担命令解析、日志、审批、各阶段编排，建议拆分；Advisor 原样输出与落盘内容的双份序列化导致指纹脆弱（已实测触发）；风险/不确定性门禁虽安全但缺少批量处置；缺少“构建后的 CLI 冒烟测试”，本次 `dist/cli.js` 启动失败只能靠实跑发现。
- **总体判断**：证据与审批架构适合受监管的遗留现代化，方向正确；当前主要问题在实现质量、成本与门禁易用性，而不是架构原则。3.1 修复后流程已稳定端到端复跑。

## 6. 本报告之后的代码修订（尚未重新运行 CardDemo）

以下修订位于分支 `modernization/coverage-governance-fixes`。它们属于工具代码改进，不代表已经重新执行 CardDemo，也不改变本报告中记录的历史运行结果。

- 全局 Business Function 综合输入改为按模块轮询抽样，并同时提供模块级单元数、Claim 数、状态分布及省略数量；不再按发现顺序只取前 300 个单元和前 250 条 Claim。
- `BUSINESS_FUNCTIONS_REVIEW.md` 明确记录 Advisor 实际获得的 Claim 样本和逐模块覆盖。当前详细 Claim 样本仍有上限，不宣称 4,268 条 Claim 已逐条审查。
- 缺少 runtime/test/data evidence 的 rule、calculation、process、state、job Claim 改为模块级聚合风险。旧逐 Claim 风险迁移到 `RISK_REGISTER.json.archivedEntries`，保留原状态、决定、责任人和 history。
- 新增 `decision risk-batch` / `decision uncertainty-batch`，在全部 ID 验证通过后一次性写入；每条记录仍单独追加 history 和 audit event。
- transform 阶段保存输入路径及 SHA-256 元数据，可用转换任务 ID 独立重跑 Advisor。快照不保存原始源码副本；读取时逐项检查原文件和工作区产物是否仍与原摘要一致。
- Business Function manifest 增加逻辑批次 / 单元请求统计。该计数不包含 Agent SDK 内部的 JSON 修复、网络重试或服务端重试。
- Specialist memo 和最终 assessment / plan 强制简体中文，并记录每个 Specialist 实际收到的证据章节和字符数。
- 普通 CI 在 build + 快速回归之外增加 `node dist/cli.js --help` 冒烟启动检查。

本分支仍需通过 GitHub Actions 构建、默认回归和扩展回归；CardDemo 的新运行结果、真实 Advisor 服务覆盖和混合语言百万 LOC 基准仍未验证。

## 5. 关键产物路径

- 工作区：`/Users/saga/temp/aws-mainframe-modernization-carddemo/.legacy-modernization/`
- 业务：`BUSINESS_CONTEXT.md`、`BUSINESS_LOGIC.md`、`BUSINESS_TRACEABILITY.json`、`BUSINESS_SCENARIOS.md`、`BUSINESS_GAPS.md`、`BUSINESS_FUNCTIONS.json`
- 门禁：`RISK_REGISTER.json`、`UNCERTAINTY_REGISTER.json`、`PRESERVATION_EXCEPTIONS.json`、`advisor-reviews/`
- 评估/计划：`ASSESSMENT.md`、`MODERNIZATION_BRIEF.md`
- 转换：`transformation/runs/cobol-java-5da2d4a95a/`、`output/java/src/main/java/SecUserData.java`
