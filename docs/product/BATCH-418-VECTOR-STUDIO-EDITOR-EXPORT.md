# Batch 418 — Vector Studio editor and private project export

## Scope

Introduces a first-class Vector Studio workspace for editable graphic assets and brand artwork.

## Editor capabilities

- Square, landscape and portrait artboards.
- Editable rectangle, ellipse, line and text layers.
- Layer selection, z-order, delete, numeric position/dimension controls, fill/stroke, opacity and text styling.
- Pointer drag positioning on the SVG artboard.
- Undo/redo history and browser-local draft recovery.
- SVG source export and PNG raster export.
- JSON vector-document import and project asset-ID reload.
- Lazy-loaded navigation entry under Create; responsive editor layout.

## Private project persistence

- Save editable documents through the existing authenticated Neon workflow asset upload routes.
- Store a schema-versioned `application/json` vector document in the selected project.
- Use the server's create-only signed upload URL and complete-upload checksum verification; reloads validate the returned SHA-256, byte size, JSON schema and project scope.
- Require an active project and current edit permission.
- Reload only through the project-scoped signed-download route.
- Limit document imports/downloads to 1 MiB and 100 layers.
- The editor reports the existing storage readiness gate honestly; no local fallback is represented as a cloud save.

## Safety

- Vector model accepts only a fixed set of SVG primitives and attributes.
- Colors, fonts, geometry, opacity, layer IDs and text are bounded and validated.
- SVG text/title/IDs are XML-escaped; scripts, event handlers, external references and arbitrary markup are not supported.
- Download URLs must be HTTPS, redirects are rejected, and bytes are bounded before parsing.
- No production storage activation, migrations, provider spending or deployment.

## Verification

Focused tests cover the document model, geometry and layer operations, safe SVG serialization, private asset upload/download, checksum metadata, abort cleanup and workspace integration. Full product CI must pass on the exact PR head.
