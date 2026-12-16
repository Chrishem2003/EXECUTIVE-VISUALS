# Batch 421 — Vector Studio artboard alignment

## Alignment controls

The selected layer can be aligned against the active artboard using six explicit operations:

- Left and right edges.
- Horizontal center.
- Top and bottom edges.
- Vertical center.

Each operation changes only the selected layer's relevant coordinate. It preserves layer dimensions and appearance, returns a new validated document, and leaves the source document unchanged. Alignment changes use the normal editor commit path, so they participate in undo/redo and project-scoped browser draft recovery.

## Validation

The model rejects unknown alignment values and missing layer IDs. Geometry is revalidated through the existing vector-document schema before the updated document is returned.

## Safety boundary

This batch changes only client-side vector editing behavior. It does not run migrations, activate storage, deploy services, invoke generation providers, charge customers, or provision paid infrastructure. Project saves continue through the existing authenticated private Neon workflow-asset path.

## Verification

The pull request requires the repository's full exact-head quality, billing, financial-intelligence, PostgreSQL and workflow integration checks before it can be considered ready for merge.