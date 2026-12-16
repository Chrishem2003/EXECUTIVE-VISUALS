# Batch 420 — Vector Studio productivity and bounded raster export

## Editor improvements

- Duplicate the selected layer with a new unique ID and a small positional offset; the original document remains immutable.
- Add keyboard editing: Cmd/Ctrl+Z undo, Cmd/Ctrl+Shift+Z and Cmd/Ctrl+Y redo, Cmd/Ctrl+D duplicate, Delete/Backspace remove, and arrow-key nudging.
- Shift+arrow nudges by ten document units; regular arrows move one unit.
- Keyboard shortcuts are ignored while editing text, numeric inputs, selects or contenteditable controls.
- Preserve existing layer validation, document history and project-local draft recovery.

## Export safety

- Bound PNG rasterization to 16 megapixels to avoid unbounded canvas allocation and browser-memory spikes.
- Continue to allow SVG export for full-resolution artwork above the PNG pixel ceiling.
- Add model and UI contract tests for duplicate-layer immutability, keyboard behavior and raster limits.

## Safety

No production migrations, deployment, paid infrastructure or provider generation. Project saves continue to use authenticated private Neon workflow asset routes.
