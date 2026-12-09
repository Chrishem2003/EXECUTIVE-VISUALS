# Batch 209 — Full-stream FFmpeg output readability gate

## Why this exists

FFprobe metadata checks do not prove that a complete generated file can be decoded. The Aleph 2.0 publication gate now combines the existing owner/project-scoped FFprobe checks with a bounded FFmpeg full-stream decode of the private output.

## Behavior

- Re-resolves the output by private asset ID under the claimed owner and project.
- Reuses the existing private storage origin allowlist, bounded streaming download and byte ceiling.
- Runs the worker-scoped `FFMPEG_PATH` executable with `-xerror` and `-err_detect explode`, mapping the required video stream and any audio streams to a null sink. `FFPROBE_PATH` and `FFMPEG_PATH` are both passed from the worker environment.
- Applies a hard timeout and bounded diagnostic buffer; temporary media files are removed in a finally block. Cleanup failure itself fails QA closed rather than silently accepting a potentially retained private file.
- Treats missing decoder capability or any decode error as a failed QA check. It never fabricates a pass.
- Retains a bounded set of sanitized warning lines, warning count and stderr SHA-256 in the deterministic QA evidence. Private temporary paths are redacted.
- Records unknown metadata checks explicitly. Unknown source audio-stream count is not treated as proof that audio preservation passed.

## QA evidence

The technical QA evidence includes FFprobe duration, dimensions, frame rate, frame count and audio-stream checks plus an `outputReadable` FFmpeg decode result. The evidence digest includes the decode outcome and bounded diagnostics.

This is technical media-integrity QA, not semantic review of the generated content. Human/content approval remains a separate product workflow.

## Validation

```sh
node --test server/tests/runway-source-asset-resolver.test.mjs
node --test server/tests/neon-aleph2-transformation-dependencies.test.mjs
node --test server/tests/neon-staging-provider-adapters.test.mjs
node --test server/tests/neon-staging-worker-process.test.mjs
node --test server/tests/neon-video-transformation-worker.test.mjs
node --test server/tests/cloud-video-transformation-executor.test.mjs
```

Exact-head CI is required before treating this batch as verified. A unit-test pass does not substitute for disposable PostgreSQL/private-storage integration or a separately owner-approved staging provider acceptance run.

## Safety

No provider requests, private object writes, live database changes, migrations, secrets changes, billing mutations, Render changes, deployments or production changes. All remote execution gates remain default-off.


## Worker-entrypoint composition gate

The dedicated Neon worker consumes the provider registry's default `transformationDependencies` bundle. Before creating the runtime or starting any queue worker, it executes bounded `ffprobe -version` and `ffmpeg -version` checks, then requires the full adapter preflight and actual-cost methods, private input/output/cleanup methods, visual QA, and separate job/submission authorization callbacks. Missing media executables, aliased authorization callbacks and incomplete bundles fail startup closed.
