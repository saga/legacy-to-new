# Upstream mirror metadata

This directory preserves the upstream Claude Code Modernization plugin as a source reference.

- Upstream repository: https://github.com/anthropics/claude-plugins-official
- Upstream path: `plugins/code-modernization/`
- Upstream commit: `c9308d8f85c0dd11919e9c9620743e5246980241`
- Upstream subtree: `804909eb3901c6afc8bd71d8c53c154ba316d6a3`
- License: Apache License 2.0 (see [LICENSE](LICENSE))
- Snapshot date: 2026-12-18 (UTC)

The original source subtree contains 111 files and 19 directories. All text files, source files, scripts, tests, images, animations, HTML assets, and the original license are mirrored under this directory.

**Large-file transport note:** the original `assets/vendor/mermaid.min.js` is 3,572,520 characters and exceeded the GitHub connector's single-blob input limit. To preserve its contents without truncation, it is stored byte-for-byte as four ordered UTF-8 fragments under `assets/vendor/mermaid.min.js.parts/`. Reconstruct the original file by concatenating the fragments in lexical order:

```sh
cat assets/vendor/mermaid.min.js.parts/part-* > assets/vendor/mermaid.min.js
```

After reconstruction, the upstream directory layout is identical. The split is an archival transport adaptation only; the four fragments contain the complete original minified bundle.

The upstream files in this subtree are preserved as-is. Project-specific analysis and implementation decisions belong in `skills/`, `templates/`, and the main workflow documentation, not in edited copies of the upstream reference files.
