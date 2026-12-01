# Batch 183 — Enterprise multilingual dubbing lifecycle

## Scope

Extends Batch 181/182 governed ElevenLabs audio support into a project-level multilingual localization workflow:

- Add multiple language targets to one existing Dubbing v2 project.
- Retrieve source and per-language transcripts with bounded, validated segment timing.
- Edit translated segments only when the server verifies an Enterprise entitlement.
- Regenerate a settled/stale language target under a fresh quote, reservation and durable journal.
- Read language status without exposing signed provider download URLs.
- Complete each target through the existing atomic completion claim, private asset ingestion and actual-cost settlement pipeline.
- Add a Neon workflow node for adding another language target to an existing project.

## Official API research

The implementation follows the Dubbing v2 project API, not the older legacy Dubbing v1 client:

- Create project: \`POST /v1/dubbing/project\`
- Add language: \`POST /v1/dubbing/project/{project_id}/language\`
- Get source transcript: \`GET /v1/dubbing/project/{project_id}/transcript\`
- Get target transcript: \`GET /v1/dubbing/project/{project_id}/language/{language_id}/transcript\`
- Edit translation: \`PATCH /v1/dubbing/project/{project_id}/language/{language_id}/transcript/segment/{segment_id}\`
- Regenerate: \`POST /v1/dubbing/project/{project_id}/language/{language_id}/transcript/regenerate\`
- Get project/language status and retrieve final lossless audio through the existing completion lifecycle.

Official references:
- https://elevenlabs.io/docs/api-reference/dubbing/create-project
- https://elevenlabs.io/docs/api-reference/dubbing/language-targets/create-language-target
- https://elevenlabs.io/docs/api-reference/dubbing/get-project
- https://elevenlabs.io/docs/overview/capabilities/dubbing
- https://elevenlabs.io/docs/eleven-api/guides/cookbooks/dubbing/

## Financial rules

- Project creation is charged for at least one language. The first language target consumes that prepaid minimum.
- Every additional language target requires its own exact-operation rate card, quote, customer credit reservation and provider budget reservation before submission.
- Regeneration is a new billable generation and requires a fresh reservation.
- Exact operation identifiers are \`dubbing.create\`, \`dubbing.language.create\`, and \`dubbing.language.regenerate\`.
- The completion worker settles against the operation and reservation recorded for that specific language task.
- A provider submission that may have succeeded is never automatically refunded; it remains in reconciliation until the provider task can be resolved.
- No provider execution occurs when the exact versioned rate card is missing.

## Security and privacy

- Dubbing projects, language targets, transcript reads and completion claims require canonical owner and project scope.
- Source assets must explicitly match both owner and project before a signed source URL is submitted to ElevenLabs.
- Provider project IDs and language IDs are never treated as authorization tokens.
- Transcript and translation reads require a durable owner-scoped task/project lookup before provider requests.
- Signed output URLs are not returned to browser clients; completion downloads them server-side and ingests the audio into private storage.
- Enterprise transcript editing is denied unless a server-side entitlement check explicitly returns true.
- Translation edits return revision/stale state so old outputs are not misrepresented as current.
- The workflow adapter stores provider project/language handles, not signed URLs or provider credentials.

## Workflow integration

New workflow kind: \`audio.dubbing.add_language\`.

It requires an existing provider project ID, private source asset ID, target language, cost estimate and idempotency key. The adapter verifies the project is ready and belongs to the same owner/project before reserving and submitting a language target. The node returns a durable queued task handle; it does not pretend that the final audio is already available.

The existing \`audio.dubbing.create\` remains the initial project/first-language operation. The existing completion lifecycle privately ingests the final lossless audio and settles the task's exact recorded operation.

## Required runtime composition

The actual worker must inject:
- \`resolveDubbingProject\`: tenant-scoped project lookup and ready-state validation.
- \`getDubbingTask\`: tenant-scoped language task lookup.
- \`recordDubbingSubmission\`: durable idempotent submission journal.
- \`persistDubbingTask\`: durable project/language/reservation linkage.
- \`hasDubbingEnterpriseEntitlement\`: authoritative subscription entitlement check.
- Existing quote/reservation, provider budget, private ingestion, completion claim, settlement and state repositories.

Missing dependencies fail closed. This PR does not add secrets, configure pricing, enable remote execution, provision paid infrastructure, run migrations, or deploy a worker.

## Pricing configuration

Reviewed, current rate cards must be configured for:
- \`dubbing.create\` — minimum first language/project creation.
- \`dubbing.language.create\` — each additional target.
- \`dubbing.language.regenerate\` — each regeneration.

The exact current provider price must be verified before rate-card publication. No hardcoded prices are introduced by this batch.
