# Batch 425 — Vector Studio group duplication

Duplicate now applies to the full active selection. The immutable model validates the source IDs and new unique IDs, then appends copies in the requested selection order with one consistent 16-unit offset. Relative positions, dimensions, text, fills and other supported shape attributes are preserved. The new copies become the active selection so they can be moved, aligned, nudged or deleted as a group. Missing source IDs, duplicate selections and colliding generated IDs fail closed.

No provider calls, migrations, billing changes, production deployments, paid infrastructure or customer data are involved. Stacked on Batch 424; exact-head CI and review required before merge.