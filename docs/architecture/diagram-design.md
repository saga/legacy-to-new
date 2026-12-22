# Diagram Design in legacy-to-new

This repository's architecture diagrams use the upstream **diagram-design** skill by cathrynlavery.

## Install the complete skill locally

Run from the repository root:

```bash
npx skills add https://github.com/cathrynlavery/diagram-design --skill diagram-design
```

Keep the complete installed skill directory, including `SKILL.md`, `references/`, `assets/`, and `scripts/`. Do not copy only the skill prompt: its import extractors, validators, and exporters are part of the workflow.

## Project diagram conventions

- Output: self-contained HTML with inline SVG; no Mermaid renderer as the final visual deliverable.
- Current project diagrams use the upstream default editorial skin, explicitly selected for this project.
- Chinese labels use Noto Sans SC; Latin labels use Geist; technical metadata uses Geist Mono.
- Architecture diagrams distinguish implemented, optional, and not-yet-enabled paths. Never depict a disabled workflow as implemented.
- Sequence diagrams are split by execution scenario and stay within the upstream sequence complexity budget.
- Preserve the source Markdown as the textual explanation and link to the HTML deliverable.

## Current deliverables

- [Current architecture](./legacy-to-new-current-architecture.html)
- [Execution sequences](./legacy-to-new-sequence-diagrams.html)

## Validation

From the installed skill directory, run:

```bash
python3 scripts/self_check.py <diagram.html>
python3 scripts/verify_geometry.py <diagram.html>
python3 scripts/export_png.py <diagram.html> /tmp/diagram-preview.png 1
```

The preview is for review only; do not commit it as an export unless explicitly requested.
