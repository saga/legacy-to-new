---
name: system-mapping
description: 从源码和已批准证据建立模块拓扑、依赖、数据流和业务旅程地图。
metadata:
  kind: capability
---

# 系统映射

1. 以 `discovery.json`、`ast.json` 和 `code-evidence-graph.json` 为基础，不重复扫描或让模型重新生成语法事实。
2. 识别可执行入口、作业、消息处理器、API、UI、持久化边界和外部集成。
3. 从导入 / AST 关系推导模块依赖，明确未解析引用和动态分派。
4. 将端到端旅程连接入口、应用服务、领域逻辑、数据对象和外部系统，并为每段提供路径 / 行号。
5. 大仓库按部署单元、业务能力、交易 / 作业族或数据归属切分。
6. 分层呈现源码导入、编译器 / LSP、契约、数据读写、作业顺序、配置 / 全局状态和运行时观察。
7. 按文件 / 程序 → 模块 → 子系统 → 系统自底向上汇总，保留稳定 ID 和底层证据链接。
8. 独立质疑缺失调用方、隐式写入、动态分派、共享数据、重试和跨片依赖。
9. 分别报告 complete / partial / unavailable 覆盖；图表 HTML 只是视图，JSON 才是事实来源。
10. 生成 HTML 时必须转义所有仓库派生内容，防止 XSS。

输出 TOPOLOGY.json、可选 TOPOLOGY.html 和 DATA_OBJECTS.md。没有运行时证据时，不得声称掌握生产拓扑。
