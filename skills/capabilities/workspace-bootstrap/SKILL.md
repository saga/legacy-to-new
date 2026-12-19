---
name: workspace-bootstrap
description: 创建私有、带版本的现代化工作区及其决策和证据目录。
metadata:
  kind: capability
---

# 工作区初始化

在目标仓库下创建 .legacy-modernization/，作为一次现代化工作的控制面。

## 控制文件

- context.json：目标路径、源码边界、现代化意图、预检 / 基线状态和工作流版本。
- tasks.json：工作流任务图、依赖、启用状态、检查项、证据和时间戳。
- INTENT.md：业务问题、期望结果、约束、非目标和首选路径。
- PREFLIGHT.md：范围、环境、工具链、源码版本、历史尝试、负责人和禁止操作。
- entities.json：初始为空的版本化实体关系图。
- agent-routing.json：模型档位和角色路由。

## 目录

创建 baseline、inventory / AST / topology / rules / build / tests / verification / security、业务规则分片、等价验证、日志、缓存和临时目录。

所有路径和写入都必须限制在工作区内，拒绝符号链接，文件采用原子写入和受限权限。工作区必须被 Git 忽略，不得保存凭据、原始生产数据或完整源码快照。

初始化不复制源码树，也不执行构建、测试或安装。源码保持只读。
