# Batch 182 — Governed transcription and forced alignment

## Scope

This batch extends the Batch 181 audio workflow with two paid, provider-backed production operations:

- `audio.transcribe` / compatibility kind `voice.transcribe`: ElevenLabs Scribe transcription with word timestamps, language detection and optional diarization/audio-event tagging.
- `audio.align`: ElevenLabs forced alignment of supplied text against an owner-authorized private audio asset, returning word-level timings and alignment loss.

## Research-backed API contracts

The implementation follows the current official ElevenLabs API references:

- Speech-to-text: `POST /v1/speech-to-text`, multipart `file` + `model_id`, optional `language_code`, `diarize`, `num_speakers`, `tag_audio_events`, and `timestamps_granularity=word`.
- Forced alignment: `POST /v1/forced-alignment`, multipart `file` + plain `text`, returning word and character timing information plus alignment loss.
- Official references: https://elevenlabs.io/docs/api-reference/speech-to-text/convert and https://elevenlabs.io/docs/api-reference/forced-alignment/create

## Security and financial controls

- Resolve source assets by canonical owner and project IDs before reading bytes.
- Require explicit owner/project values in the resolver result; reject tenant mismatches before provider calls.
- Read bytes only through the injected private asset reader; no browser-supplied or arbitrary URL is accepted.
- Bound source size, duration, transcript length, language code, model IDs and returned word count.
- Require a versioned exact-operation rate card and approved customer-credit/provider-budget reservation before the provider request.
- Use durable idempotency keys and immutable request hashes.
- Settle using verified private source duration and the exact operation rate card; never guess a cost from generated transcript length.
- Do not release a reservation after a provider request may have completed; ambiguous outcomes require reconciliation.
- Persist only the transcript/timing payload in the workflow checkpoint; no provider credentials or signed source URLs are returned.
- Keep remote execution disabled unless separately configured and approved.

## Workflow behavior

Transcription output includes transcript text, language code/probability and validated word timestamps with optional speaker IDs. Alignment output includes validated word timings and loss. Both nodes require a cost estimate and a financially settled provider result before producing a completed node output. The existing 256 KiB workflow checkpoint bound still applies.

## Deliberate limitations

- This batch does not enable remote execution, configure secrets, provision infrastructure, or deploy a worker.
- Rate cards must be populated with reviewed current pricing for `speech_to_text.transcribe` and `forced_alignment.create`; otherwise execution fails closed.
- The private asset reader and owner/project resolver must be composed by the actual worker runtime before these nodes can execute.
- Dubbing remains asynchronous: project creation, readiness, language-target completion, private ingestion and settlement must continue through its durable task lifecycle. Batch 182 does not treat a queued provider project as a finished dub.
