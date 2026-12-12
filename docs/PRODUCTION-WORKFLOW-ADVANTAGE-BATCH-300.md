# Production Workflow Advantage — Batch 300

**Document type:** Internal product and engineering strategy  
**Status:** Research-backed; implementation candidates require code-level acceptance tests  
**Audience:** Product, engineering, operations  
**Rule:** This is internal strategy. Do not surface competitor names or competitor-derived copy in customer-facing product surfaces.

## Executive direction

Executive Visuals should win as an integrated production operating system, not as a model directory. Model access is increasingly commoditized. Durable differentiation comes from the quality of the workflow around generation: planning, continuity, shot-level control, revisions, sound, review, delivery, rights, reliability and unit economics.

The existing platform already has meaningful foundations: provider-neutral workflow execution, private project assets, storyboard and timeline handoff, a multi-track timeline, audio preview and mastering, evidence-based quality checks, approvals, cost reservations, private output ingestion and durable Neon staging receipts. Batch 300 should connect these capabilities into a coherent, observable production journey rather than create disconnected feature pages.

## Market signals reviewed (3 December 2026)

Official product release notes and help material show five converging directions:

1. **Moment-level video revision.** Editing tools increasingly allow a user to select a time range or region and request a targeted change to subject, location, camera, lighting or a painted area. The expected workflow is iterative correction, not full-clip regeneration.
2. **Reference-rich direction.** Models accept multiple images, video references, keyframes and reusable elements. The product must preserve reference identity and explain which reference controls which visual property.
3. **Native and generated sound.** Audio is moving from an afterthought to a first-class part of generation. Video-conditioned sound, dialogue, ambience, music and effects are increasingly expected; separate stems are valuable for editorial control.
4. **Persistent creative context.** Shared projects, reusable characters/locations/assets, agent-assisted planning and multi-step workflows are becoming table stakes.
5. **Professional finishing.** Timeline editing, shot-level revisions, color, relighting, reframing, upscale and export are converging into one workspace.

Sources:
- https://higgsfield.ai/creator-hub/changelog
- https://higgsfield.ai/creator-hub/help-center/tools/how-do-i-use-cinema-studio
- https://higgsfield.ai/enterprise-help-center/platform/ai-models
- https://openai.com/index/higgsfield/

These sources are market signals, not a mandate to copy another product's interface, terminology, presets or implementation.

## Product advantage thesis

### 1. One production graph, not disconnected tools

Every creative decision and artifact should be linked through a typed production graph:

- brief and approved creative direction;
- scenes, shots, characters, locations, props and visual references;
- prompts, provider/model contracts and generation settings;
- source assets, derived assets and transformation lineage;
- timeline clips, audio tracks, captions and finishing operations;
- review comments, approvals, revisions and delivery packages.

The graph must be queryable by project and tenant, versioned, and auditable. Revisions should preserve prior approved states and identify exactly which downstream artifacts are stale.

### 2. Controlled revisions instead of expensive reruns

Build a revision planner that classifies a requested change before execution:

- **Local correction:** target a region or time range if the provider contract supports it.
- **Shot replacement:** regenerate only the affected shot while preserving approved neighboring shots.
- **Continuity repair:** revalidate character, wardrobe, product, location, lighting and camera constraints.
- **Structural change:** revise the storyboard/timeline only after explicit user confirmation.

The planner must disclose when a requested change cannot be isolated and estimate the cost before any provider submission. It must never claim that untouched pixels or frames are preserved unless the provider contract and output validation establish that fact.

### 3. Sound as a first-class production layer

Extend the current audio timeline and mastering foundation with a provider-neutral audio scene contract:

- dialogue, narration, music, ambience and effects as typed stems;
- source-video/time-range association where the provider supports video-conditioned audio;
- speaker/voice references and rights/consent evidence;
- per-stem provenance, duration, sample rate, channels and loudness measurements;
- deterministic alignment to picture and timeline timebase;
- independent mute, gain, pan, automation and replacement;
- final mix QC and delivery-profile validation.

Never silently substitute a single flattened audio file when stems were requested. Do not advertise stem separation or video-conditioned generation for a provider/model until its adapter contract and integration tests prove support.

### 4. Production-grade continuity

Create a project-level continuity ledger for approved visual facts:

- character identity and appearance;
- wardrobe and carried objects;
- product geometry, branding and packaging;
- location and set dressing;
- lighting and color intent;
- screen direction, eyelines and spatial relationships;
- voice and sound identity.

Each shot should declare which continuity constraints apply. Automated checks should return evidence, confidence and review-required states—not unsupported guarantees. A human can approve an exception with a recorded reason.

### 5. Delivery that is actually ready for clients

A delivery package should include the requested master and variants, captions/subtitles, audio stems when requested, thumbnail/poster, project manifest, media metadata, rights/disclosure evidence, provenance report and QC summary. Export must be reproducible from a pinned timeline revision and pinned asset versions.

## Recommended implementation sequence

| Priority | Engineering batch | Acceptance outcome |
|---|---|---|
| P0 | Revision impact graph | A change identifies affected shots, assets, timeline ranges and required re-approvals before work starts |
| P0 | Shot-level revision planner | Local edit vs shot rerender vs structural revision is explicit, provider-capability-aware and cost-quoted |
| P0 | Audio scene/stem contract | Typed audio stems survive provider ingestion, timeline assembly, mastering and export without flattening |
| P1 | Continuity ledger | Approved character/product/location/voice constraints are attached to shots and checked with evidence |
| P1 | Review-to-revision loop | Comments can target a frame/time range, create a revision request and preserve the prior approved version |
| P1 | Reproducible delivery manifests | Export records exact timeline revision, assets, provider/model versions, QC and rights evidence |
| P2 | Team production orchestration | Role-aware parallel shot work, shared project context, review gates and consolidated spend controls |

## Batch 300 engineering slice

Start with the revision impact graph because it reduces unnecessary generation spend and prevents stale downstream approvals.

Required behavior:

1. Accept a revision request scoped to a project and an approved timeline/storyboard revision.
2. Resolve referenced shot, asset, timeline clip and review annotation IDs under the caller's tenant and project permissions.
3. Build a deterministic impact set: directly changed artifacts, dependent artifacts, and unaffected artifacts.
4. Classify each impacted shot as local-edit eligible, shot-rerender required, structural-replan required, or blocked pending input.
5. Bind every recommendation to the current provider capability contract; unknown capability means unsupported.
6. Estimate incremental cost from current rate cards and verified durations. If cost cannot be established, return a blocked quote rather than a zero-cost estimate.
7. Require explicit user approval before reservation or provider submission.
8. Preserve the previous approved revision and record the new request, impact-set hash, quote reference, approval and eventual outputs.
9. Make retries idempotent and reject stale approvals when the source revision or impact hash changes.
10. Add tenant-isolation, authorization, idempotency, cost-boundary and stale-revision tests.

### Non-goals for this batch

- No live provider submissions.
- No provider credentials or model activation.
- No hosted database migration or storage mutation.
- No production deployment or production data changes.
- No new paid infrastructure.
- No replacement of existing timeline, approval, cost-ledger or asset systems.

## Release gates

A batch is not complete merely because a typecheck passes. Require:

- unit and API tests for valid, malformed, unauthorized and stale requests;
- PostgreSQL integration against disposable PostgreSQL 17 and 18 where schema/RPC behavior changes;
- tenant-isolation tests across owners and projects;
- exact-head CI for all required workflows;
- source and destination revision consistency checks;
- financial tests proving no provider submission precedes approval and reservation;
- isolated staging acceptance before any hosted staging migration;
- manual review before merge, migration, provider activation or deployment.

## Competitive principle

Do not compete on the raw count of models or superficial feature checklists. Compete on fewer failed productions, fewer unnecessary rerenders, stronger continuity, faster approved revisions, transparent costs, reliable delivery and an auditable professional workflow.
