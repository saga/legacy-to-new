# Research and Reference Library

This directory contains the research and engineering references used to shape the legacy-modernization workflow. It is a curated project subset, not a mirror of every item in the source archive.

**Snapshot date:** 2026-12-19  
**Archived documents:** 45 Markdown files, copied without rewriting their正文 / front matter.

## Primary modernization research

- [Blitzy：企业级代码理解与 AI 驱动的遗留系统现代化](./legacy-modernization/Blitzy-企业级代码现代化分析.md) — product and technology analysis, modernization workflow, code intelligence, multi-agent execution, verification, and implementation roadmap.

## Anthropic engineering

- [Claude Code auto mode](./anthropic/engineering/claude-code-auto-mode.md)
- [Components of agent memory](./anthropic/engineering/components-of-agent-memory.md)
- [Demystifying evals for AI agents](./anthropic/engineering/demystifying-evals-for-ai-agents.md)
- [Harness design for long-running apps](./anthropic/engineering/harness-design-long-running-apps.md)
- [How we contain Claude](./anthropic/engineering/how-we-contain-claude.md)
- [Managed agents](./anthropic/engineering/managed-agents.md)
- [Migrating an API to Rust](./anthropic/engineering/migrating-api-to-rust.md)
- [Redesigning source control](./anthropic/engineering/redesigning-source-control.md)

## Anthropic research

- [AI assistance and coding skills](./anthropic/research/AI-assistance-coding-skills.md)
- [Claude Code expertise](./anthropic/research/claude-code-expertise.md)
- [Finding logic bugs](./anthropic/research/finding-logic-bugs.md)
- [Formal verification](./anthropic/research/formal-verification.md)
- [Measuring agent autonomy](./anthropic/research/measuring-agent-autonomy.md)

## Claude articles

- [AI code migration](./claude/articles/ai-code-migration.md)
- [Building verification loops in Claude Code with skills](./claude/articles/building-verification-loops-in-claude-code-with-skills.md)
- [Agentic coding and CI test-impact analysis at Anthropic](./claude/articles/agentic-coding-is-straining-ci-heres-how-we-scaled-test-impact-analysis-at-anthropic.md)
- [How Anthropic secures its AI-native software development lifecycle](./claude/articles/how-anthropic-secures-its-ai-native-software-development-lifecycle.md)
- [How Anthropic engineers turn ideas into AI agents](./claude/articles/how-anthropics-engineers-turn-ideas-into-ai-agents.md)
- [How Claude Code works in large codebases](./claude/articles/how-claude-code-works-in-large-codebases-best-practices-and-where-to-start.md)
- [How to prepare for AI-driven code modernization projects](./claude/articles/how-to-prepare-for-ai-driven-code-modernization-projects.md)
- [Multi-agent coordination patterns](./claude/articles/multi-agent-coordination-patterns.md)
- [Onboarding Claude Code like a new developer](./claude/articles/onboarding-claude-code-like-a-new-developer-lessons-from-17-years-of-development.md)
- [Product development in the agentic era](./claude/articles/product-development-in-the-agentic-era.md)
- [Rethinking Claude Code best practices](./claude/articles/rethinking-claude-code-best-practices.md)
- [Running an AI-native engineering org](./claude/articles/running-an-ai-native-engineering-org.md)
- [Steering Claude Code: skills, hooks, rules, subagents and more](./claude/articles/steering-claude-code-skills-hooks-rules-subagents-and-more.md)
- [Subagents in Claude Code](./claude/articles/subagents-in-claude-code.md)
- [The path to an AI-native SDLC](./claude/articles/the-path-to-an-ai-native-sdlc-where-and-how-to-start.md)
- [Using LLMs to secure source code](./claude/articles/using-llms-to-secure-source-code.md)
- [When to fold subagents into the main agent loop](./claude/articles/building-agents-when-to-fold-subagents-into-your-main-agent-loop.md)

## Claude guides and playbooks

- [Code Modernization Playbook — index](./claude/guides/the-code-modernization-playbook/index.md)
- [Modernize or get left behind](./claude/guides/the-code-modernization-playbook/modernize-or-get-left-behind.md)
- [The rise of code modernization](./claude/guides/the-code-modernization-playbook/the-rise-of-code-modernization.md)
- [Three trends blocking digital transformation](./claude/guides/the-code-modernization-playbook/three-trends-blocking-digital-transformation.md)
- [Enterprise guide to securing coding agents](./claude/guides/enterprise-guide-to-securing-coding-agents.md)
- [The AI-native SDLC playbook](./claude/guides/the-ai-native-sdlc-playbook.md)

## common-agent-lib implementation references

These documents come from the related `saga/common-agent-lib` repository and are included because the current project uses the Microsoft Copilot SDK and Tencent Agent SDK adapters.

- [common-agent-lib overview](./common-agent-lib/README.md)
- [AI Agent common patterns](./common-agent-lib/PATTERNS.md)
- [Architecture design](./common-agent-lib/architecture-design.md)
- [Copilot Agent Runtime](./common-agent-lib/copilot-agent-runtime.md)
- [CodeBuddy Agent Runtime](./common-agent-lib/codebuddy-agent-runtime.md)
- [CodeBuddy SDK compatibility notes](./common-agent-lib/codebuddy-sdk-compatibility.md)
- [Context assembly design](./common-agent-lib/context-assembly-design.md)
- [Patterns from saga repositories (2026-10)](./common-agent-lib/patterns-from-saga-repos-2026-10.md)

## Source provenance

| Source | Snapshot revision | Origin |
|---|---|---|
| `devweekly/devweekly.github.io` | `323f60fe7a244171dc069d871510fc7efaab1ace` | `temp/Blitzy-企业级代码现代化分析.md` and selected files under `temp/claude/` |
| `saga/common-agent-lib` | `785ba8076d20634d07309e97298af913c589acf0` | `README.md`, `PATTERNS.md`, `架构设计.md`, runtime READMEs, and selected files under `docs/` and `packages/` |

The original archive's Claude / Anthropic index reports 425 Markdown body files in total; this repository includes the 45 items most directly related to code modernization, coding agents, engineering practices, evaluation, security, and the two SDK runtimes. Each copied archive item retains its original front matter and source URL where present. Use the source URL in that metadata to check the canonical page and any later changes.

## Additional primary-source links

See [external-references.md](./external-references.md) for the live official documentation and implementation repositories cited by the Blitzy research. These links are pointers, not snapshots; verify current version-specific behavior before implementing against them.
