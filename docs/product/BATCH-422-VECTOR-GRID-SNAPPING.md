# Batch 422 — Vector Studio grid snapping

The selected vector layer can be snapped to an 8 px artboard grid from the inspector. The model operation validates the document, selected layer and grid size; it adjusts only the x/y position, preserves dimensions and appearance, and returns a new immutable document. It uses the standard editor commit path, so undo/redo and project-local draft recovery remain consistent.

Grid size is validated between 1 and 256 px by the reusable model operation. The UI exposes the default 8 px action to provide predictable alignment for common social and brand layouts.

This batch changes client-side vector editing only. It does not activate storage, apply migrations, invoke providers, charge customers, deploy services or provision paid infrastructure.

Verification: model tests cover coordinate rounding, preserved dimensions, source immutability, invalid grid sizes and missing layers. UI contract coverage verifies the inspector action and status message. Exact-head CI remains required.