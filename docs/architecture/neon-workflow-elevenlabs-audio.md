# Governed ElevenLabs audio execution

The Neon workflow runtime can compose the ElevenLabs gateway when both
`ELEVENLABS_ENABLED=true` and `ELEVENLABS_ALLOW_REMOTE=true` are set and
the caller supplies the durable governance callbacks through
`workflowAudioAdapterOptions`. The API key is read only from
`ELEVENLABS_API_KEY`; it must never be placed in workflow node configuration.

## Provider operations

- Speech: `POST /v1/text-to-speech/{voice_id}` with a server-selected model and
  MP3 output format.
- Sound effects: `POST /v1/sound-generation` with a bounded duration and prompt.
- Dubbing: `POST /v1/dubbing` using bytes resolved from a tenant-authorized
  private asset. Public source URLs are not accepted by this workflow adapter.

The gateway uses the official `xi-api-key` header, HTTPS, bounded timeouts,
bounded audio responses, binary-signature validation and no automatic retry
after ambiguous provider submission. API usage headers are retained as usage
evidence, not treated as monetary cost.

## Required governance callbacks

`workflowAudioAdapterOptions` must provide:

- `authorizeJob`: owner/project/provider/operation authorization.
- `verifyEstimate`: validate a source-linked quote, exact request hash, USD
  maximum and approved model.
- `beginOperation`: durable idempotency lookup; return `new` only for a
  never-submitted operation and `completed` for a replay.
- `markSubmitting`: persist the non-retryable submission state before any
  provider POST.
- `recordSubmission`: persist provider usage/submission evidence.
- `publishAudioAsset`: privately upload, verify and register generated audio.
- `resolveActualCost`: return authoritative provider cost evidence in USD.
- `settleOperation`: idempotently settle the customer-credit and provider-cost
  ledgers.
- `resolveSourceAsset`: resolve and verify an owner/project-scoped private
  source asset for dubbing.
- `recordDubbingTask`: persist the returned dubbing project and language IDs.

All callbacks are mandatory. Missing or invalid financial evidence blocks a
successful workflow output. A provider call whose outcome is ambiguous remains
journaled and must be reconciled; it is never blindly resubmitted.

## Staging configuration

Set the two explicit enablement flags and the API key only in the staging
service's secret environment. Do not add credentials to source control, workflow
JSON, test fixtures, or chat. Keep provider execution disabled until rate cards,
credit reservations, provider budgets, private asset publication, billing
evidence, and settlement callbacks are connected and verified.

## Source API references

- Text-to-speech: https://elevenlabs.io/docs/api-reference/text-to-speech/stream
- Sound effects: https://elevenlabs.io/docs/api-reference/text-to-sound-effects/convert
- Dubbing project creation: https://elevenlabs.io/docs/api-reference/dubbing/create-project
