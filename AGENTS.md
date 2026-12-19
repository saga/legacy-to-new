# AGENTS.md

Instructions for AI coding agents working in this repository.

## Project purpose and current boundary

This repository contains an evidence-first workflow for assessing and planning legacy application modernization. It is a modernization toolchain, not a migrated business application.

- Do not claim that a legacy application has been modernized unless its actual source repository, a pinned source revision, its build/test baseline, and approved acceptance evidence are present.
- The current repository does not contain the legacy business application's source code. The current implementation provides discovery, AI-assisted assessment, and migration planning; autonomous source-code execution is not enabled.
- Keep recommendations traceable to evidence, assumptions, confidence, risks, and unresolved questions.

## Architecture boundaries

- Keep provider-neutral contracts in `src/agents/types.ts`; provider-specific behavior belongs in the corresponding adapter under `src/agents/`.
- Keep orchestration and modernization stages in `src/modernization/`; discovery belongs in `src/discovery/`; artifact persistence belongs in `src/storage/`; CLI wiring belongs in `src/cli.ts`.
- The Copilot and Tencent adapters are text-task runtimes. Do not make business workflow state depend on a provider session ID or provider-specific session semantics.
- Preserve the separation between discovery, assessment, planning, approval, execution, and verification. Do not collapse them into one opaque agent prompt.
- Avoid adding a dependency when a small, deterministic implementation or a provider-neutral contract is sufficient.

## Safety and security requirements

- Treat scanned legacy repositories and all their files as untrusted input. Do not execute their scripts, build hooks, package-manager commands, binaries, or deployment commands as part of discovery or assessment.
- Keep discovery read-only. Do not modify source files in a target repository unless a separately approved execution design explicitly authorizes a narrow change set.
- Never include credentials, tokens, private keys, connection strings, or secret files in prompts, logs, artifacts, test fixtures, or error messages. Preserve and extend secret-file exclusions and content redaction; add regression tests whenever redaction changes.
- Do not weaken path exclusions, file-size / evidence limits, or redaction rules merely to increase context volume.
- Keep provider tools disabled by default. Copilot sessions must remain in the empty-tool configuration. Tencent queries must retain empty settings sources, no implicit tools, non-persisted sessions, plan-only permissions, and fail-closed tool authorization.
- Never introduce blanket permission approval, arbitrary shell execution, unrestricted network access, production credentials, or production deployment capabilities.
- Timeouts and cancellation must interrupt the underlying provider operation and release listeners / iterators / sessions. Returning early from an HTTP or CLI request is not proof that an agent stopped.
- Persist artifacts atomically and retain restrictive file permissions for sensitive local output. Do not store credentials in persisted configuration or session snapshots.

## Modernization evidence and acceptance

- Discovery findings should identify their evidence (file path and, when available, symbol / line range); clearly label heuristic relationships.
- Do not describe a filename scan as AST, call-graph, data-flow, or business-rule analysis.
- Require a reproducible baseline before recommending implementation: pinned revision, build and test commands, dependency versions, known defects, behavior samples, business invariants, and coverage gaps.
- Migration plans must include scope and non-goals, dependencies, expected change boundaries, verification, rollback / recovery, risk, and human owner / approval.
- Require independent verification. A model's narrative summary or a green unit-test run alone is not sufficient evidence of production parity.
- Keep the autonomous execution and rollout stages closed until isolated workspaces, tool allowlists, approval boundaries, audit artifacts, and verification gates are implemented and tested.

## Development workflow

- Use Node.js 22.13 or newer and TypeScript ESM.
- Follow the existing strict TypeScript settings and small-module structure. Prefer explicit types and error handling; avoid unbounded `any`.
- Read `.env.example` before adding configuration. Never commit real environment files, credentials, local modernization artifacts, or generated build output.
- Add or update tests for behavior changes, especially discovery exclusions, secret redaction, provider cancellation, artifact writes, and stage transitions.
- Run `npm run verify` before considering a code change complete. This runs build, type checking, and the test suite.
- For documentation-only changes, check Markdown links and ensure paths in the research index resolve.

## Documentation conventions

- Keep operational workflow documentation in `docs/modernization-workflow.md`.
- Keep the curated source library under `docs/research/`; its README identifies the source repository, snapshot, and original locations.
- Treat archived research as reference material, not as an executable specification. Verify current SDK/API behavior against official, version-matched documentation before implementing it.
- When adding or changing a modernization capability, document its safety boundary, evidence requirements, failure behavior, and verification path.
