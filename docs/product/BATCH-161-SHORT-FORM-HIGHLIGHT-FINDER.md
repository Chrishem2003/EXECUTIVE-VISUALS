# Batch 161 — Short-form highlight discovery

## User workflow

The Timeline Editor's Transcript Paper Edit panel now includes a **Short-form Highlight Finder**.

1. Load a source video clip into the timeline.
2. Import or paste a timestamped SRT/WebVTT transcript.
3. Optionally run scene detection on the source clip so the sequence contains scene-change review markers.
4. Choose a 15, 30, 45 or 60 second target.
5. Request up to five non-overlapping candidate moments.
6. Inspect each candidate's source time range, dialogue excerpt, explainable editorial-fit score and supporting reasons.
7. Select a candidate to check its transcript cues, review the complete selection, and build the existing non-destructive Paper Edit track.
8. Continue editing the new track, then use the existing campaign format compiler to create portrait, square, landscape or other supported variants.

## Ranking evidence

The deterministic suggestion engine uses:
- Timestamped dialogue duration and word density.
- Explicit curiosity/hook phrases, questions and explanatory/payoff phrases.
- Concrete numbers and direct audience language.
- Existing scene-change markers that overlap the source-time window.
- Measured one-second RMS audio-energy samples from the selected source asset, when media probing has produced them. The candidate reports sample count, mean RMS dBFS, peak dBFS and difference from the source median; this is a deliberately small ranking adjustment and a waveform review cue.
- Long transcript gaps and existing filler/repeated-word flags as review penalties.

The score is an explainable editorial heuristic, not a learned engagement prediction, video-quality score, audience metric or guarantee of social performance. It does not silently remove any dialogue.

## Safety and data behavior

- No AI provider is called and no provider credit is consumed.
- Audio-energy evidence is read from FFmpeg probing of the selected source asset. If the asset has not been probed or the optional filter is unavailable, ranking transparently falls back to transcript and scene-marker evidence. RMS level is not a measure of emotion, speech quality, audience attention or virality.
- The selected candidate only checks cue boxes. A human must review the cue selection and explicitly submit the Paper Edit form.
- The Paper Edit creates a separate editable track that references the original media. The original clip is not cut, moved, overwritten or deleted.
- Existing timeline history, undo/redo and revision-safe persistence remain in force.
- Candidate count is limited to 10, input remains bounded by the transcript parser's 2 MiB / 5,000 cue limits, and target duration is limited to 10–90 seconds.

## Verification

The core suggestion engine is covered by `server/tests/transcript-paper-edit.test.mjs`, including target validation, non-overlapping ranking, explainable reasons and scene-change evidence. The normal Quality workflow runs the TypeScript build and server test suite.

## Known limitations

- The current UI uses scene-change markers already present on the selected source clip. Run scene detection first if those markers are not present.
- Transcript timestamps must use source-media time and fit inside the selected clip's source range.
- The ranking does not infer speaker emotion, visual subject tracking, external engagement analytics or semantic LLM judgments.
- Candidate selections remain dialogue-cue based. They do not yet create an independently reframed 9:16 timeline variant automatically; use the existing campaign format compiler after reviewing the Paper Edit.
