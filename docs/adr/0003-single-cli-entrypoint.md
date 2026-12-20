# ADR-0003：统一 CLI 入口并精简 npm scripts

- 状态：已接受
- 日期：2026-12-19

## 背景

package.json 为 init、discover、assess、approve、plan、status、shard、semantic 分别创建脚本，造成重复定义和大量命令记忆成本。

## 决策

只保留五个 npm scripts：

- `dev`：开发时统一入口，参数透传到 CLI。
- `build`：TypeScript 构建；构建本身已完成类型检查，因此不另设 typecheck。
- `test`：执行自动化测试。
- `verify`：执行 build 和 test。
- `start`：运行构建后的 CLI。

所有业务命令通过同一入口执行，例如：

```bash
npm run dev -- shard /path/to/repository
npm run dev -- assess /path/to/repository
npm run dev -- approve preflight /path/to/repository
```

默认入口采用 shard，自动创建工作区并完成清点、分片 AST、EntityGraph、统一 CodeEvidenceGraph 和有界语义候选队列。`graph` 提供有界图查询；`semantic` 保留为可选证据增强步骤，并更新统一证据图。

## 不采用的方案

- 为每个 CLI 子命令继续增加 npm scripts。
- 让默认流程同时要求用户理解 init、discover、shard 的内部区别。
- 将人工审批自动并入模型生成步骤。

## 后果

用户只需记住一个开发入口和少量子命令。内部 CLI 子命令仍保持清晰，便于测试与后续演进。
