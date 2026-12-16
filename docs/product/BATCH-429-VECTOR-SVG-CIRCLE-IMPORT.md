# Batch 429 — SVG circle import and coordinate validation

The safe editable SVG importer now accepts native circle elements and maps them to editable ellipse layers while preserving center, radius, fill, stroke, stroke width and opacity. SVG viewBox dimensions must match the editor artboard coordinate system; unsupported scaling is rejected instead of silently distorting artwork. Regression coverage includes circle geometry, style, and scaled-viewBox rejection.

No migrations, provider calls, billing changes, production deployment, paid infrastructure or customer data are involved. Stacked on Batch 427; exact-head CI and review are required before merge.