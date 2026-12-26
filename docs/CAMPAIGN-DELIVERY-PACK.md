# Campaign Delivery Pack

**Milestone:** Batch 302 — Campaign Factory production handoff  
**Status:** Implemented in the Campaign Factory branch; merge and deployment require normal CI and release checks.  
**Execution boundary:** Planning and export only. No image/video provider call, credit reservation, publication or paid operation is performed.

## What it does

After a user creates the Campaign Factory planning variants, Executive Visuals builds a structured delivery pack for every enabled channel template in the active project.

Each channel output includes:
- Exact aspect ratio, pixel dimensions, maximum duration and safe-area guidance.
- Three distinct hook approaches: problem-led, proof-led and promise-led.
- A caption draft that carries the supplied promise, call to action and required legal footer.
- A timed script outline whose beat durations sum exactly to the selected output duration (with compact beats for very short formats).
- Production notes for subtitles, brand voice and visual direction.

The pack also carries the source campaign brief, project brand rules, imported product-research source metadata, claim-review states and mandatory human approval checks. It can be exported as readable Markdown or structured JSON.

## Claim integrity

The compiler does not treat a user-supplied promise, proof statement or imported product page as independently verified fact:
- The core promise is marked as requiring substantiation.
- User-supplied proof is marked unverified.
- Imported research is retained as an unverified source lead with its HTTPS URL and a bounded source excerpt for human review.
- Missing proof generates an explicit evidence gap instead of an invented testimonial, statistic or capability.
- Prohibited brand terms and required legal footer are carried into the pack.
- Required brand phrases configured in the project brand kit are also carried into each delivery pack and exposed to the deterministic campaign-copy preflight. Each channel is checked independently; a phrase in one channel does not satisfy another.

## Persistence and boundaries

The current Campaign Factory uses the existing browser planning-draft persistence model for campaign variants and delivery packs. This is not represented as durable cloud artifact storage. The separately saved Creative Director direction and storyboard retain their existing server-side artifact history. The delivery pack is an exportable handoff, not an approved production or publish job.

## Verification

Run:

`node --test server/tests/campaign-delivery-pack.test.mjs`

The test is included automatically in the existing server test shards. Coverage includes output generation, multi-channel technical constraints, proof gaps, HTTPS source validation, template bounds, exact script timing and Markdown export.


## Batch 304 — immutable project campaign delivery history

Campaign delivery packs can now be explicitly saved as project-scoped revisions through `POST /api/projects/:projectId/campaign-packs`. Owners and editors may append revisions; project members may list and retrieve history. Each revision stores the original campaign and brand inputs, complete channel outputs, claim-review statuses, compliance checks, canonical SHA-256 input/content hashes, creator and timestamp. Revisions are append-only; loading an earlier revision does not mutate it, and saving after edits creates a new revision.

The Campaign Factory now exposes **Save immutable project revision**, **Refresh history**, and **Load revision** controls. The UI reports the actual storage backend and does not claim cross-deploy durability when the API is using SQLite.

SQLite runtime: a dedicated immutable table is created on application startup. It is project-scoped and revision allocation runs inside `BEGIN IMMEDIATE`.

Supabase Postgres staging: the optional cloud repository writes to `executive_visuals.campaign_delivery_packs` through a serialized append RPC. RLS is enabled; direct access is denied to anon/authenticated and the server service role receives select/insert only. The table is protected by an immutable update/delete trigger. The staging/bootstrap SQL and disposable Postgres integration checks include this table and RPC.

The existing `CREATIVE_ARTIFACTS_POSTGRES_ENABLED` feature flag controls cloud persistence. It remains off by default. The canonical staging migration is `supabase/migrations/20261204150000_campaign_delivery_pack_revisions.sql`. The new table must be applied and verified on a separately isolated staging database before enabling the flag. No production migration, environment variable, provider execution, billing, or paid infrastructure is changed by this batch.


## Batch 378 — required brand phrase integration

The Campaign Factory delivery-pack compiler now carries the brand kit's configured `requiredTerms` into the immutable campaign payload. Terms are normalized, bounded to 120 characters each, limited to 80 entries and empty/one-character values are ignored. The campaign-copy compliance audit can consume the resulting delivery pack directly, so configured phrases are enforced per channel instead of existing only as an isolated audit input.

The Markdown handoff lists required phrases for human review. The compiler does not silently insert mandatory language into generated copy; missing phrases remain visible blockers for the creative team to resolve. No generation, credit reservation, approval, publication or provider call is performed.
