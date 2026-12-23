# Architecture documentation

## Visual diagrams

以下 HTML/SVG 是历史可视化快照，保留用于查看当时的布局和执行过程，不再作为当前产物边界或持久化图模型的权威说明。

- [当前架构与组件边界（Markdown）](./legacy-to-new-current-architecture.md) — 当前代码和数据流的权威说明。
- **[Current implementation architecture（历史 HTML/SVG）](./legacy-to-new-current-architecture.html)** — 2026-12-21 的可视化快照；当前关系图持久化边界以 ADR-0020 为准。
- **[Execution sequences（历史 HTML/SVG）](./legacy-to-new-sequence-diagrams.html)** — 2026-12-21 的时序快照；对应 Markdown 已标注历史状态。
- **[Detailed architecture deep dives（历史 HTML/SVG）](./legacy-to-new-detailed-architecture.html)** — 实现级历史视图，尚未按 ADR-0020 重新生成。

## Detailed implementation notes

- [CLI and agent execution sequence details](./legacy-to-new-sequence-diagrams.md)
- [ADR-0020：统一代码证据图是唯一持久化关系图](../adr/0020-single-persisted-code-evidence-graph.md)
- [Diagram Design installation and authoring conventions](./diagram-design.md)

当前 Markdown 架构说明和 ADR 是事实来源；HTML/SVG 仅作为历史视觉参考。
