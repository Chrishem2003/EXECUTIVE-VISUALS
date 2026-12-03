# Batch 162 — Graphic Studio and brand-aware vector production

## Delivered

Adds a dedicated Graphic Studio workspace to the main Executive Visuals navigation. It reuses the active project Brand Kit and provides four editable design layouts:
- Product advertisement
- Video thumbnail
- Quote card
- Announcement poster

Supported canvases:
- Square 1080 × 1080
- Portrait 1080 × 1350
- Story 1080 × 1920
- Landscape 1920 × 1080
- Video thumbnail 1280 × 720

## Production workflow

1. Set the project's Brand Kit in Campaign Factory.
2. Open Create → Graphic Studio.
3. Choose a layout and output canvas.
4. Enter the headline, supporting copy, campaign label, call to action and optional quote attribution.
5. Compose the vector design and inspect the live preview.
6. Review text and accent contrast warnings.
7. Export an editable SVG or raster PNG, or download the five-format SVG campaign ZIP with a JSON manifest (Batch 164).

The vector composer is deterministic and local. It does not call a paid AI provider or consume generation credits. SVG output is editable in compatible vector design tools; PNG export uses the browser's native canvas image conversion.

## Quality and security

- Validates six-digit hexadecimal brand colors.
- Escapes user-provided copy before embedding it in SVG.
- Limits headline, supporting copy, CTA, eyebrow and attribution lengths.
- Supports only explicit layout and canvas identifiers.
- Computes WCAG contrast ratios for text/background and accent/background combinations.
- Flags text contrast below 4.5:1 and graphical accent contrast below 3:1.
- Flags headline copy that exceeds the four-line composition limit.
- No external image URL, script, font import or provider-supplied SVG is embedded.

## Campaign pack extension (Batch 164)

The same brief can be exported as five independently composed native-size SVG canvases (square, portrait, story, landscape and video thumbnail) in a bounded, validated ZIP archive with a machine-readable manifest. The archive is editable and local; it is not a publishing integration.

## Boundaries

This batch provides local vector composition and file export. It does not yet save generated graphics as private cloud assets, provide a freeform layer editor, support uploaded product photos or logos as placed layers, or deliver full print preflight (bleed, CMYK and embedded font packaging). Those require separate implementation and verification.

## Tests

- `server/tests/graphic-composer.test.mjs`: canvas variants, SVG output, XML escaping, contrast checks, invalid inputs and payload bounds.
- `server/tests/graphic-studio-workspace.test.mjs`: navigation, brand kit binding, preview, SVG export and PNG export wiring.
