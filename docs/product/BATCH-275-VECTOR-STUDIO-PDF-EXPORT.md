# Batch 275 — Vector Studio PDF export

## Delivered

- Adds an explicit Export PDF action alongside existing SVG and PNG exports.
- Uses the browser's native print pipeline so the user can select Save as PDF without adding a third-party PDF dependency.
- Adds print isolation that hides editor chrome, layer/inspector panels and navigation while preserving the vector SVG artboard.
- Retains the document's selected artboard proportions, SVG text, fills, strokes and vector geometry in the print output.
- Restores the editor after the browser fires the `afterprint` event.
- Adds UI-contract regression coverage for the PDF action and print isolation.

## Behavior

The Export PDF action opens the browser print dialog. The user selects **Save as PDF** in the destination control. The resulting PDF is produced by the browser print engine; the editor does not claim to download a PDF automatically.

## Safety

Client-side UI and deterministic tests only. No server routes, private storage writes, database changes, migrations, credentials, provider calls, paid services, deployments or production changes.
