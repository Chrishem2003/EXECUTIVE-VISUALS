# Batch 426 — Vector Studio select-all and selection controls

The Layers panel now exposes Select all and Clear selection controls. Ctrl+A / Command+A selects every current layer, unless keyboard focus is inside an input, textarea, select or contenteditable field. The current selection remains the basis for group drag, group nudge, alignment, duplication and deletion. Clearing selection changes only editor state and does not mutate the document or history.

No provider calls, migrations, billing changes, production deployments, paid infrastructure or customer data are involved. Stacked on Batch 425; exact-head CI and review required before merge.