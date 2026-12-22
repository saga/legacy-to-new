# 第三方组件许可说明

## tree-sitter-cpp

- 版本：0.23.4
- 来源：https://github.com/tree-sitter/tree-sitter-cpp
- 许可：MIT
- 版权：Copyright (c) 2014 Max Brunsfeld 及项目贡献者

## tree-sitter-c

- 版本：0.24.x（由 tree-sitter-cpp 0.23.4 的依赖范围解析）
- 来源：https://github.com/tree-sitter/tree-sitter-c
- 许可：MIT
- 版权：Copyright (c) 2014 Max Brunsfeld 及项目贡献者

两项 grammar 均在构建时从 npm 固定版本安装，C++ WASM 使用项目锁定的 Tree-sitter CLI 重新构建。对应 MIT 许可文本随上游 npm 包提供。

## Anthropic Claude Code Modernization 上游参考镜像

- 本地路径：`docs/reference/claude-plugins-official/code-modernization/`
- 上游仓库：https://github.com/anthropics/claude-plugins-official
- 上游路径：`plugins/code-modernization/`
- 固定上游提交：`c9308d8f85c0dd11919e9c9620743e5246980241`
- 许可：Apache License 2.0；原始许可文本随镜像保存在该目录的 `LICENSE`。
- 镜像清单：该目录的 `MIRROR-METADATA.md` 记录快照日期、文件数及大型文件分片还原方法。

这是随仓库保存的上游参考快照，不是产品运行时依赖。修改或重新分发该镜像时，必须继续遵守 Apache-2.0 的许可文本保留、修改文件标识和归属声明要求。项目自己的分析、设计与实现应放在镜像目录之外。

## common-agent-lib 内部参考资料

- 本地路径：`docs/reference/common-agent-lib/markdown-business-logic/`
- 来源仓库与固定提交见该目录的 `SOURCE.md`。
- 该目录保存内部设计参考文档；当前项目实现位于 `src/business-logic/`，没有安装原 package 或建立运行时依赖。


## SCIP JSON 与 Clang AST 互操作

- 本项目只读取 `scip print --json` 的公开 JSON 输出，不复制 SCIP 源码，也不引入 SCIP Protobuf 运行时依赖。
- Clang 语义关系适配只读取项目自身 `cpp-semantic` 命令生成的 AST 摘要，不复制 Clang 或 LLVM 实现。
- 用户如需生成 SCIP 文件，应自行安装并运行相应语言的 SCIP indexer；相关第三方工具按其各自发行许可管理。本仓库不分发这些工具。
