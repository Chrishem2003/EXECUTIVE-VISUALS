# Batch 164 — Multi-format Graphic Campaign Pack

## Outcome

Graphic Studio now turns one approved composition brief and one active project Brand Kit into a five-canvas campaign delivery pack.

## Included formats

| Canvas | Dimensions | Typical placement |
|---|---:|---|
| Square | 1080 × 1080 | Social feed |
| Portrait | 1080 × 1350 | Portrait feed |
| Story | 1080 × 1920 | Stories and vertical placements |
| Landscape | 1920 × 1080 | Web and landscape creative |
| Video thumbnail | 1280 × 720 | Video covers and thumbnails |

## Workflow

1. Open Create → Graphic Studio.
2. Select the design layout and enter one headline, supporting copy, eyebrow, CTA and optional quote attribution.
3. Select the active project's brand kit.
4. Choose **Download five-format SVG pack (.zip)**.
5. Receive five editable SVG canvases and a JSON manifest describing dimensions, format identifiers and per-format accessibility warnings.

## Implementation

- Deterministic SVG composition reuses the same validated Graphic Composer.
- Every canvas is independently composed at its native dimensions; the tool does not stretch a single raster image.
- The ZIP writer uses UTF-8 filenames, stored (uncompressed) entries, CRC32 checksums and a central directory.
- Archive paths reject traversal, absolute paths, duplicate names and unsupported characters.
- Limits: 20 files, 4 MiB per file, 12 MiB uncompressed content and 240-byte filenames.
- The manifest records the generation timestamp, brand name, layout, formats, dimensions and quality warnings.
- No AI provider call, paid credits, server upload or production mutation is involved.

## Boundaries

This is an editable vector delivery pack, not a fully automated social publishing integration. It does not upload to channels, schedule posts, certify platform-safe zones, or guarantee that each layout is a final approved design. Editors should inspect each SVG and resolve any contrast warnings before publishing.
