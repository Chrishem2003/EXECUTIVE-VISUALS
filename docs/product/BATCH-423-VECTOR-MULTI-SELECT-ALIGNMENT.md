# Batch 423 — multi-selection and group alignment

Vector Studio supports additive layer selection from the Layers panel using Shift, Ctrl or Command-click. The inspector identifies the primary layer and shows how many layers are selected. Alignment commands move the selected layers as a single bounding group, preserving each layer's dimensions and relative spacing. This avoids the common mistake of aligning every selected object independently and destroying the layout.

The model validates a non-empty unique selection of existing layers, computes the union bounds, applies one shared offset, and returns a validated immutable document. Invalid IDs, duplicate IDs and unsupported alignment values fail closed. Dragging any selected member moves the entire selected set together with one shared pointer delta. The model validates the movement and preserves all relative offsets; unsupported coordinate ranges are rejected without partial mutation.

Deletion applies to the selected set. Undo/redo, project switching, import and load keep selection state bounded to the current document.

No migrations, deployments, provider spending, customer charges or paid infrastructure are involved. Exact-head CI and review are required before merge.