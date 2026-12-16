# Batch 448 — durable Neon workflow node parity

## Objective

Close the first deterministic workflow-node parity gaps without re-enabling the legacy SQLite executor or claiming that all provider/media families are ready.

## Implemented

- Deterministic `branch` nodes support truthy/falsy, equals/not-equals, contains, greater-than and less-than operators. Only the selected true/false output port is populated.
- `export` nodes resolve the asset from the claimed job/run owner and project, verify object size/type/SHA-256 against private storage, and return a scoped asset reference. Integrity failures quarantine the asset when the durable asset repository supports quarantine.
- The durable node capability map now inventories the legacy workflow node families and gives every unsupported family an explicit fail-closed reason code.
- A parity test compares the legacy executor's direct node-kind cases with the durable capability inventory, so new legacy node kinds cannot silently go untracked.
- The new node parity suite is included in full product verification.

## Still intentionally blocked

The following families remain unavailable in the Neon worker until their governed adapters and evidence/settlement paths are implemented: LLM prompt/analyze, voice transcription/translation/caption/isolation/dubbing aliases, soundtrack replacement, frame/audio extraction, transcode/compress, audio cleanup/mastering, denoise/color/resize/interpolation/upscale, quality checks and timeline rendering.

These are not silently sent to SQLite. The Neon executor continues to return explicit blocked errors before any provider or media side effect.

## Release and safety

- No SQLite workflow fallback was re-enabled.
- No workflow dispatch or provider spend gate was opened.
- No hosted migration, data copy, staging restart/redeploy or production change was performed.
- The full #953 cutover remains open until every node family and lifecycle dependency is implemented, exact-head PostgreSQL acceptance passes, and the canonical staging acceptance is separately approved.
## Conditional execution safety

- The durable worker inspects each dependency edge against the branch node's recorded `selectedBranch` and the exact connected `true`/`false` output port.
- A node connected to an unselected branch output is checkpointed as `skipped` without being claimed as running or invoking its adapter.
- Skipped state propagates through downstream descendants, preventing provider/media work deeper in the inactive path.
- A selected path still executes normally. Missing outputs from non-skipped dependencies remain a blocked workflow error; they are not treated as a branch skip.
- Worker acceptance tests exercise both the inactive video/audio path and the selected path, including descendant propagation.
