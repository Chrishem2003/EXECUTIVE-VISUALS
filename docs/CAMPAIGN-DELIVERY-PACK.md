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

## Persistence and boundaries

The current Campaign Factory uses the existing browser planning-draft persistence model for campaign variants and delivery packs. This is not represented as durable cloud artifact storage. The separately saved Creative Director direction and storyboard retain their existing server-side artifact history. The delivery pack is an exportable handoff, not an approved production or publish job.

## Verification

Run:

`node --test server/tests/campaign-delivery-pack.test.mjs`

The test is included automatically in the existing server test shards. Coverage includes output generation, multi-channel technical constraints, proof gaps, HTTPS source validation, template bounds, exact script timing and Markdown export.
