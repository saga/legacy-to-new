# CardDemo 分析与工具代码改进报告

- 目标仓库：`/Users/saga/temp/aws-mainframe-modernization-carddemo`（commit `59cc6c2`）
- 分析工具：`/Users/saga/code-repos/legacy-to-new`（v0.2.1）
- 日期：2026-12-19
- 边界：未修改 CardDemo 源码，未执行目标仓库脚本、构建或测试；仅在目标仓库生成 `.legacy-modernization/` 工作区。未调用模型（本机无 `.env` 凭据），`assess` / `plan` 未运行。

## 1. 结论摘要

1. 工具在主机仓库上的默认入口 `shard` 此前输出 **0 个分片、0 个 AST 文件、0 条关系**且正常退出，没有任何覆盖缺口提示；根因是扫描器遗漏 BMS/CSD/DDL/DCL/PSB/DBD/CTL/PRC/汇编/调度器等主机文件类型，且 `tree-sitter-wasm` 实际不包含 COBOL/JCL 语法包（`getWasmPath("cobol")` 会构造路径，但 `out/cobol` 目录不存在）。
2. 语义图存在三类严重正确性问题：逻辑实体节点 ID 混入引用路径导致大量重复节点；COBOL 全文 SQL 正则扫描把 `DISPLAY` / `MOVE` 文本当表名；多行 `EXEC SQL` 块行号错误。
3. COBOL 候选发现严重噪声化：17,877 条候选中 `MOVE` 4,036 条、`SET` 942 条、字段级 `02` 声明 5,919 条、BMS 生成 copybook 6,498 条，导致 `semantic-graph.json` 达 7.4 MB，真正可复核的规则线索被淹没。
4. 已完成扫描覆盖、语义图身份模型、SQL 提取范围、COBOL 降噪、JCL `.prc` 支持、分片覆盖告警、上下文摘录策略、工作区 `.gitignore`、CLI 文案统一等改进，并补齐回归测试。
5. 复测结果：清点文件 188 → 251；语义图 1,267 节点 / 1,558 边 → 652 节点 / 1,187 边（去重且来源正确）；表节点 220（多为误报）→ 4 个真实表；COBOL 候选 17,877 → 3,975；产物 7.4 MB → 2.1 MB；`git status` 已自动忽略 `.legacy-modernization/`。AST 分片仍为 0，原因是语法包确实不含 COBOL/JCL，但现在会在 CLI 与 `portfolio.json` 明确记录 224 个未解析主机源码并提示执行 `semantic`。
6. `npm run verify` 通过：29 个测试全部通过（新增 3 个主机/上下文/分片覆盖回归测试，并扩充语义图回归断言）。

## 2. 执行过程

```bash
# 改进前基线
npm run dev -- shard /Users/saga/temp/aws-mainframe-modernization-carddemo
npm run dev -- semantic /Users/saga/temp/aws-mainframe-modernization-carddemo

# 改进后清理工作区并复测
rm -rf /Users/saga/temp/aws-mainframe-modernization-carddemo/.legacy-modernization
npm run dev -- shard /Users/saga/temp/aws-mainframe-modernization-carddemo
npm run dev -- semantic /Users/saga/temp/aws-mainframe-modernization-carddemo
npm run verify
```

## 3. CardDemo 仓库画像

### 3.1 技术栈与规模（改进后清点）

| 维度 | 结果 |
|---|---|
| 清点文本文件 | 251 个（改进前 188） |
| 构建系统识别 | `z/OS (COBOL / JCL)`（改进前为空） |
| 主机源码（未纳入 AST） | 224 个：COBOL 44、Copybook 62、JCL 55、PROC/PRC 6、BMS 21、DDL 6、Control Cards 8、CSD 4、PSB 4、DBD 4、DCL 3、Assembler/Macro 4、CA7 1、Control-M 1、AWK 1 |
| 其他文本 | Markdown 6、Shell 9、TXT 10、LICENSE/NOTICE 2 |
| 排除文件 | 78 个：PNG 11、EBCDIC 数据 `.ps/.dat/.init` 14、ZIP 2、drawio 1、`.gitkeep` 3、无扩展名脚本标记文件等 |
| 截断 | 无 |

### 3.2 模块与依赖结构（语义图静态线索）

- 三个可选模块 + 基础应用：`app/cbl`（31 文件）、`app/jcl`（38）、`app/cpy`（30）、`app/app-authorization-ims-db2-mq`（26）、`app/cpy-bms`（17）、`app/app-transaction-type-db2`（14）、`app/app-vsam-mq`（2）、`app/proc`（2），以及 `samples/`、`scripts/`。
- 语义图规模：652 节点 / 1,187 边。其中 program 70、copybook 73、job 59、file_resource 84、symbol 179、table 4、file 182。
- 关系分布：`copies` 341、`invokes` 218、`performs` 466、`reads_file` 92、`writes_data` 10、`reads_data` 5、`depends_on` 55。
- 被调用最多的外部程序/工具：`IDCAMS` 63、`IEBGENER` 16、`CBSTM03B` 13、`CEE3ABD` 11、`IEFBR14` 11、`IKJEFT01` 10、`SDSF` 10、`CBLTDLI` 9、`MQOPEN`/`MQCLOSE` 各 7。
- 复用最高的 Copybook：`CSSETATY` 40 次，`DFHBMSCA`/`DFHAID` 各 21 次，`COTTL01Y`/`CSMSG01Y`/`CSDAT01Y`/`COCOM01Y` 各 21 次，`CSUSR01Y` 14 次。
- 识别出的 DB2 表：`CARDDEMO.TRANSACTION_TYPE`、`CARDDEMO.TRANSACTION_TYPE_CATEGORY`、`CARDDEMO.AUTHFRDS`、`SYSIBM.SYSDUMMY1`。
- 未决证据 8 条，全部为数据驱动的动态 COBOL `CALL`（`DBUNLDGS`、`PAUDBLOD`、`PAUDBUNL`、`CSDB2RPY`），需要运行时或数据流证据才能解析目标。

### 3.3 CardDemo 代码与迁移风险观察

- 在线部分依赖 CICS + BMS（21 张屏幕 map、4 个 CSD），批处理依赖 JCL/PROC、VSAM、IDCAMS/IEBGENER/SORT、CA7/Control-M 调度；DB2、IMS、MQ 为可选模块。当前工具不解析 BMS/CSD/PSB/DBD，屏幕与 IMS 层次结构仍是证据盲区。
- Copybook 中存在拼写不一致字段（如 `app/cpy/CVACT01Y.cpy` 的 `ACCT-EXPIRAION-DATE`），跨系统字段映射与等价验证需保留原字段名，不能按“规范拼写”自动改名。
- 仓库自带 EBCDIC 样例数据与 ASCII 样例数据（`.ps/.dat/.init/.txt`），二进制数据已被扫描器排除；样例数据含合成客户/账户信息，模型上下文应避免直接引用。
- 仓库无本地自动化构建/测试入口（依赖 z/OS 主机环境），基线采集、特征测试与受控执行仍属禁用阶段，不能仅凭静态线索声称行为等价。

## 4. 当前工具代码问题清单

### 4.1 已修复问题

| 级别 | 位置 | 问题 | 影响 | 处理 |
|---|---|---|---|---|
| P0 | `src/discovery/ast.ts`、`src/discovery/shards.ts`、`src/cli.ts` | COBOL/JCL 等主机源码不在 AST 支持范围，`shard` 静默输出 0 分片、0 关系 | 主机仓库默认入口看似成功，实际无任何关系证据，易被误读为“没有源码/没有依赖” | 新增 `summarizeUnparsedSourceFiles`，在 `portfolio.json` 记录 `coverage.unparsedSourceFiles`，CLI 明确告警并提示 `semantic`；0 分片时额外警告 |
| P0 | `src/discovery/scanner.ts` | `.bms/.csd/.ddl/.dcl/.psb/.dbd/.ctl/.prc/.asm/.mac/.ca7/.controlm/.awk` 被当作“非文本或不在清单内”排除（141 个排除文件中约 60 个为主机源码/配置） | 清点与语义覆盖缺失，无法识别 z/OS 技术栈 | 扩展 `TEXT_EXTENSIONS`、`LANGUAGE_BY_EXTENSION`，补充 `z/OS (COBOL / JCL)` 构建系统识别；二进制 `.dat/.ps/.init` 仍排除 |
| P0 | `src/semantic/graph.ts`（`addNode`） | 节点 ID 由 `source.path + name` 生成，同一 program/copybook/job/table/file_resource 在每个引用文件重复建节点；`addNode` 还会用后出现的引用覆盖定义来源 | program 155 节点仅 67 个名称；copybook 363 节点仅 73 个名称；copybook 来源指向调用方行而非 `.cpy` 文件；JCL→COBOL、CALL→程序无法合并 | 逻辑实体按名称归一化（主机/SQL 名称大写），定义来源优先于引用来源；仓库节点按名称标识。复测 program 70/70、copybook 73/73、job 59/59、file_resource 84/84 全部唯一 |
| P0 | `src/semantic/graph.ts`（SQL 提取） | 对任意文件内容匹配 `SELECT/INSERT/UPDATE/DELETE` 后全文跑 `FROM/JOIN/INTO/UPDATE/REFERENCES` 正则，COBOL 的 `DISPLAY`、`MOVE`、注释与自然语言被当表 | 产生 220 个表节点（153 个名称，含 `WS-RETURN-MSG`、`RESP`、`GO`、`MOVE`、`User...` 等垃圾），`writes_data` 出现 `UPDATE RESP`、`INTO WS-RETURN-MSG` | SQL 整文件扫描仅限 `.sql/.ddl`；COBOL 仅在 `EXEC SQL` 块内提取；增加保留字、数字、主机变量连字符过滤；DDL `CREATE/ALTER TABLE` 生成定义节点，`REFERENCES` 生成 `depends_on` |
| P1 | `src/semantic/graph.ts`（COBOL 解析） | 多行 `EXEC SQL` 用空格拼接，`lineAt` 恒为 1，证据行号错误；`END-IF` 被 `\bIF\b` 误判为分支条件 | 证据不可追溯，误报分支 | `execSql` 用换行拼接并按 `execSqlLine + lineAt - 1` 计算真实行号；分支正则排除前导连字符（`END-IF`/`END-EVALUATE`） |
| P1 | `src/semantic/graph.ts`（COBOL 候选） | `cobolFindings` 逐行输出 `MOVE/SET`、02–49 字段级 `PIC`、BMS 生成 copybook 字段 | 17,877 条候选、5 MB 噪声，规则线索不可用 | 仅保留 88 条件名、01/77 记录级数据项、条件分支、算术与持久化写操作（`COMPUTE/ADD/SUBTRACT/MULTIPLY/DIVIDE/WRITE/REWRITE/DELETE/SORT/MERGE`）；跳过 `EXEC SQL/CICS/DLI` 块内行 |
| P1 | `src/discovery/scanner.ts`（`collectContextFiles`） | 上下文评分只给常见现代语言打分，COBOL 仅 10 分；没有模块配额 | CardDemo 只选入 8 个文件：4 个 README + 4 个 COBOL，且 COBOL 全来自同一模块 | 提高主机源码/配置评分（COBOL 60、JCL 55、copybook 50、BMS/DDL 等 40）；每模块最多 4 个文件。复测选入跨 2 个模块的 COBOL |
| P1 | `src/semantic/graph.ts`、`src/discovery/shards.ts` | `.prc` 未扫描也未按 JCL 解析；DDL 未纳入语义候选 | `app/proc`、`samples/proc` 的 PROC 与 DDL 证据缺失 | `.prc` 映射为 JCL Procedure 并解析 `PROC/EXEC/DD`；`.ddl` 纳入语义候选 |
| P1 | `src/cli.ts`（`runSemantic`） | 构建语义图之前就撤销下游审批并删除 `ASSESSMENT.md`/`MODERNIZATION_BRIEF.md` | 语义构建失败也会丢失旧评估与审批 | 改为新语义图成功构建后再失效下游任务与产物 |
| P2 | `src/storage/artifacts.ts` | README 声称 `.legacy-modernization` 已加入 Git 忽略规则，但实际未写入任何忽略文件 | 目标仓库 `git status` 出现未跟踪工作区，易被误提交 | 初始化工作区时写入 `.legacy-modernization/.gitignore`（内容 `*`），并拒绝符号链接；复测 `git status` 干净 |
| P2 | `src/cli.ts`、`src/workspace/store.ts`、`src/config.ts`、`src/agents/routing.ts` | CLI 文案中英文混用（如 `AST file limit reached`、`using isolated specialist sub-agents`、`Human approval checkpoint recorded`、`Task ... 尚未满足依赖`、参数与配置错误） | 违反项目“用户可见 CLI 说明使用简体中文”约束 | 统一为中文，保留协议字段/命令/标识符原文 |

### 4.2 仍存在的问题与建议（未在本轮修改）

| 级别 | 位置 | 问题 | 建议 |
|---|---|---|---|
| P1 | AST/分片链路 | `tree-sitter-wasm@2.0.5` 不包含 COBOL/JCL/BMS/DDL 语法包，`shard` 对主机仓库仍为 0 分片、0 AST；`static-ast-analysis` 与 `entity-graph` 任务仍会标记完成 | 接入维护中的 COBOL/JCL 解析器（或外部编译器/LSP 规范化导出）；在 AST 覆盖为 0 且存在未解析主机源码时，将覆盖限制写入任务备注/评估上下文，避免“完成”被误读为已解析 |
| P1 | `src/semantic/graph.ts` | BMS、CSD、PSB、DBD、DCL、Control Cards 只被清点，未建模；MQ/IMS 调用（`MQOPEN`、`CBLTDLI`）只表现为普通 `invokes`，没有队列/IMS 段/PCB 语义；`SELECT ... ASSIGN TO` 仅匹配单行 | 按文件类型增加 BMS map/field、CSD transaction、PSB/DBD 结构解析；把 `MQOPEN/MQPUT/MQGET`、`CBLTDLI` 映射到 queue/database 节点；支持 JCL 续行与符号参数 |
| P1 | `src/discovery/ast.ts` | `getWasmPath("cobol")` 会返回不存在的路径，依赖 `existsSync` 兜底；`ast.unsupportedExtensions` 对主机扩展为空（因为不在 AST 候选集） | 显式声明“已清点但无语法包”的主机扩展清单并写入 `ast.json`，避免只能从 `portfolio.json` 间接发现 |
| P2 | `src/discovery/shards.ts` | 旧分片目录不清理（只记录 `orphanedShardIds`）；缓存校验只检查 AST 文件属于分片，不检查分片内每个文件都在缓存 AST 中；`orphanedShardIds` 条件表达式可读性差 | 清理孤立分片目录或显式列出；缓存校验增加文件集合相等检查 |
| P2 | `src/discovery/entity-graph.ts` | 语法调用目标以 `path + callee` 建 `external_reference`，同一被调方在不同文件重复；COBOL/JCL 关系完全不进入 `entities.json` | 外部引用按 callee 归一化；评估“AST 实体图 + 语义图”职责说明，或把主机静态关系并入实体图 |
| P2 | `src/cli.ts` | `assertApprovalFresh` 只取任务检查证据中第一个 `sha256:`，未绑定到具体产物检查项；`runDiscovery` 与 `runShardedDiscovery` 流程重复 | 按产物名绑定审批哈希；合并两条确定性流水线 |
| P2 | `src/modernization/service.ts` | 上下文上限常量（24 文件 / 36,000 字符）在 `service.ts` 硬编码复制；`compactSemanticEvidence` 按数组顺序等距采样，未按节点类型/证据类型分层 | 从 `scanner.ts` 导出共享常量；按 kind/evidence 分层采样并记录各层覆盖 |
| P2 | `src/agents/copilot.ts`、`tencent.ts` | 运行时错误消息仍为英文 | 统一中文或中英双语，保留 SDK 原始错误 |
| P3 | 仓库状态 | `package-lock.json` 在本轮开始前已有未提交改动（新增 `libc` 字段，来自本机 npm 版本），与本轮改动无关 | 提交前确认是否保留该 lockfile 差异 |

## 5. 改进前后对比（CardDemo 实测）

| 指标 | 改进前 | 改进后 |
|---|---|---|
| 清点文件数 | 188 | 251 |
| 排除文件数 | 141 | 78 |
| 构建系统 | `[]` | `["z/OS (COBOL / JCL)"]` |
| 未解析主机源码记录 | 无（不可见） | 224 个，按扩展名/语言写入 `portfolio.json` |
| AST 分片数 / 解析文件 | 0 / 0 | 0 / 0（语法包仍不支持，已明确告警） |
| 实体图（entities.json） | 188 实体 / 0 关系 | 251 实体 / 0 关系 |
| 语义图节点 / 边 | 1,267 / 1,558 | 652 / 1,187 |
| program 节点（数量 / 去重名称） | 155 / 67 | 70 / 70 |
| copybook 节点（数量 / 去重名称） | 363 / 73 | 73 / 73 |
| job 节点（数量 / 去重名称） | 59 / 56 | 59 / 59 |
| file_resource 节点（数量 / 去重名称） | 120 / 83 | 84 / 84 |
| table 节点（数量 / 去重名称） | 220 / 153（大量误报） | 4 / 4（真实表） |
| COBOL 候选发现 | 17,877（data-item 9,189、branch 2,504、action 5,345、condition 839） | 3,975（data-item 516、branch 2,243、action 377、condition 839） |
| 语义图文件大小 | 7.4 MB | 2.1 MB |
| 语义检查文件数 | 170 | 182 |
| 上下文摘录覆盖 | 8 文件，COBOL 全来自 1 个模块 | 8 文件，跨 2 个模块（受 36k 字符预算限制） |
| 工作区 Git 忽略 | 未忽略（`?? .legacy-modernization/`） | 自动写入 `.gitignore`，`git status` 无工作区条目 |
| 自动化测试 | 26 通过 | 29 通过 |

说明：AST 分片仍为 0 是真实能力边界，不是回归；现在 CLI 会输出“警告：没有可被当前 AST 解析器分片的源码”并列出 224 个未解析主机源码，评估上下文也携带该覆盖缺口。语义图的数字下降主要来自去重与去误报，而非证据丢失。

## 6. 修改文件清单

- 源码：`src/discovery/scanner.ts`、`src/discovery/ast.ts`、`src/discovery/shards.ts`、`src/semantic/graph.ts`、`src/modernization/service.ts`、`src/storage/artifacts.ts`、`src/cli.ts`、`src/config.ts`、`src/agents/routing.ts`、`src/workspace/store.ts`
- 测试：`test/scanner.test.ts`、`test/semantic.test.ts`、`test/shards.test.ts`、`test/workspace.test.ts`
- 文档与 Skill：`README.md`、`docs/semantic-evidence-and-outcomes.md`、`docs/modernization-workflow.md`、`docs/large-codebase-playbook.md`、`skills/capabilities/ast-analysis/SKILL.md`、`skills/capabilities/semantic-dependency-analysis/SKILL.md`
- 目标仓库产物：`/Users/saga/temp/aws-mainframe-modernization-carddemo/.legacy-modernization/`（自动生成，已被其 `.gitignore` 忽略）

## 7. 验证结果

- `npm run verify`：`tsc` 构建通过；29 个测试全部通过（0 失败）。
- 新增回归覆盖：主机文件类型清点与 z/OS 技术栈识别、上下文主机优先级与模块限额、无 AST 分片时 `unparsedSourceFiles` 统计、`.legacy-modernization/.gitignore` 创建；语义图测试覆盖实体去重与定义来源、JCL/COBOL 跨文件合并、SQL 误报过滤、多行 `EXEC SQL` 行号、`.prc` 解析、COBOL 候选降噪与 `END-IF` 排除。
- 复测 CardDemo：`shard` 与 `semantic` 均成功；`git status` 不再出现 `.legacy-modernization/`。

## 8. 建议的后续优先级

1. 接入 COBOL/JCL 解析能力（优先 COBOL 语法与 COPY 展开、JCL PROC 展开），让 `shard` 在主机仓库产出真实 AST/实体关系。
2. 扩展主机语义建模：BMS map/field、CSD transaction、PSB/DBD、MQ/IMS 调用、DB2 多行 SQL 与游标、JCL 续行/符号参数/调度日历。
3. 将 `semantic` 覆盖缺口与 `assess` 前置检查联动：主机仓库在未生成语义图时，评估提示应明确标注“无主机关系证据”。
4. 改进评估上下文预算与采样：按模块/节点类型分层，避免 36k 字符被少量大文件占满。
5. 补齐剩余 P2 工程问题（审批哈希绑定、分片缓存完整性、孤立分片清理、实体图外部引用归一化、提示词常量去重）。
