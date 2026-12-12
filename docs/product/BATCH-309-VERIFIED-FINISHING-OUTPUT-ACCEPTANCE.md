# Batch 309 — Verified finishing derivative acceptance

## Why this batch follows Batch 308

Batch 308 creates source-bound, project-scoped, provider-priced finishing plans. A plan alone must never be treated as proof that a provider output is usable. Before any later stage can consume an intermediate, the output must be independently probed, tied to the exact input and output digests, and checked against the planned transformation.

This batch adds a deterministic acceptance contract for each planned finishing step. It is designed for the existing lease-fenced worker and private asset publication flow; it does not create a second asset/job system.

## Implemented

- Adds a versioned acceptance contract to every verified-source finishing plan.
- Adds a pure validator for private finishing derivatives.
- Requires distinct input/output asset identities; the original source cannot be overwritten.
- Requires matching owner/project scope, video media types, valid SHA-256 digests and a source-to-output lineage receipt bound to both exact digests.
- Requires completed FFprobe metadata for both the input and output.
- Enforces duration preservation within one input frame plus 20 ms.
- Validates upscale target long edge and aspect-ratio preservation.
- Validates the exact approved frame-rate target.
- Validates recognized HDR transfer characteristics for HDR conversion.
- Requires dimensions and dynamic range to remain stable for non-HDR stages.
- Returns structured rejection codes and measured output evidence; failed acceptance cannot authorize the next stage.

## Important execution boundary

This is a deterministic evidence validator and plan contract. It does not submit provider tasks, reserve customer credits, create approvals, write asset records, or advance a worker job. The production worker must persist the acceptance receipt atomically under its current lease fence before it dispatches a dependent stage. The existing remote-provider and worker release gates remain unchanged.

## Verification

Run:

`npm run verify:video-finishing-output-acceptance`

The tests cover successful upscale, exact frame-rate matching, HDR transfer validation, tenant isolation, source immutability, duration preservation and lineage digest binding.
