---
name: entity-graph
description: 从文件清单和 AST 建立带来源、置信度和未解析边的确定性关系图。
metadata:
  kind: capability
---

# 实体与关系图

使用确定性代码构建有向关系图。

- 节点包含仓库文件、AST 声明、外部包和未解析引用。
- 关系包括 contains、imports、depends_on 和 calls。
- AST 证据尽可能保留源码路径与行号。
- 使用稳定 ID 和别名索引；不能只因短名称相同就合并符号。
- 相对导入无法定位时保留未解析节点，不猜测目标。
- 每个节点和关系都保留来源与置信度。
- 语义实体和领域概念必须放在独立增强层，不得覆盖 AST 事实。
- 输出统一 `code-evidence-graph.json`；仅分片模式在 `shards/<id>/entities.json` 保留 EntityGraph 内部缓存，根目录不写 `entities.json`。
