# @saga/codebuddy-agent-runtime

Reusable TypeScript runtime adapter for the Tencent CodeBuddy Agent SDK used by WorkBuddy / CodeBuddy environments.

> The official CodeBuddy Agent SDK is currently documented as Preview. This package isolates the integration so SDK changes are handled in one place; pin and test the version used by each application.

## What it provides

- A stable application-facing `CodeBuddyAgentRuntime.run()` entry point for one-shot text or structured-output tasks.
- Explicit system/user prompt composition.
- Safe defaults for application tasks: no implicit host settings/Skills/MCP, no ordinary tools, no persisted session unless requested.
- JSON Schema output via the SDK's `StructuredOutput` mechanism, including the 0.3.310 CLI `data` wrapper and normalization of the `structured_output` result.
- Timeout and `AbortSignal` handling that begins before async query initialization, races each stream read against cancellation, and requests iterator cleanup plus SDK interruption without falsely claiming the CLI has stopped.
- Normalized per-turn usage, session ID callbacks, message/event hooks.
- An injectable query factory, so tests can run without a CodeBuddy installation or login.
- Model-aware context-window option discovery and explicit per-call overrides, guarded by `supportedLengths` and `maxInputTokens`.

It does **not** implement book translation, Task/Reviewer roles, application databases, HTTP APIs, provider routing, or business authorization.

## Install

```bash
npm install @saga/codebuddy-agent-runtime
```

The package depends on `@tencent-ai/agent-sdk`. The host must have a supported CodeBuddy CLI/runtime and valid local login or configured credentials.

## Text task

```ts
import { CodeBuddyAgentRuntime } from '@saga/codebuddy-agent-runtime';

const runtime = new CodeBuddyAgentRuntime();
const result = await runtime.run({
  model: process.env.CODEBUDDY_MODEL,
  systemPrompt: 'Translate accurately. Do not execute tools.',
  prompt: 'Translate this paragraph into Simplified Chinese: ...',
  timeoutMs: 60_000,
  onEvent: (event) => {
    // Forward bounded/redacted metadata to your application trace.
  },
});

console.log(result.text);
console.log(result.usage);
```

## Resuming a query session

The runtime supports continuation of a known CodeBuddy query session without taking ownership of the application's workflow state:

```ts
const next = await runtime.run({
  prompt: 'Continue the investigation using the prior session context.',
  resumeSessionId: persistedSessionId,
  // A resume request explicitly opts into session persistence.
  // Keep your own mapping between this SDK session and the business execution.
});
```

`resumeSessionId` is forwarded to the SDK's `resume` option and enables `persistSession` by default. Explicitly disabling persistence while requesting resume is rejected. This is only SDK-session continuation: the host still owns durable run status, checkpoints, authorization, retries and idempotency. For a different model/runtime or a context-window override, start a compatible session/task instead; this adapter currently rejects combining `resumeSessionId` and `contextWindow` because that interaction has not been validated against the pinned SDK version.

## Structured output

```ts
const result = await runtime.run({
  systemPrompt: 'Extract entities from the supplied text.',
  prompt: 'Source text: ...',
  schema: {
    type: 'object',
    properties: {
      entities: { type: 'array', items: { type: 'string' } },
    },
    required: ['entities'],
    additionalProperties: false,
  },
  timeoutMs: 120_000,
});

if (!result.structuredOutput || typeof result.structuredOutput !== 'object') {
  throw new Error('Missing structured result');
}
// Still validate against your application's runtime schema before changing business state.
```

The adapter sends the caller's schema wrapped in `{ data: <schema> }` to the SDK 0.3.310 CLI and removes that layer from captured/text-fallback output before returning it. Your application keeps validating against the original schema; a schema that itself declares `data` is left untouched.

## Context-window tiers

The default is unchanged: omit `contextWindow` and the runtime uses the model's configured default tier. A model only exposes a selector when its metadata declares at least two distinct `contextWindow.supportedLengths`, every tier is an integer within `maxInputTokens`, and the physical cap is known. For example:

```ts
const modelContextWindow = {
  maxInputTokens: 1_000_000,
  contextWindow: { supportedLengths: [300_000, 1_000_000], defaultLength: 300_000 },
};

const option = buildCodeBuddyContextWindowOption(modelContextWindow);
// options: [{ value: '300000', name: '300K' }, { value: '1000000', name: '1M' }]
const result = await runtime.run({
  prompt: 'Analyze this document',
  contextWindowModel: modelContextWindow,
  contextWindow: 1_000_000, // explicit session/task override only
});
```

The tier values are token counts, not compaction thresholds. `maxInputTokens` remains the physical model limit. If `defaultLength` is absent or invalid, the smallest supported tier is used as the selector's initial value. CodeBuddy's current TypeScript `query()` API does not expose a `contextWindow` parameter, so an explicit choice is applied through an isolated temporary project `.codebuddy/settings.json` seed. The temporary directory is removed after the invocation; only the current project's `.codebuddy/models.json` is copied into it with mode `0600` so model IDs and context tiers still resolve. Host/user settings, project settings, Skills and MCP config are not copied or loaded. Leaving `contextWindow` unset does not create the temporary workspace.

## Per-task reasoning profile

The caller may pass `thinking`, `effort`, `model` and `fallbackModel` independently for translation, accuracy review, style review, analysis or other tasks. Do not reuse one mutable provider configuration across unrelated workflows unless that coupling is intentional.

## Important boundaries

- SDK output and schema-constrained generation are not a replacement for application-side Zod/JSON Schema validation.
- Setting `persistSession: true` or loading `settingSources` changes persistence/configuration semantics; use those deliberately. `persistSession` controls the SDK invocation's persistence behavior; it does not by itself implement a durable workflow, a resume API, checkpoints, or business execution recovery. The host must persist the session/run association and implement recovery explicitly.
- Tool access defaults to none for ordinary text tasks and allows only `StructuredOutput` for schema tasks. This package is not a sandbox. Do not grant filesystem, shell, MCP or arbitrary tool access just because the model requests it.
- Timeout/abort requests interruption but cannot guarantee that every CLI/runtime version stops immediately. The deadline includes an asynchronous query factory; late handles are interrupted when they appear, and late stream events no longer invoke application callbacks after timeout. Application-level job state must distinguish requested cancellation from confirmed completion.
- Do not silently switch to a remote provider if local execution fails; fallback is a business/privacy policy and should be explicit.
- Trace callbacks are for operational observability; the host must redact and size-bound events before persistence. They are not regulatory audit evidence.

## Version note

This package uses `@tencent-ai/agent-sdk` `^0.3.310`, matching the current `vocal-saga/literature-service` integration. Version 0.3.310's StructuredOutput registration requires a `data` wrapper while execute validates the original schema, so the adapter applies that compatibility layer rather than downgrading the SDK. Because the upstream SDK is preview and has both the stable `query()` path and unstable v2 Session APIs, this package currently wraps `query()`; high-throughput pooled sessions and project/run orchestration remain application-owned until the Session contract stabilizes.

Before changing this boundary or upgrading the SDK, read [CodeBuddy / WorkBuddy SDK Compatibility Notes](../../docs/codebuddy-sdk-compatibility.md). In particular, `fallbackModel` was observed in `query()` options but absent from V2 `SessionOptions` in versions `0.3.274`, `0.3.276` and `0.3.282`; do not treat successful compilation or shared field names as proof that an option is forwarded by both APIs.
