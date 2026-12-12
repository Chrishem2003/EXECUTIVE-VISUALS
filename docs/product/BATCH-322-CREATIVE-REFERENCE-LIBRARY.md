# Batch 322 — Creative Reference Library Board

## Purpose

Give editors a persistent, explicit place to organize approved visual references and attach them to individual timeline shots.

## User experience

- The timeline workspace includes a Creative Reference Library panel.
- Editors can choose an existing accessible image or video asset, label it, select a role, and add continuity notes.
- Supported roles: character, product, wardrobe, location, prop, style and brand.
- Saved references are stored in the timeline's existing metadata document and therefore travel with saved timeline revisions.
- Editors can assign a saved reference to the selected shot.
- Removing a reference also removes its assignments from all shots in that timeline.

## Safety and scope

- Existing source assets are reused; no duplicate media upload or storage bucket is created.
- Cloud mode only offers visual assets from the selected project.
- Each timeline is limited to 100 references and each shot to 20 assignments.
- Labels and notes are bounded; duplicate asset-role pairs are rejected.
- Reference assignments are explicit editorial metadata. They do not claim face recognition, object recognition, semantic matching, or automatic continuity enforcement.
- No external model calls, provider jobs, credit deductions, migrations, paid infrastructure, or production deployment are introduced.
