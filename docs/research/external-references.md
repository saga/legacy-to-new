# External Primary References

The following official documentation and repositories are referenced by the modernization research. They are intentionally recorded as links rather than copied in full; consult the live sources for current product behavior and version-specific API details.

## Claude Code and Anthropic

- [Claude Code documentation](https://code.claude.com/docs/en/overview)
- [Claude Code: large codebases](https://code.claude.com/docs/en/large-codebases)
- [Claude Code: sub-agents](https://code.claude.com/docs/en/sub-agents)
- [Claude Code: skills](https://code.claude.com/docs/en/skills)
- [Claude Code: hooks](https://code.claude.com/docs/en/hooks)
- [Claude Code: MCP](https://code.claude.com/docs/en/mcp)
- [Anthropic Code Modernization Playbook (PDF)](https://resources.anthropic.com/hubfs/Code%20Modernization%20Playbook.pdf)
- [Anthropic Code Modernization solution](https://claude.com/solutions/code-modernization)
- [AI code migration](https://claude.com/resources/articles/ai-code-migration)
- [Effective context engineering for AI agents](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents)
- [Official Claude Code migration kit](https://github.com/anthropics/code-migration-kit-with-claude-code)
- [Official code-modernization plugin](https://github.com/anthropics/claude-plugins-official/tree/main/plugins/code-modernization)

## OpenAI

- [Codex code modernization cookbook](https://developers.openai.com/cookbook/examples/codex/code_modernization)
- [Harness engineering](https://openai.com/index/harness-engineering/)

## Microsoft and AWS

- [Agentic software engineering for large-scale code migration and language modernization](https://commandline.microsoft.com/agentic-software-engineering-large-scale-code-migration-language-modernization-spec-driven-development/)
- [Reimagining mainframe applications with AWS Transform and Claude Code](https://aws.amazon.com/blogs/migration-and-modernization/reimagining-mainframe-applications-with-aws-transform-and-claude-code/)

## Use and attribution notes

- The archived research and guides in `README.md` preserve their original front matter and provenance where available.
- These external links can change, move, or describe newer SDK versions than the ones pinned in this repository.
- Before changing runtime behavior, compare official documentation with the dependency versions in `package.json` and add a regression test for the exact behavior relied upon.
