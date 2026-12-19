# 研究与参考资料库

本目录保存用于设计遗留系统现代化工作流的研究与工程参考资料。这里是从原始资料库中选取的项目子集，不代表完整镜像。

**快照日期：** 2026-12-19  
**归档文档：** 45 份 Markdown 文件，正文和 front matter 保持原文，便于核对来源。

## 主要现代化研究

- [Blitzy：企业级代码理解与 AI 驱动的遗留系统现代化](./legacy-modernization/Blitzy-企业级代码现代化分析.md)：产品与技术分析、现代化流程、代码智能、多智能体执行、验证和实施路线图。

## Anthropic 工程资料

- [Claude Code auto mode](./anthropic/engineering/claude-code-auto-mode.md)
- [Components of agent memory](./anthropic/engineering/components-of-agent-memory.md)
- [Demystifying evals for AI agents](./anthropic/engineering/demystifying-evals-for-ai-agents.md)
- [Harness design for long-running apps](./anthropic/engineering/harness-design-long-running-apps.md)
- [How we contain Claude](./anthropic/engineering/how-we-contain-claude.md)
- [Managed agents](./anthropic/engineering/managed-agents.md)
- [Migrating an API to Rust](./anthropic/engineering/migrating-api-to-rust.md)
- [Redesigning source control](./anthropic/engineering/redesigning-source-control.md)

## Anthropic 研究资料

- [AI assistance and coding skills](./anthropic/research/AI-assistance-coding-skills.md)
- [Claude Code expertise](./anthropic/research/claude-code-expertise.md)
- [Finding logic bugs](./anthropic/research/finding-logic-bugs.md)
- [Formal verification](./anthropic/research/formal-verification.md)
- [Measuring agent autonomy](./anthropic/research/measuring-agent-autonomy.md)

## Claude 文章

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

## Claude 指南与操作手册

- [Code Modernization Playbook — 索引](./claude/guides/the-code-modernization-playbook/index.md)
- [Modernize or get left behind](./claude/guides/the-code-modernization-playbook/modernize-or-get-left-behind.md)
- [The rise of code modernization](./claude/guides/the-code-modernization-playbook/the-rise-of-code-modernization.md)
- [Three trends blocking digital transformation](./claude/guides/the-code-modernization-playbook/three-trends-blocking-digital-transformation.md)
- [Enterprise guide to securing coding agents](./claude/guides/enterprise-guide-to-securing-coding-agents.md)
- [The AI-native SDLC playbook](./claude/guides/the-ai-native-sdlc-playbook.md)

## common-agent-lib 实现参考

这些文件来自 saga/common-agent-lib 快照，用于参考 Copilot SDK 和腾讯 Agent SDK 适配器设计。

- [common-agent-lib 概览](./common-agent-lib/README.md)
- [AI Agent 通用模式](./common-agent-lib/PATTERNS.md)
- [架构设计](./common-agent-lib/architecture-design.md)
- [Copilot Agent Runtime](./common-agent-lib/copilot-agent-runtime.md)
- [CodeBuddy Agent Runtime](./common-agent-lib/codebuddy-agent-runtime.md)
- [CodeBuddy SDK 兼容性说明](./common-agent-lib/codebuddy-sdk-compatibility.md)
- [上下文组装设计](./common-agent-lib/context-assembly-design.md)
- [saga 仓库模式（2026-10）](./common-agent-lib/patterns-from-saga-repos-2026-10.md)

## 来源与版本

| 来源 | 快照版本 | 原始位置 |
|---|---|---|
| devweekly/devweekly.github.io | 323f60fe7a244171dc069d871510fc7efaab1ace | temp/Blitzy-企业级代码现代化分析.md 和 temp/claude/ 下的部分文件 |
| saga/common-agent-lib | 785ba8076d20634d07309e97298af913c589acf0 | README.md、PATTERNS.md、架构设计、运行时说明和部分 docs / packages 文件 |

原始归档中的 Claude / Anthropic 索引共报告 425 份 Markdown 正文文件；本仓库只收录与代码现代化、编码代理、工程实践、评估、安全和两个 SDK 运行时最相关的 45 份。复制文件保留原始 front matter 和来源 URL。需要确认最新行为时，应回到来源页面核验。

## 其他官方资料

见 [external-references.md](./external-references.md)。这些链接指向在线官方文档和代码仓库，不是本地快照；实施前应核对具体版本。
