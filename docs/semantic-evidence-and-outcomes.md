# 语义证据与现代化结果度量

## 1. 两层图的职责

`entities.json` 是由 Tree-sitter 和文件清单生成的确定性图。calls 关系会保留语法调用点，并进行有限的保守绑定：同文件且词法作用域兼容的唯一符号目标标记 resolved；直接导入文件中的唯一名称匹配标记 inferred；多目标标记 ambiguous 并保留候选 ID；其余为 unresolved。该过程不是完整语言服务器或编译器语义分析。

`semantic-graph.json` 是独立证据叠加层。每条边保留证据来源、位置、版本和置信度，不会覆盖原始 AST 图。两层图还会合并为 `code-evidence-graph.json`，作为统一查询视图；它保留原始来源，不取代原始图。

对尚无 imported/local/exported 绑定模型的语言，直接导入文件中的同名匹配继续保持 inferred；JavaScript / TypeScript 相对路径 ES Module 则按显式导入别名、公开导出和 re-export 链解析，具体范围见第 10 节。

## 2. 运行方式

先执行默认扫描：

```bash
npm run dev -- shard /path/to/repository
npm run dev -- semantic /path/to/repository
```

第二条命令为可选增强。它读取已有的 discovery.json 和 ast.json，不会自动重新扫描。

## 3. 外部证据文件

放在 `.legacy-modernization/semantic-evidence/`：

| 文件 | 内容 |
|---|---|
| compiler.json | 编译器定义、引用、调用、继承等规范化关系 |
| lsp.json | LSP 解析的定义、引用和跨文件符号关系 |
| runtime.json | 经批准、脱敏的 OpenTelemetry 轨迹 |
| repositories.json | 跨仓库依赖登记 |

文件使用 schemaVersion 1 和 edges 数组。端点可包含 repositoryId / repositoryUrl、file、symbol、usr、kind、name 和 line。完整格式见语义分析 Skill。

当前工具只导入规范化 JSON，不会启动 clangd、LSP 或采集运行时数据。另有显式的 `cpp-semantic` 命令，可基于 `compile_commands.json` 调用 Clang 生成独立 AST 语义报告；该报告尚不等同于全项目跨翻译单元调用图。外部索引应记录生产工具版本和对应源码版本。

## 4. 内置候选关系

当前可识别 SQL 表引用、部分 C/C++ 文件和队列字面量、CMake FetchContent / find_package、vcpkg、Git 子模块、部分 COBOL 程序 / COPY / CICS / DB2 线索，以及 JCL JOB / EXEC / DD DSN。

SQL 表引用只从 `.sql` / `.ddl` 文件和 COBOL `EXEC SQL` 块提取，不会扫描 COBOL 全文；`EXEC SQL` 多行块按实际行号记录证据。`CREATE TABLE` / `ALTER TABLE` 生成表定义节点，`REFERENCES` 生成 `depends_on`。同一 program / copybook / job / table / file_resource / queue 按名称归一化合并节点，定义文件来源优先于引用位置。`.prc` 按 JCL Procedure 解析。

COBOL 规则候选只保留 88 条件名、01/77 记录级数据项、条件分支，以及算术与持久化写操作（`COMPUTE` / `ADD` / `SUBTRACT` / `MULTIPLY` / `DIVIDE` / `WRITE` / `REWRITE` / `DELETE` / `SORT` / `MERGE`）；纯 `MOVE` / `SET` 赋值不再作为候选，避免数千条逐行赋值淹没规则线索。

这些模式不是完整语言解析器。动态分派、宏、存储过程内部、注入资源名称、JCL PROC 展开、调度日历、COPY REPLACING、COBOL 复杂/跨程序数据流和业务规则真值均无法据此确认。

COBOL `CALL identifier` 新增受限值解析：仅在同一源码文件 Procedure Division 中，接受调用点之前可见的 `MOVE` 字面量和简单标识符到标识符传播，并要求调用标识符在当前程序数据声明中唯一。直线语句按顺序覆盖先前值；IF/EVALUATE 作用域中的赋值合并可能值，多个候选形成 `ambiguous-dynamic-cobol-call`；未知来源、未声明字段或复杂 MOVE 表达式保留 unresolved。唯一目标形成 medium-confidence `invokes` 候选。该结果使用 `cobol-dynamic-call@1.0.0`，SemanticGraph 中记录 `resolver`、`resolution`、源码位置和歧义候选目标。当前只用 IF/EVALUATE 的保守范围合并近似分支，不建完整 CFG，也不分析循环可达性、重定义存储、COPY/REPLACING、复合表达式、CALL 参数/返回传播或运行时执行，因此这不是完整 COBOL 数据流解析。

COBOL 已接入项目自有 Tree-sitter WASM 语法；JCL / BMS / CSD / DDL / DCL / PSB / DBD 等仍通过语义证据层和未解析源码清单提供线索。AST 覆盖为 0 时，`shards/portfolio.json` 的 `coverage.unparsedSourceFiles` 会记录未解析源码数量与扩展名；主机仓库应执行 `semantic` 获取静态线索。

COBOL 静态数据层现在会建立 01/02–49/77/78/88 声明层级，并对同一源码文件中唯一可绑定的简单 `MOVE`、`COMPUTE`、`ADD`、`SUBTRACT`、`MULTIPLY`、`DIVIDE` 与简单 IF/EVALUATE 条件生成字段读写和 `data_flow` 候选。每条边保留操作行；置信度不高于 medium；操作数无声明或有重名时记录 unresolved。该能力不处理 COPY 展开、COPY REPLACING、qualified name/alias、REDEFINES 存储重叠、OCCURS DEPENDING ON、复杂表达式/多行续接、跨段落别名、CALL 参数/返回值和跨程序字段传播。它是同文件语法候选，不是 runtime lineage 或完整程序切片。

COBOL 规则候选置信度较低，必须结合 Copybook、完整数据布局、事务边界和负责人复核，不能直接认定为业务规则。

## 5. 运行时证据

轨迹只能来自获批的测试或试点负载，且应脱敏。记录采集时间段、采样策略、仪表化范围和缺失点。不得导入凭据、用户身份、生产载荷或敏感 SQL 值。

## 6. 现代化结果度量

使用 `modernization-outcome-analysis` Skill 对比固定版本的旧系统基线和新系统独立验证结果。缺少可比基线时，相关指标必须标记为“无法判断”，不能用零代替。

分别度量行为等价、架构质量、安全质量、性能、可靠性、交付成本和业务结果。P0/P1 行为回归、数据完整性问题和严重安全问题是硬门槛，不允许被其他指标的改善抵消。

当前已增加版本固定的行为运行记录导入和 JSON 哈希差异比较（baseline import / compare），但仍不是自动执行旧/新程序的 harness。它不会采集数据库、文件、消息和外部副作用，也不会自动测量性能或生成行为等价结论。


## 7. SCIP 编译器索引导入

项目支持把 SCIP CLI 的 JSON 导出放入 `.legacy-modernization/semantic-evidence/scip.json`：

```bash
REPOSITORY=/path/to/repository
mkdir -p "$REPOSITORY/.legacy-modernization/semantic-evidence"
GIT_REVISION="$(git -C "$REPOSITORY" rev-parse HEAD)"
scip print --json "$REPOSITORY/index.scip" | GIT_REVISION="$GIT_REVISION" node --input-type=module -e 'let input = ""; for await (const chunk of process.stdin) input += chunk; const index = JSON.parse(input); index.revision = process.env.GIT_REVISION; process.stdout.write(JSON.stringify(index) + String.fromCharCode(10));' > "$REPOSITORY/.legacy-modernization/semantic-evidence/scip.json"
npm run dev -- semantic "$REPOSITORY"
```

导入器消费的是 `scip print --json` 输出，不是原始二进制 Protobuf `.scip` 文件。每个 SCIP 文档必须位于当前 inventory 内；仅当引用符号存在唯一仓库内定义时才建立 compiler 证据边。SCIP 未覆盖文件继续使用原有分析路径；外部符号、缺失定义和多重定义记录为 unresolved。SCIP 源码行从协议的零基行号转换为项目内部的一基行号。

覆盖记录保存在 `SemanticGraph.coverage.externalEvidence["scip.json"]`，包括文档数、仓库覆盖文件数、occurrences、已绑定引用和未解析引用。SCIP 的高置信度只表示索引器给出的符号绑定，不代表业务行为或运行时执行事实。

导入时会将 SCIP revision 与当前 Git HEAD 比较。revision 不一致时拒绝该索引关系并报告 `scip-stale-revision`；索引 revision 缺失或当前目录无法读取 Git HEAD 时，索引边可以作为附加证据保留，但不能取得文件 authority。只有 revision 匹配的 `coveredPaths` 才启用 covered-file authority：这些文件中较弱的 Tree-sitter 语法调用点和 static-pattern 调用 / 引用猜测会被抑制，SCIP 未覆盖文件继续保留原有结果。覆盖统计记录 `revisionStatus`、`authoritativeFiles` 和 `suppressedInferredEdges`。这是一种按文件划分的关系权威策略，不代表 SCIP 覆盖该文件的所有业务 / 数据 / 资源关系。

## 8. 动态关系候选

语义层会对已解析的 C / C++ / TypeScript / JavaScript 文件执行受限动态关系候选提取：

- C / C++：函数指针声明、按 AST 函数范围隔离的局部赋值目标和间接调用；同名局部指针不会跨函数合并。
- TypeScript / JavaScript：常见事件监听、订阅及 Promise 回调注册调用。

函数指针候选置信度为 medium；回调注册候选为 low。多目标、无目标或无法绑定到唯一 AST 符号的关系保留在 unresolved。动态候选及 unresolved 记录会保留 `resolver.id`、`resolver.version`、`resolver.strategy`、`resolution` 和源码路径 / 行号；歧义时保留 `candidateTargets`。当前动态解析入口使用可注入的 `DynamicResolver` 契约；内置策略包括 `function-pointer-static@1.0.0`、`dom-event-target-static@1.0.0`、`node-event-emitter-static@1.0.0`、`rxjs-subscription-static@1.0.0` 和 `promise-chain-static@1.0.0`。这些版本号是本工具识别规则版本，不代表项目实际安装的框架版本；没有依赖锁文件或包元数据时不会推断实际版本。每条关系由具体策略写入 resolver ID / version / strategy；所有静态绑定结果仍标为 `inferred`，不会升级为 runtime observed。回调注册只表示候选注册位置，不证明事件已触发。Clang 前端现在记录可关联到 virtual 方法声明的成员调用点，并保留接收者静态类型、方法签名、caller 和源码行。适配器在当前报告可见的继承树中收集可能的非纯 virtual override，输出 medium-confidence `calls` 候选；有多个 override 时全部保留并记录 `clang-virtual-call-ambiguous`，不静默选择一个目标。该结果不证明运行时对象类型或真实派发目标；跨翻译单元层次、模板实例化、宏和复杂别名仍未完成。



## 9. Clang 编译器证据导入

对具备 `compile_commands.json` 的 C++ 项目，可先运行：

```bash
npm run dev -- cpp-semantic /path/to/repository src/main.cpp
npm run dev -- semantic /path/to/repository
```

第二步会自动读取 `.legacy-modernization/evidence/ast/cpp-clang-semantic.json`，将 Clang 确认的类继承和成员声明关系叠加到 SemanticGraph，并在 Coverage Ledger 的 `semanticGraph.externalEvidence["cpp-clang-semantic.json"]` 中记录已覆盖翻译单元及问题。

该适配层只使用 Clang 报告中可验证的声明信息；现在会增加 virtual 调用点及其可能 override 集合。多个候选同时保留；缺少唯一静态接收者类型、方法签名或可见 override 时记录 unresolved。报告在 `virtualCalls` 中保存调用点，在 SemanticGraph 覆盖统计中记录 `virtualCalls`、`virtualCallCandidateEdges` 和 `unresolvedVirtualCalls`。候选集合不是运行时派发结果。一个 Clang 报告可以同时包含多个翻译单元的声明与调用点，适配器会在报告范围内聚合基类/override 关系；但宏条件、模板实例化、多个编译变体、跨报告 ODR/重复定义与运行时对象类型仍需单独分析。Clang 报告当前仍不强制绑定 Git revision，因此不能代替索引新鲜度核验。

## 10. 模块导入绑定与跨文件调用解析

AST 对 JavaScript / TypeScript ES Module 保留模块绑定，而不只保存模块路径：

- import：named、default、namespace，以及 alias。
- export：本地 named/default export、export-from 的 named alias、export star 和 export namespace。
- 解析时沿直接导入和 re-export 链追踪公开符号；没有导出的私有实现不会因名称相同而被绑定。
- 同一公开名称存在多个定义时保留 ambiguous 与候选目标，不静默挑选 overload。
- 文件节点保存导出表，导入关系保存绑定元数据；分片缓存合并后再执行关系解析。AST extractor 与 EntityGraph builder fingerprint 已同步升级，旧缓存会重建相应 AST / graph 产物。

当前 JS / TS 强解析范围是仓库 inventory 中可解析的相对路径 ES Module。Python 支持仓库根目录下的直接模块路径：`from app.utils import normalize as clean`、`import app.utils as util` 和 `from app.utils import *`；也支持具有 `__init__.py` 包上下文的相对模块导入，如 `from .utils import normalize` 与 `from ..common import shared`。顶层显式命名 `from ... import ...` 会作为模块再导出关系参与跨文件解析，包括 `__init__.py` 中的别名导出；导出可见性遵守字面量 `__all__`，未声明时取公开顶层符号，显式命名导入仍可访问源模块中的下划线顶层符号。`from . import name` 因其目标可能是包属性或子模块而保持 unresolved；star-import 再导出、动态计算的 `__all__`、namespace package、`sys.path` 和已安装第三方包尚未解析。其他语言如 Java、Go、C# 等仍缺少同等的 imported/local/exported 绑定合同；已有同名启发式继续保持 inferred，不升级为 resolved。JS/TS 的 bare package specifier、`tsconfig` path mapping、条件导出、CommonJS `require` 与运行时 `import()` 也尚未实现。

## 11. Resolver 来源、版本与置信度

SemanticGraph 的每条边都会保留 resolver.id、resolver.version、resolver.strategy、resolution 和 confidence；有源码或外部 artifact 定位时同时保留 path / line / artifact / revision。统一默认策略覆盖 Tree-sitter、SCIP、Clang、LSP、静态模式、构建清单、跨仓库、COBOL、JCL 和 OpenTelemetry runtime。SCIP / Clang adapter 也会在原始适配结果中保留 resolver 及候选目标。

EntityGraph 的 import / call / containment 关系同样记录 resolver 来源；C/C++ 函数指针、callback 和 COBOL 动态 CALL 继续使用可注入或专用 resolver ID。歧义目标保留候选集合；unresolved / ambiguous review issue 统一为 low confidence。observed 仅用于 OpenTelemetry runtime evidence；Tree-sitter / pattern / static dynamic resolution 不会被提升为 runtime fact。
## 12. JCL PROC 调用解析

SemanticGraph 在解析各 JCL / PROC 文件前，会先对当前仓库 inventory 中可安全读取的 .jcl、.proc 和 .prc 文件建立 PROC 定义索引。调用点支持显式 EXEC PROC=NAME 和常见的裸 EXEC procname 形式：

- 只有仓库内恰好存在一个同名 PROC 定义时，才建立 job -> PROC 的 high-confidence invokes 关系；PROC 文件中的 EXEC PROC 也会继续连接到下一层唯一 PROC，因此可查询 JOB -> PROC -> nested PROC -> PGM；关系使用 jcl-proc-resolution@1.0.0，并保留定义文件位置。
- PROC 文件内部的 EXEC PGM=... 继续形成 PROC -> program 关系，因此可以查询 JOB -> PROC -> PGM 的静态链。
- 仓库内没有定义时记录 jcl-proc-not-found unresolved（可能来自外部 PROCLIB）；定义重复时记录 ambiguous-jcl-proc 并列出候选路径，不静默选择。调用点传入 PROC 参数覆盖时，额外记录 jcl-proc-parameter-override unresolved，说明参数尚未传播到 PROC 内部步骤。
- 这里的唯一性只针对当前扫描到的仓库文件，不代表 JES 搜索顺序、系统 PROCLIB、PROC override、SET 符号覆盖和运行时调度结果。

当前不递归展开 PROC 参数覆盖、嵌套外部 PROCLIB、条件执行、JCL 转换器和调度产品日历，也不推断跨系统调度链。此项仍为 Partial，需用真实企业 JCL 作业库验证。
## 13. 多前端关系质量对照 fixture

执行 npm run evaluate:frontends 会对共享 golden 调用关系分别运行 Tree-sitter AST 关系、SCIP JSON adapter 和 Clang AST adapter，并输出每个前端的 precision / recall / F1、unresolved 数及进程内耗时/RSS 增量。相同 fixture 也由顶层测试覆盖，CI push 会执行该脚本。

当前 fixture 是 adapter contract fixture：Tree-sitter AST、SCIP JSON 与 Clang 报告作为确定性输入，关系目标统一到方法叶名称后再对照。它不启动真实 Tree-sitter parser、SCIP indexer 或 Clang compiler，也不验证完整符号身份、真实解析召回、编译变体或大型仓库性能。fixture 的 F1=1 只说明这些 adapter 在该输入契约上的映射一致，不能推导为项目整体准确率。F-03 仍为 Partial，后续需要真实源码、真实索引和多翻译单元构建产物的端到端语料。