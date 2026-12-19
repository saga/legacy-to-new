---
name: system-mapping
description: Produce a source-grounded topology of modules, dependencies, entry points, data flows, and business journeys.
metadata:
  kind: capability
---

# System Mapping

## Purpose

Build a navigable model of what the system is, how it is wired, and how important business journeys cross module and data boundaries. Treat the map as a distinct evidence artifact, not a decorative diagram.

## Method

1. Start with `discovery.json`, `ast.json`, and `entities.json`. Do not re-scan the repository or ask an LLM to reproduce deterministic syntax facts.
2. Identify executable entry points, scheduled jobs, message handlers, API routes, UI entry points, persistence boundaries, external integrations, and deployment/runtime boundaries when evidence exists.
3. Derive module and package dependencies from AST/import evidence. Keep unresolved references and dynamic dispatch explicit; never turn a guessed edge into a fact.
4. Trace end-to-end journeys through entry points, application services, domain logic, data objects, and external systems. Give each journey a stable ID and identify its source file/line evidence.
5. Partition large systems into bounded map shards by deployable unit, package, business capability, transaction/job family, or data ownership. Preserve stable IDs, source revisions, path boundaries, owner, input hashes, coverage, unresolved links, and reviewer across shards. Shared data/contracts must be represented as explicit cross-cutting boundaries rather than hidden in one arbitrary shard.
6. Build separate layers for source-level imports/calls, compiler/LSP-resolved references, API/event/message contracts, data reads/writes, scheduler/job ordering, file transfers, configuration/global state, and approved runtime observations. Static syntax edges must never be presented as runtime truth.
7. Summarize bottom-up: file/program → module → subsystem/capability → system. Every higher-level statement must link to lower-level evidence; preserve both fact and inference with confidence.
8. Run an independent challenge pass for missing callers, hidden writes, dynamic dispatch/reflection, shared tables/files, retry/restart behaviour, and inter-shard dependencies. Assign each unresolved high-impact edge an owner.
9. Merge shard topology deterministically and report complete/partial/unavailable coverage separately by language, data store, interface, repository, and shard. A rendered HTML viewer is secondary to the JSON source.
7. Review generated HTML for injection/XSS risks. Escape all repository-derived labels and text; do not interpolate untrusted source strings into executable script blocks.

## Required output

- `TOPOLOGY.json`: nodes, edges, flows, evidence, confidence, unresolved links, parser coverage, and generation revision.
- `TOPOLOGY.html`: optional viewer generated from the JSON topology.
- `DATA_OBJECTS.md`: data entities, owners if known, persistence locations, lifecycle, and upstream/downstream consumers.

Every important claim must point to a repository-relative path and line range or be labelled as an assumption. Distinguish static dependency edges from semantic business-flow edges. Do not claim to have inspected runtime traffic or production topology unless evidence was supplied.
