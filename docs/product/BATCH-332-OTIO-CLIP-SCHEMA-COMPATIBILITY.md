# Batch 332 — OpenTimelineIO Clip schema compatibility

## User-facing export profiles

Series Producer now offers two OTIO export actions:

- **Export latest OTIO (Clip.2)** — the current OpenTimelineIO Clip schema with a named active media-reference key and a media-reference map.
- **Export legacy OTIO (Clip.1)** — the older single-media-reference Clip schema for older OTIO readers and integrations.

Both exports retain the same season timeline, frame-accurate shot ranges, stable shot IDs, private project/series/season metadata, offline MissingReference placeholders and picture/audio/captions/overlays lanes.

## Compatibility basis

The current OpenTimelineIO serialized schema documents Clip.2 with `active_media_reference_key` and `media_references`. The OpenTimelineIO release notes explain that Clip.2 adds multiple media-reference support and that Clip.1 remains available as a downgrade for older library versions.

The current Premiere desktop release notes list OTIO import/export support; DaVinci Resolve documents OTIO timeline import/export. Actual sequence settings and feature translation can still vary by editor version, so the export profiles do not claim effect, transition or media-link equivalence.

## Verification

- Default export is Clip.2 and includes `active_media_reference_key: DEFAULT_MEDIA` plus a `media_references.DEFAULT_MEDIA` MissingReference.
- Legacy export is Clip.1 and includes the single `media_reference` field.
- Unsupported schema options fail closed.
- Existing season assembly timing, shot identity and offline-media safety checks remain unchanged.

## Safety

No source media URLs, local paths or private credentials are introduced. Both profiles remain offline editorial plans; they do not generate, render, copy, submit, reserve credits or publish media.

## References

- OpenTimelineIO serialized schema: https://opentimelineio.readthedocs.io/en/latest/tutorials/otio-serialized-schema.html
- OpenTimelineIO Clip.2 release notes and Clip.1 downgrade guidance: https://github.com/AcademySoftwareFoundation/OpenTimelineIO/releases
- Adobe Premiere desktop release notes: https://helpx.adobe.com/premiere/desktop/whats-new/release-notes.html
- DaVinci Resolve OTIO import/export guide: https://documents.blackmagicdesign.com/SupportNotes/DaVinci_Resolve_18.5_New_Features_Guide.pdf
