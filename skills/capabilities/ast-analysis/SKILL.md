---
name: ast-analysis
description: 在调用模型前使用本地 Tree-sitter 语法包解析源码。
metadata:
  kind: capability
---

# 静态 AST 分析

在本地解析源码语法，不运行目标应用。

- 使用官方 web-tree-sitter WASM 绑定和 tree-sitter-wasm 预编译语法包。
- 在支持的语言上使用维护中的 tags.scm 查询提取声明和语法调用点；TypeScript / TSX 使用附加标准查询。
- 从语法树中识别导入节点，再提取模块字面量。
- 缺少语法包、查询或扩展名支持时，必须明确记录，不得伪装成解析成功。
- 清点阶段识别的 COBOL、JCL / PROC / PRC、BMS、CSD、DDL、DCL、PSB、DBD、汇编、调度器等主机源码目前没有对应 WASM 语法包；分片结果必须在 `portfolio.json` 的 `coverage.unparsedSourceFiles` 记录数量与扩展名，CLI 必须提示改用 `semantic`。不得把 0 个 AST 分片表述为仓库没有源码。
- 记录声明、导入、语法调用点、行号、解析器、语法错误和解析失败。
- Tree-sitter 是语法级证据，不具备编译器级类型和名称解析能力。
- 普通模式上限为 2,000 个 AST 候选文件；大仓库通过 shard 分片执行，每片默认最多 500 个源码文件。
- 分片执行器已实现稳定分片 ID、文件哈希、解析器指纹、检查点、缓存校验、增量重算和确定性合并。
- 抽样或截断必须记录候选数、已分析数、成功解析数和未覆盖数；未解析不等于不存在。
- 解析结果写入 ast.json，并保留路径与行号来源。

禁止将语法调用点标记为已解析的真实调用目标。
