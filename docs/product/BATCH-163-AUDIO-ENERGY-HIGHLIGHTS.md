# Batch 163 — Measured audio-energy evidence for short-form discovery

## Product outcome

Short-form Highlight Finder can now use real, source-relative audio measurements from the selected media asset. This adds waveform evidence to the existing transcript and scene-marker heuristic without presenting loudness as emotion, attention or virality.

## Measurement pipeline

1. Media probing confirms the source audio stream with FFprobe.
2. An optional FFmpeg pass resamples to 48 kHz and groups audio into one-second frames.
3. FFmpeg `astats` emits per-frame RMS and peak dBFS metadata.
4. The parser retains up to 7,200 timestamped samples (two hours), rejects malformed/out-of-range measurements and keeps source timestamps.
5. The asset's `signalAnalysis.audioEnergySamples` metadata is read by Timeline Editor when the user asks for short-form suggestions.
6. Each candidate reports sample count, mean RMS dBFS, peak dBFS and difference from the source median.

## Ranking behavior

Audio energy is a small, bounded ranking adjustment (maximum +4, minimum -2 points) based on the candidate's mean RMS relative to the same source's median. It is not a dominant ranking input. The UI exposes the measured values and explicitly tells editors to inspect the waveform.

When the source has not been probed, has no audio stream, or the optional FFmpeg filter fails, the feature remains usable and transparently falls back to transcript, timing, filler/repetition and scene-marker evidence. No synthetic samples or default values are created.

## Safety and resource limits

- Analysis is local FFmpeg processing; no external AI provider or paid model is called.
- One-second buckets are generated after resampling to 48 kHz.
- The parser caps retained samples at 7,200 and validates finite dBFS values between -120 and 0.
- Existing media-probe optional-check behavior is preserved: an unavailable energy pass does not invalidate successful stream probing or other signal checks.
- The source media and timeline are never modified by analysis.
- RMS/peak are signal measurements, not speaker emotion, perceived quality, audience engagement or virality predictions.
- The feature does not auto-cut, mute, normalize or otherwise change the audio.

## Verification

- `server/tests/media-signal-analysis.test.mjs`: FFmpeg metadata parsing, invalid sample rejection and a generated-tone integration test against the installed FFmpeg binary.
- `server/tests/transcript-paper-edit.test.mjs`: evidence-aware ranking, source-median comparison, bounded score impact and honest fallback when samples are absent.
- The Quality workflow also runs TypeScript checks, production build and server test shards.
