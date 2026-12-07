# Batch 428 — SVG circle support and coordinate validation

Extend the safe editable SVG importer with native circle ingestion, mapped to the editor's ellipse layer while preserving center, radius, fill, stroke and opacity. Also require the SVG viewBox origin and dimensions to match the artboard coordinate space. Unsupported scaling is rejected instead of silently shifting or resizing artwork. Existing SVG and JSON import behavior is retained.

No provider calls, migrations, billing changes, production deployment, paid infrastructure or customer data are involved. Stacked on Batch 427; exact-head CI and review required before merge.