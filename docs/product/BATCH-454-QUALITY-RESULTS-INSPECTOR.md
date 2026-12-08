# Batch 454 — customer-facing delivery quality results

## Objective

Close the customer UI loop for the governed Neon Quality Gate node: customers should see the actual technical inspection evidence and measured-compute receipt in the workflow run history, not only the configured thresholds.

## Implemented

- Extends the workflow run-node response type with the versioned quality report shape emitted by the existing FFprobe/FFmpeg adapter.
- Renders a report inside the corresponding workflow run entry:
  - pass, review, needs-attention or unverified status;
  - inspected duration and stream count;
  - video codec, dimensions and frame rate;
  - audio codec, sample rate and channel count;
  - bounded error/warning counts and actionable findings;
  - measured-compute settlement receipt and actual amount when supplied;
  - adapter limitations.
- Escapes all report-provided strings before rendering and caps displayed streams, findings and limitations.
- Uses distinct, accessible text labels and styling; colour is supplementary only.
- Explicitly states that technical QC does not certify perceptual quality, rights, colour accuracy or editorial approval.

## Integrity

The UI does not calculate, infer or fabricate a quality score. It renders only the persisted qualityReport and settlement evidence returned by the authenticated workflow run API. Missing settlement evidence is shown as missing, not assumed. The server-side adapter remains the authority for tenant scope, private asset authorization, worker lease fencing and measured-cost settlement.

## Verification

The existing neon-workflow-quality-ui-contract.test.mjs is extended to cover the report contract, evidence presentation, status labels and dedicated styles. The file remains included in both Neon workflow execution and node-parity CI scripts.

## Safety / release boundary

No provider call, new job, storage write, migration, credit mutation, staging restart, production deployment or infrastructure change. This UI does not make the quality adapter live; runtime readiness and authenticated staging acceptance remain mandatory.
