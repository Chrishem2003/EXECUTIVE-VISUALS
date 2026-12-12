# Batch 320 — Production Intelligence: Scene Analytics

## Purpose

Turn FFmpeg scene-cut timestamps already collected by the private media-probe workflow into structured, source-relative shot intelligence that can be consumed by review, storyboard and timeline experiences.

## Implemented

- Converts detected scene-cut timestamps into deterministic shot intervals.
- Sorts and deduplicates timestamps, ignores out-of-range cuts, and coalesces cuts closer than the configured minimum scene interval.
- Bounds scene output to a maximum of 2,000 segments by default.
- Computes average, median, P95, shortest and longest shot durations.
- Counts short shots and identifies contiguous rapid-cut sequences as review context, not as a quality verdict.
- Produces a representative midpoint frame timestamp for each scene, with a separate cap on suggested frame times.
- Adds scene intelligence to the existing media quality report without changing the existing report schema version.
- Extends the media-signal verification command to include the media-quality tests.

## Safety and evidence boundaries

- Scene intervals are derived from FFmpeg's heuristic scene-cut detector. They are not semantic scene understanding.
- The engine does not claim to recognize characters, products, props, locations, actions, emotions or narrative beats.
- Shot-rhythm indicators are descriptive and advisory. They do not mark fast editing as good or bad.
- Representative frame times are suggestions only; they do not create or publish media assets.
- Existing private asset authorization, probe jobs and human review requirements remain unchanged.
- No provider requests, AI inference, credit reservations, production migrations, paid services or production deployment are introduced.

## Verification

- `npm run verify:media-signals` now runs both media-signal-analysis and media-quality test suites.
- The full GitHub Quality workflow and typecheck/build checks must pass before this batch is considered merge-ready.
