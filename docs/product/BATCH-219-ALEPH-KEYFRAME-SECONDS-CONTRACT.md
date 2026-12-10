# Batch 219 — serialize Aleph 2.0 keyframes using provider seconds

## Defect

The internal transformation contract represents keyframe offsets as `at` in seconds. The Runway Aleph 2.0 API/SDK request shape uses `seconds` for timestamped keyframe images. Passing the internal object unchanged serialized `at` to the provider and left the timestamp interpretation ambiguous/incompatible with the documented SDK contract.

## Change

The Runway cloud adapter now explicitly maps each internal keyframe to the provider request shape:

- Internal: `{ uri, at }`
- Provider: `{ uri, seconds: at }`

The internal preparation and validation contract is unchanged. Keyframe order and timestamp checks remain in place.

## Regression coverage

The cloud-adapter test now uses a non-zero four-second keyframe offset and asserts the outgoing provider JSON contains `seconds: 4`, not `at: 4`. This catches a zero-only fixture that could not distinguish the timestamp field contract.

## Source

Runway's current official SDK example submits `keyframes: [{ uri: still.output[0], seconds: 0 }]` for Aleph 2.0. See https://dev.runway.com/learn/edit-and-finish-video-api

## Safety

Source, test and documentation only. No provider API calls, paid generations, storage writes, staging DB writes, migrations, deployments, merges or production changes.
