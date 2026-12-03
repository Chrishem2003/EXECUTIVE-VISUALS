# Batch 328 — Reviewed Campaign-to-Production Handoff

## Purpose

Move approved channel-specific campaign drafts into independently editable production timelines, while preserving creative intent, evidence and review obligations.

## Included

- Requires an existing channel-aware campaign variant plan and an explicit saved human-review decision.
- Groups channels sharing the same aspect ratio into the minimum number of independent timeline masters.
- Creates format-specific 9:16, 4:5 and 16:9 timelines through the existing campaign format compiler.
- Each production timeline carries the applicable channel drafts: hook, primary copy, CTA, placement, evidence note, required disclosures and prohibited-claim reminders.
- Persists a source-timeline production manifest with stable child timeline IDs.
- Tracks pending/created format timelines and supports safe resume after partial API failures.
- Source fingerprint prevents resuming a handoff after the underlying source timeline or reviewed campaign brief has changed; metadata-only manifest updates do not invalidate it.
- Local and cloud timeline persistence supported.
- New focused core tests and editor integration checks are part of the Quality workflow.

## Safety and execution boundaries

The handoff creates editable timeline masters only. It does not automatically crop, reframe, generate video, render exports, clear usage rights or publish ads. Each output timeline remains subject to its own framing, rights, quality and delivery review. No provider calls or credits are used.

No migrations, paid infrastructure or production deployment.
