# Batch 188 — Non-destructive moment editing and stacked effects

## Delivered

The editorial timeline now has a practical, non-destructive moment-editing workflow for operations that can be executed safely by the existing FFmpeg renderer.

### Moment selection
- Adds an explicit **Split at playhead** action for the selected video clip.
- Rejects playheads outside the selected clip or exactly on its boundaries.
- Uses the timeline's rational frame rate and existing speed-aware source-range split logic.
- Selects the newly created segment so the editor can apply a local treatment immediately.
- Preserves the original private media asset; no source file is rewritten.

### Stacked effect layers
- Adds six named, reusable looks: Warm film, Cool cinema, Monochrome, Soft highlight, Clean detail and Night scene.
- Supports up to 12 independently enabled layers on each video clip.
- Supports layer reordering, enable/disable and removal.
- Keeps the existing brightness, contrast, saturation, denoise and sharpen controls compatible with old timelines.
- Saves effect-layer changes through the existing timeline revision, undo and recovery path.
- Applies layers during final FFmpeg rendering using bounded numeric filters only. No user-supplied strings enter filter expressions.
- Rejects malformed, duplicate, unsupported or out-of-range layer metadata rather than silently ignoring it.

### Rendering behavior
- Color and denoise filters are compiled in deterministic layer order before scale.
- Sharpen filters are compiled after scale in deterministic layer order.
- Disabled layers do not affect output.
- Existing timelines without a layer stack retain their original rendering behavior.

## Verification added

- `server/tests/timeline-effect-stack.test.mjs`: preset creation, validation, append, toggle, reorder, remove and layer-count limits.
- `server/tests/timeline-clip-effects.test.mjs`: filter ordering, legacy compatibility, disabled layers, injection resistance and invalid-stack rejection.
- Added the new effect-stack suite to `npm run verify:timeline`.

## Important capability boundary

This batch implements real local, non-destructive moment-level treatments and the editor interaction for splitting selected footage. It does **not** claim that the six generative AI operations in Higgsfield Editing Room (person replacement, angle change, location replacement, camera movement generation, relighting or brush/mask edits) are now available.

The existing transformation submit endpoint still fails closed because a verified transformation worker/adapter, visual QA evidence, durable checkpoints, private derivative ingestion and cost/consent gates are not yet connected end-to-end. Batch 189 should wire that execution path using the existing provider catalog and durable video worker rather than activating an unverified endpoint.

## Safety

No provider requests, credits, paid infrastructure, database migrations, production deployment or live storage changes are made by this batch. Existing source assets remain immutable. Cloud persistence uses the existing timeline save and revision mechanisms.
