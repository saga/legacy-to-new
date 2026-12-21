# 项目代码与文档审计（2026-12-21）

- 审计基准分支：`main`
- 审计类型：全仓库文件清单核对 + 第一方代码关键链路审查 + 第一方文档/ADR/CLI/CI 一致性审查
- 范围：`src/`、`test/`、`skills/`、`.github/workflows/`、第一方 `docs/`、依赖与脚本配置、第三方参考镜像的来源/许可边界
- 重要说明：第三方研究原文和参考镜像共 166 个文件按上游快照检查其来源及边界，没有逐行重新审阅每篇外部文章；这不是对所有外部材料的内容质量或法律合规意见。

## 1. 仓库清单

本次 GitHub recursive tree 未截断，清点到 369 个 tracked blobs：

| 范围 | 文件数 | 审计方式 |
|---|---:|---|
| `src/` | 64 | 按模块清点；重点复核 CLI、Provider、Contract、Scanner、AST/EntityGraph/CodeEvidenceGraph、SemanticGraph、分片缓存、业务抽取、Advisor、存储/锁与转换链路 |
| `test/` | 52 | 检查默认与扩展测试分层、关键缺陷回归和实际 CI 验收状态 |
| 第一方 Markdown 文档 | 37 | README、架构、现代化流程、运行手册、测试策略、风险和 ADR |
| 全部 `docs/` Markdown | 114 | 包含研究和参考目录 |
| `docs/reference/` | 119 个文件 | 源仓库、固定版本、镜像与许可边界抽查 |
| `docs/research/` | 47 个文件 | 作为研究材料保留，不作为产品代码 |
| `skills/` | 20 | 工作流与能力定义、启用状态和依赖关系 |
| GitHub workflows | 3 | 默认 CI、扩展回归与容量基准相关入口 |

第一方文档以外的 119 个 reference files 和 47 个 research files 与文档数有目录包含关系，不应把这些计数相加成互斥总数。

## 2. 本轮发现并已修复

| 优先级 | 问题 | 修复 | 验证 |
|---|---|---|---|
| P1 | 缺失 import / Copybook / include 节点被映射成 `RESOLVED`，会污染证据可信度 | 对 import-resolution 产生的外部引用保留 `UNKNOWN/unresolved`；缺失边显式记录 unresolved；系统包仅保留 syntactic | evidence-graph 与 AST 回归测试 |
| P1 | `ambiguous` 调用虽已识别，但候选符号 ID 未进入统一证据图和 Economy packet | CodeEvidenceEdge 保存 canonical candidateTargetIds；semantic queue 将候选节点一并放入 packet | ambiguous candidate regression |
| P1 | EntityGraph 按 path + qualifiedName 生成符号 ID，重载声明可能互相覆盖 | 节点身份增加 kind 与 source range；同名重载保留独立实体；调用无法唯一绑定时仍然 ambiguous | 新增 overload regression；CI #678 待验收 |
| P1 | 图路径搜索只限制返回路径数，不能限制 BFS 展开数量；高扇出图可能产生大量临时状态 | 使用 predecessor DAG 的最短路径搜索，并限制 depth、visited nodes/edges 和 paths；邻居查询也增加 nodes/edges budget，返回 truncated 与访问计数 | graph budget regression |
| P1 | Clang 编译数据库参数过滤漏掉部分插件加载入口 | 拒绝 `-fplugin`、`-fpass-plugin`、`-Xclang` 插件参数、`-mllvm -load` / `-load-pass-plugin` 和响应文件 | Clang 参数回归；CI #664 及后续验证通过 |
| P1 | Skill loader 只做词法路径检查，目录或 `SKILL.md` 符号链接可将读取重定向到目录外 | 对 Skill 目录与文件使用 realpath/lstat 检查，拒绝 symlink 和非普通文件，并限制 2 MiB 文件大小 | 新增目录链接、文件链接与正常文件测试；CI #676 成功 |
| P2 | WorkBuddy SSE 行、事件和最终响应可持续增长 | 增加事件/行缓存和最终响应上限，超限时 abort 并取消 reader | 扩展回归测试；在 `test/extended/tencent.test.ts` |
| P2 | Copilot/Tencent/WorkBuddy Provider 缺少统一公共响应上限 | Contract 统一限制 4 Mi 字符；Tencent 流式累积时提前拒绝，Copilot 在结果返回前拒绝，WorkBuddy 使用同一上限 | Provider cap 代码 CI #677 成功；默认 Contract 回归待新 CI 验收 |
| P2 | 分片缓存只区分源码、parser 和 resolution，图构建规则升级可能误用旧图缓存 | 新增独立 EntityGraph builder fingerprint；图规则变化时重用 AST、重建 EntityGraph 并刷新 checkpoint | 跨 shard 解析变化和 builder 版本回归；CI #673 成功 |
| P1 | Coverage Ledger 将不支持 AST 的 JCL/COBOL 源码误标为普通非源码 | 按 unsupported extension 分类为 `unparsed_source`，真正文档/配置才为 `not_ast_source`；加入 `coverage --files`，semantic 命令同步账本 | Coverage Ledger regression；CI #686/#687 成功 |
| P1 | SemanticGraph 的部分源码读取再次使用原路径，存在 symlink/TOCTOU 与大文件读取边界不一致 | 新增 safe-read helper：canonical root/realpath 检查、拒绝 symlink、regular-file 校验、大小预检/后验、O_NOFOLLOW（平台支持）；统一 SemanticGraph / Queue / Business Function / Advisor 源码读入 | safe-read path/symlink/size regression；CI #690/#691 成功 |
| P1 | COBOL 字段声明和 MOVE/COMPUTE 缺少可追踪的字段数据流候选 | 生成数据项层级、简单语句 read/write/data_flow 边；多候选或未声明操作数显式 unresolved；限制置信度 | COBOL data-flow regression；CI #692 成功 |
| P1 | Scanner 忽略 `.cxx/.hh/.hxx`、C++ 模板/模块扩展和大写 `.C/.H`，可能漏掉 C++ 文件 | 扩展 scanner 白名单、Language Adapter registry、AST unparsed fallback 与 parser fingerprint；`.C/.H` 归一化为 C++ `.cpp/.hpp` | scanner regression；CI #688 成功 |
| P2 | CLI、架构图、时序图、工作流说明和测试策略没有及时反映统一图、Economy queue、C++ 试点和扩展测试边界 | 更新 README、架构图、时序图、现代化流程、ADR-0003/0004/0008、ADR-0018、测试策略、Action List 和第三方说明 | 文档提交 CI #674/#675 成功 |

### 修复的能力边界

同文件且词法作用域兼容的唯一调用目标可以标记为 `resolved`；直接导入文件中唯一的顶层同名符号只标记 `inferred`；多个候选保留 `ambiguous` 及候选 ID；无法确认的调用保持 `unresolved`。C/C++ 双引号 include 可按包含文件目录解析。Copybook 的唯一名称匹配仍然是 inferred，因为没有执行编译器 SYSLIB 搜索顺序和 COPY REPLACING。

**这不是完整 call graph，也没有实现基于参数类型的重载选择。**

## 3. 尚未解决的工程与架构问题

### 3.1 代码语义覆盖

1. B-06 仍缺 namespace/module alias、import/export 可见性、模板实例化、宏预处理、C++ overload resolution、函数指针、虚派发、动态注册、反射和运行时入口。现有解析只做保守候选绑定。
2. B-07 目前有受限 COBOL 局部字段数据流：01/02–49/77/78/88 声明层级和同文件唯一绑定的简单 MOVE/COMPUTE/ADD/SUBTRACT/MULTIPLY/DIVIDE 与 IF/EVALUATE 读取；操作数无声明或重名时保留 unresolved。仍未实现 COPY 展开/REPLACING、REDEFINES/OCCURS DEPENDING ON、复杂/多行语句、qualified names、CALL 参数/返回值跨过程传播、SQL column lineage、Copybook 字段映射、消息/文件/队列端到端读写和控制流路径条件。这些候选边不能被解释为真实值传播或完整 lineage。
3. COBOL/JCL 仍有重要缺口：COPY REPLACING、动态 CALL、PERFORM THRU、JCL PROC/符号参数、DB2/CICS/VSAM/MQ 与调度器关系需要真实 parser / compiler / scheduler evidence。
4. C/C++ 的一个 `compile_commands.json` 只代表一个构建数据库，不代表所有平台、宏 profile、客户配置或链接入口。当前 Clang 前端是显式调用的单翻译单元语义快照，不是自动构建矩阵。
5. C/C++ 插件参数现在 fail-closed，但仍信任显式配置的 `CLANGXX` 可执行文件及其所在环境；若该二进制不可信，参数过滤不能建立工具链信任。
6. C++ scanner 已支持 `.cxx/.hh/.hxx/.ipp/.tpp/.inl/.cppm/.ixx` 与大写 `.C/.H` 后缀，语言适配器将它们映射到 C++ grammar；这仍不代表模板、模块语义或编译矩阵已完成。

### 3.2 大型项目规模与长任务

1. shard AST/EntityGraph 有 checkpoint，但最终 EntityGraph 和 CodeEvidenceGraph 仍在一个 Node.js 进程内完整合并；没有 out-of-core graph store、持久化邻接分区或百万节点/千万边查询验收。
2. SemanticGraph 仍是可选的单次构建路径，未与 AST shards 形成同等级的增量持久化和恢复机制。
3. 已存在 100k/500k/1M LOC 合成基准脚本，但没有本次 main 的可归档 throughput、peak RSS、cold/warm cache、图合并耗时和查询 P95 结果。
4. Business Function 上限仍为 10,000 个单元；超长单元切片不能恢复切片间控制流或数据流。Advisor 具有分批和上限，但缺少真实超大仓库的完整覆盖率验证。
5. Workspace lease 是单机文件系统语义；当前不提供跨主机 durable queue、分布式租约/抢占、provider-wide RPM/TPM 限流与全局成本预算。多 Agent 的并发上限是本次应用工作流范围内的配置，不等于多主机调度能力。
6. 长时间外部 Provider 调用有 timeout/retry/cancel 路径，但完整的进程崩溃、机器重启、429 持续限流、部分 artifact 写入后的恢复矩阵仍需专项故障注入。

### 3.3 业务证据和治理

1. Economy pre-analysis 有静态候选队列、packet 限额、缓存、严格 schema 和引用校验；仍没有在固定真实仓库语料上比较 baseline 与 static+Haiku 的 Claim precision/recall、人工修正量、token、成本和耗时。不能据此报告实际节省百分比。
2. strong-model escalation 已生成候选与摘要，但没有完整的独立 strong-model challenger/跨模块冲突汇总策略；升级触发原因尚未形成统一治理合同。
3. `src/business-logic` 的 Enhanced Markdown Parser / BusinessLogicDefinition / validateForGeneration API 已存在，但还没有成为 Business Reverse Engineering 工作流的权威存储格式和 CLI 代码生成门禁。当前 Business 反向工程阶段已启用；不能把它等同于 ADR-0008 所描述的完整 IR、人工 Review 和代码生成闭环。
4. 运行时 baseline capture、controlled execution 和 independent verification 仍在 workflow 中 disabled；目前不采集生产数据库/文件/消息副作用，也不自动执行新旧系统差分等价验证。
5. CLI actor 仍是自报值，未通过企业 IAM 认证。生产环境需要宿主注入受信任身份；当前不能将审计记录中的 actor 视为已认证员工身份。
6. 当前保真策略、风险登记和 approval invalidation 的设计边界是合理的；但源修订、规则版本、CLI/build、parser、graph schema、外部证据窗口和所有 artifact 尚未收敛为单一完整 analysis manifest。
7. safe-read helper 对 canonical path、普通文件、最终路径 O_NOFOLLOW（平台支持）和大小边界提供统一保护；它不能完全消除操作系统层面父目录在 realpath 后被并发替换的极窄窗口，若需要抵御恶意本地并发写入，应进一步采用原生 openat/目录句柄相对打开。

### 3.4 供应链、Provider 与测试

1. Anthropic Claude Code Modernization 快照已有 Apache-2.0 原始 LICENSE、固定 commit 与镜像元数据；common-agent-lib 内部参考文档记录了 SOURCE。没有安装 Graphify 包，也没有复制 Graphify 源文件。
2. `docs/third-party-notices.md` 已记录自有 WASM grammar 与参考镜像，但尚不能代替对完整 npm lockfile 的自动 license inventory、SBOM、漏洞扫描和发布物 provenance。
3. 公共模型输出上限现为 4 Mi 字符。Tencent 在流式累积时可以提前拒绝；WorkBuddy 对 SSE 行/事件/总响应设置上限；Copilot 的 `sendAndWait` 会先返回完整消息，当前只能在结果返回后拒绝，无法证明 SDK 内部传输缓冲也受到同一限制。
4. WorkBuddy SSE 超限测试属于扩展回归，不在默认 `npm test` 中；它应在 provider/runtime 改动或发布时通过 `npm run test:extended` 覆盖。

## 4. 文件与文档一致性处理

本轮校准了以下容易误导的说明：

- 默认 `shard` 现在会生成 CodeEvidenceGraph 和 Semantic Analysis Queue，而不只是 AST / EntityGraph。
- `graph neighbors|impact|path` 是独立查询入口；`semantic` 是可选语义证据增强。
- `coverage` 命令读取统一 Coverage Ledger，`--files` 可查看逐文件状态；`unparsed_source` 与 `not_ast_source` 明确区分。
- 当前有 COBOL record 和受限 C++ 转换试点，不应继续写成只有 COBOL 转换命令；两者均不等于完整代码迁移或行为等价。
- ADR-0003 的默认入口产物、ADR-0004 的 Skill symlink 检查、ADR-0008 的 BusinessLogicDefinition 工作流接入状态、测试默认/扩展分层均已澄清。
- 文档说明 Copybook、调用绑定、Clang 前端和百万 LOC 支持的实际限制，避免把 schema 支持或有 CLI 入口误写成已完成语义覆盖。

## 5. 后续 Action List（仍然开放）

| 优先级 | Action | 验收要求 |
|---|---|---|
| P0 | B-06 完整语言级符号解析 | namespace/import/export、overload/template、宏、函数指针/虚调用、动态入口都有明确 evidence status；不得错误解析 |
| P0 | B-07 数据流 | 定义/使用、参数/返回值、SQL 列和 COBOL 字段/文件/队列关系有来源行与 unresolved 状态 |
| P0 | B-10 图内存与持久化 | 按 shard/partition 查询，百万节点/千万边不需要一次性物化全部图 |
| P0 | F-02/F-05 大仓库容量 | 100k/500k/1M LOC 冷/热缓存吞吐、RSS、图合并、查询 P95、增量回放归档 |
| P1 | C-09/C-10 Runtime evidence 与 Coverage Ledger | 观察窗口、模块/文件/语言/关系 coverage、unknown/excluded/truncated 统一汇总 |
| P1 | D-05/E-04 强模型升级治理 | 统一触发原因、独立 challenger、跨模块冲突与处置记录 |
| P1 | E-05/H-09 Economy A/B | 固定仓库/任务集，比较质量、tokens、cost、wall time 和人工改动 |
| P1 | G-04/G-05 Analysis Manifest / E2E | 全部源修订、解析器、规则、prompt/schema、模型及 artifact digest 可回溯 |
| P1 | G-11 供应链证明 | npm license inventory、SBOM、依赖漏洞和工具二进制来源验证 |
| P2 | 分布式执行 | durable queue、跨主机租约、worker恢复、全局 RPM/TPM 预算 |
| P2 | 企业身份与执行审批 | IAM-backed actor、宿主授权、审批主体与执行记录可信绑定 |

## 6. 本次 CI 验收状态

审计报告提交时，以下为已经核验的结果：

- #673：缓存三层 fingerprint 与图刷新回归成功。
- #674/#675：架构、工作流、Action List 和测试策略文档成功。
- #676：Skill symlink hardening 成功。
- #677：公共 Provider 响应字符上限代码成功。
- #678：重载符号独立身份与 ambiguous call regression 成功。
- #679：统一响应 Contract 默认测试成功。
- #680：测试策略与 ADR 更新的文档 CI 成功。
- #681/#682：审计报告与 Action List 更新的 CI 成功。
- #686/#687：Coverage Ledger 实现、逐文件未解析状态分类和回归测试成功。
- #688：C++ 文件 inventory 扩展与回归测试成功。
- #690/#691：安全源码读取 helper 与 semantic queue 调用清理成功。
- #692：COBOL 局部数据流候选与回归测试成功。

## 7. 审计结论

本轮找到并修复了若干真实正确性、安全性、性能和缓存一致性问题；尤其是证据状态误标、重载符号覆盖、高扇出图搜索、Clang 插件参数、Skill symlink 和 Provider 输出无上限问题。

当前工程已经具有较完整的只读扫描、分片 AST、有限调用关系绑定、统一证据查询、Business Function 增量抽取、Advisor 审查与受限转换基础。**但完整语言级调用图、字段级数据流、百万级内存/持久化、真实模型质量/成本 A/B、生产行为基线和独立等价验证都没有完成。** 对“几十万或百万行代码能否端到端现代化”的判断必须等待容量基准和真实 C++/COBOL 项目验证，不能仅凭 CI 单元测试通过作出承诺。
