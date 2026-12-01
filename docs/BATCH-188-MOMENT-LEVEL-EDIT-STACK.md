# Batch 188 — Moment-level editorial effect stack

## Delivered

Executive Visuals can now apply non-destructive video treatments to selected moments inside a source clip, rather than only grading the entire clip.

### Timeline editor
- The video clip inspector includes a moment-edit stack.
- Editors choose clip-local start/end seconds and brightness, contrast, saturation and sharpen settings.
- Up to 24 moment layers can be stacked per clip, including overlapping ranges.
- Layers are listed in stack order and can be removed independently.
- Each add/remove operation is undoable and persists through the existing timeline save/recovery path.
- The playhead preview evaluates the active moment layers and updates the program monitor as the playhead moves.

### Render pipeline
- The existing cloud FFmpeg renderer compiles moment layers into numeric, bounded filter expressions.
- Each filter is enabled only during its clip-local `between(t,start,end)` window.
- Clip-wide effects remain supported and execute before the selected-moment stack.
- Overlapping moment layers compose in declared order.
- The original source asset is never modified.
- User text is never interpolated into FFmpeg expressions.
- The compiler limits each clip to 24 layers and each time window to finite, ordered, bounded clip-local seconds.

### Verification
- Unit tests cover empty effects, existing clip-wide effects, safe numeric bounds, overlapping moment layers, malformed windows and the 24-layer ceiling.
- Preview tests verify that moment effects activate only inside their selected windows.
- An FFmpeg integration test renders an actual test clip and samples frames before, inside and after the edited moment to prove the treatment does not leak outside its range.

## Scope and safety

This batch adds a real timeline effect stack and selected-moment render path. It does not claim AI person replacement, location replacement, camera-angle reconstruction or generative brush inpainting are implemented. Those require explicit provider capability adapters, source/segment validation, preflight cost estimates, approval and immutable versioned outputs.

No provider calls, generation, credit reservations, billing changes, migrations, paid infrastructure or production deployments are activated by this feature.
