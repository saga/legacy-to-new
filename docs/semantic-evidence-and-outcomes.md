# 语义证据与现代化结果度量

## 1. 两层图的职责

`entities.json` 是由 Tree-sitter 和文件清单生成的确定性图。calls 关系会保留语法调用点，并进行有限的保守绑定：同文件且词法作用域兼容的唯一符号目标标记 resolved；直接导入文件中的唯一名称匹配标记 inferred；多目标标记 ambiguous 并保留候选 ID；其余为 unresolved。该过程不是完整语言服务器或编译器语义分析。

`semantic-graph.json` 是独立证据叠加层。每条边保留证据来源、位置、版本和置信度，不会覆盖原始 AST 图。两层图还会合并为 `code-evidence-graph.json`，作为统一查询视图；它保留原始来源，不取代原始图。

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

当前 Tree-sitter 语法包不包含 COBOL / JCL / BMS / DDL 等主机语言，AST 分片覆盖为 0 时，`shards/portfolio.json` 的 `coverage.unparsedSourceFiles` 会记录未解析源码数量与扩展名；主机仓库应执行 `semantic` 获取静态线索。

COBOL 静态数据层现在会建立 01/02–49/77/78/88 声明层级，并对同一源码文件中唯一可绑定的简单 `MOVE`、`COMPUTE`、`ADD`、`SUBTRACT`、`MULTIPLY`、`DIVIDE` 与简单 IF/EVALUATE 条件生成字段读写和 `data_flow` 候选。每条边保留操作行；置信度不高于 medium；操作数无声明或有重名时记录 unresolved。该能力不处理 COPY 展开、COPY REPLACING、qualified name/alias、REDEFINES 存储重叠、OCCURS DEPENDING ON、复杂表达式/多行续接、跨段落别名、CALL 参数/返回值和跨程序字段传播。它是同文件语法候选，不是 runtime lineage 或完整程序切片。

COBOL 规则候选置信度较低，必须结合 Copybook、完整数据布局、事务边界和负责人复核，不能直接认定为业务规则。

## 5. 运行时证据

轨迹只能来自获批的测试或试点负载，且应脱敏。记录采集时间段、采样策略、仪表化范围和缺失点。不得导入凭据、用户身份、生产载荷或敏感 SQL 值。

## 6. 现代化结果度量

使用 `modernization-outcome-analysis` Skill 对比固定版本的旧系统基线和新系统独立验证结果。缺少可比基线时，相关指标必须标记为“无法判断”，不能用零代替。

分别度量行为等价、架构质量、安全质量、性能、可靠性、交付成本和业务结果。P0/P1 行为回归、数据完整性问题和严重安全问题是硬门槛，不允许被其他指标的改善抵消。

当前已增加版本固定的行为运行记录导入和 JSON 哈希差异比较（baseline import / compare），但仍不是自动执行旧/新程序的 harness。它不会采集数据库、文件、消息和外部副作用，也不会自动测量性能或生成行为等价结论。
