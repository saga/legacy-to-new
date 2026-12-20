# 大型遗留系统操作手册

## 1. 目标

用于几十万至百万级文件、多个仓库、主机交易和批处理系统。原则是覆盖率优先、证据分层、按业务边界切片和自底向上汇总。不能把整仓源码直接交给模型，也不能把采样结果称为完整架构图。

## 2. 当前可执行入口

```bash
npm run dev -- shard /path/to/repository
```

工具自动创建工作区并运行有限清点、分片 AST、EntityGraph、统一 CodeEvidenceGraph、有界语义候选队列、Coverage Ledger 和跨片导入合并。可选的 `semantic` 命令导入外部规范证据和静态候选关系。

默认清点上限 100,000 个文件、目录深度 24；每片最多 500 个源码文件，并发 4。可调上限：文件数 1–1,000,000、深度 1–64、分片大小 1–2,000、并发 1–8。单文件最多 5 MiB。

达到上限、解析失败、语法不支持、排除目录和大文件都必须进入覆盖记录。未知不等于不存在。

## 3. 分片策略

优先按可部署单元、业务能力、交易 / 作业族、数据归属和集成边界切片。不要只按行数平均切分。分片应记录稳定 ID、源码版本、路径边界、文件哈希、解析器版本、输出哈希、负责人、依赖和覆盖率。

工具根据清单 / 模块目录分组，再用 SHA-256 路径前缀拆分超大分组。源码输入哈希或解析器指纹变化时重新解析 AST；产物哈希校验失败时丢弃损坏缓存。全仓库文件清单变化只使受影响解析环境的 EntityGraph 重新计算，未变化 shard 的 AST 可复用。合并时重新构建全局实体图并统计跨片导入。完成 shard 后生成统一 `coverage-ledger.json`，逐文件记录 parsed/syntax_error/parser_error/not_analyzed/unparsed_source/not_ast_source 状态及图关系解析状态；semantic 命令执行后补充 SemanticGraph 覆盖数。

可通过 `npm run dev -- coverage <repo>` 输出覆盖率摘要，添加 `--files` 展开逐文件状态。`unparsed_source` 表示已识别但无可用 AST parser 的源码；`not_ast_source` 表示文档/配置等非源码，不应把两者合并。该账本用于暴露未解析和未支持范围，不会把 not_ast_source 当成解析完成，也不会将语法或推断边计为 resolved。

## 4. 证据层次

区分：
- 文件清点和路径清单；
- Tree-sitter AST、语法调用点和导入；
- 同文件唯一且词法作用域兼容的调用绑定（resolved）、直接导入文件的唯一名称候选（inferred）、多候选（ambiguous）和未绑定（unresolved）；
- 编译器 / LSP 解析后的定义与引用；
- 构建清单、数据库结构、记录布局、作业和队列；
- 经批准并脱敏的运行时轨迹；
- 人工确认的业务规则和所有权。

低层语法关系不得被描述为编译器已解析的调用关系；静态字面量也不能证明真实运行时数据流。

## 5. 主机系统重点

COBOL 分析必须考虑程序入口、CALL / PERFORM、COPY / REPLACING、数据级别、PIC / USAGE、打包小数、REDEFINES、88 条件名、DB2、CICS、MQ、VSAM、文件状态、事务提交 / 回滚和重启语义。

JCL 分析必须考虑 JOB / EXEC / DD、PROC 展开、符号参数、DISP、COND、IF/THEN/ELSE、调度日历、前后置关系、重跑和检查点。

当前内置 COBOL/JCL 检查器是正则候选提取，不是完整语言前端。不会展开 COPY、解析动态 CALL、求值业务条件、解释 EBCDIC / packed decimal 或展开调度器语义。结果必须由熟悉主机系统的人员核验。清点阶段已识别 BMS / CSD / DDL / DCL / PSB / DBD / 汇编 / 调度器等主机文件类型；C++ inventory 还识别 `.cxx/.hh/.hxx/.ipp/.tpp/.inl/.cppm/.ixx` 和大写 `.C/.H`；由于 Tree-sitter 语法包不含主机语言，分片结果通过 `coverage.unparsedSourceFiles` 记录未纳入 AST 的源码，主机仓库需额外执行 `semantic`。

## 6. 覆盖与质量门禁

每个仓库、模块、分片、语言、数据存储和接口都要有覆盖台账。记录纳入 / 排除路径、供应商 / 生成代码、超大文件、解析错误、未解析依赖和证据缺口。

如关键模块缺失、清点被截断、高风险依赖未解析、业务规则未获负责人确认，就只能形成调查试点，不得批准完整迁移路线图。

## 7. 试点与扩展

选一个边界清楚、负责人明确、可观测且有测试条件的代表性模块。先固定源码版本、工具链和基线，再建立特征测试、可逆故障注入和新旧同输入对照。试点通过独立复核后，才能按依赖波次扩展。

每一波都需要版本固定、责任人、契约测试、数据副作用对照、回滚条件和新的人工审批。

## 8. 容量基准工具

项目提供可重复生成的 TypeScript 合成仓库基准。它用于量化 scanner、AST shard、全局 EntityGraph 重建、缓存复用和峰值 RSS；不能用它替代真实 COBOL/JCL 语料或模型端到端成本测试。

在项目根目录执行：

```bash
npm run benchmark:large-repo -- --loc=100000
npm run benchmark:large-repo -- --loc=500000
npm run benchmark:large-repo -- --loc=1000000
```

可调整 `--files`、`--shard-size` 和 `--concurrency`。默认会运行一次冷缓存分析和一次缓存回放，输出 JSON 指标后删除临时仓库；传入 `--keep` 会保留生成的合成源码和工作区，便于进一步分析。

GitHub Actions 还提供手动 workflow：进入 Actions → Large Repository Capacity Benchmark → Run workflow，选择 100k / 500k / 1M LOC 和分片参数。运行完成后从 Artifacts 下载 JSON 报告。该工作流固定使用 GitHub-hosted Ubuntu runner，并在报告中记录 commit、OS、架构和 Node 版本；不同时间的结果仍应注意 runner 硬件规格可能变化。

输出包括扫描/分析耗时、文件数、源码字节数、分片数、AST symbols/imports/calls、EntityGraph nodes/relations、缓存命中以及 RSS / heap。基准结果必须与 Node.js 版本、机器 CPU / RAM、存储介质、参数和 commit SHA 一起保存，才可比较。

**解释限制：** 合成 TypeScript 结果只代表该语法与图密度下的工具链开销；它不覆盖 C++ 编译数据库解析、COBOL COPY/JCL 作业语义、Business Function Provider 请求、Advisor 调用、人工证据补充或真实仓库脏数据。不要根据 synthetic benchmark 直接推算百万行遗留主机系统的完整处理成本。

## 9. 当前能力边界

分片器已实现稳定 ID、输入 / 输出哈希、检查点、增量重算、AST 合并和跨片相对导入关系。编译器 / LSP 索引、运行时血缘、完整多仓库图、完整主机语义分析、业务规则复核、基线执行、受控转换和独立验证尚未实现。

本手册描述的是使用现有工具的安全方法，不表示上述禁用能力已经自动化。
