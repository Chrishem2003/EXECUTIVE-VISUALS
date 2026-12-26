# Batch 372 — Commercial Release Truth and Productization Control
**Audit date:** 26 December 2026  
**Scope:** Documentation and release-control evidence only. This batch does not deploy, migrate, activate billing, enable providers, change secrets, or alter production resources.

## Executive decision

**Public launch remains on hold pending live staging acceptance and commercial controls.** This is not a statement that the application is unusable; it is a statement that successful source-level implementation and CI are not sufficient evidence for customer-critical hosted workflows.

This audit was performed against the GitHub repository and the Batch 371 development branch. It must not be interpreted as a production deployment report.

## Verified repository position

- The repository had **zero open pull requests** at the time of this audit.
- PR #1791 (Batches 364–365) is merged. It delivered versioned Creative DNA and customer-facing provider-spend health, including threshold alerts and period-end forecasts.
- PRs #1793–#1799 (Batches 366–371) are merged into the development feature-branch chain. They deliver Campaign Intelligence, Creative Assurance, Creative Fatigue Radar, governed Experimentation Plans, Asset Rights Passports and C2PA AI Model Disclosure.
- The final Batch 371 head is `97309b81a2f0f663d7d48332a9a83fd5832ee121`. The latest observed Quality, Financial Intelligence, Billing Self-Service and Neon PostgreSQL Financial Integration workflows completed successfully on that exact head. The Cloudflare workflow also completed successfully in pull-request context; this is **not** evidence of a production deployment.
- Batch 371's PR targeted `feat/batch-366-campaign-multiplier-learning-2026-12-22`, not `main`. Do not describe this feature stack as merged to main or live for customers.
- The observed `main` head was `770c02943cccaf5fde667f71a6948e6acd6ea516` (a Dependabot patch commit). Reconcile the feature stack against the intended integration baseline before any mainline promotion.

## Product capability delivered in the Batch 364–371 feature stack

| Area | Source-level delivery | Boundary that remains |
|---|---|---|
| Creative DNA | Versioned, approved and digest-pinned brand profiles | Hosted customer acceptance still required |
| Campaign production | Persistent campaigns and bounded channel/locale variant matrices | Variant specifications do not themselves generate media |
| Performance learning | CSV evidence import, denominator-aware metrics and owner-approved learnings | Observational evidence is not causal attribution |
| Creative assurance | Brand-copy, CTA, claims and rights preflight | Not legal certification or automated media inspection |
| Creative fatigue | Comparable-period directional alerts | Not statistical significance or automatic budget action |
| Experiments | Approved-variant plans, allocations and guardrails | Plans remain draft; no ad activation or spend |
| Rights passports | Asset-level rights scope and independent review | Evidence references are not legal verification |
| AI disclosure | C2PA AI-model disclosure on supported signed derivatives | Requires supported execution, signing trust and hosted acceptance |

These capabilities create a credible differentiator: an auditable creative production and campaign operating system, not just a model catalogue. The advantage is only real when the customer-facing workflows are integrated, reliable and demonstrably usable.

## Current critical launch blockers

The following open issues remain active and must be tracked to verified acceptance. Do not close them based only on code being merged.

### P0 — hosted workflow, data and trust

1. **#663 — Cloud staging acceptance and end-to-end creative production.** Prove authenticated project creation, private upload/download, timeline persistence, durable worker processing, retries, cancellation, publication and ledger reconciliation on the isolated staging service.
2. **#953 — PostgreSQL workflow executor cutover.** Establish PostgreSQL as the authoritative hosted workflow source of truth. Do not treat a parallel Neon worker as a completed cutover.
3. **#994 — Real Aleph 2.0 transformation composition.** Supply the real default-off dependency bundle, private source/output handling, media QA, authorization and actual-cost reconciliation. A live provider acceptance run requires a separately approved spend ceiling.
4. **#4 — Private cloud object storage.** Complete real private storage round-trip, checksum, expiry and tenant-isolation acceptance. Do not enable paid storage or change buckets without explicit cost approval.
5. **#3 — Secure Supabase session flow.** Remove browser-entered access-token handling and prove the intended secure session lifecycle without repurposing NEMA projects.
6. **#1039 — Production auto-deploy guard.** Resolve and verify the production auto-deploy protection before any production-bound merge or promotion.

### P1 — commercial and customer workflow

7. **#754 — Margin-safe subscription entitlements and credit plans.** Validate plan allowances against the expensive allowed workload, provider price changes, retries and refunds.
8. **#808 — Invoice-backed provider actual costs.** Reconcile authoritative invoice evidence to the provider-cost ledger and customer economics.
9. **#1266 — Durable approved OTIO conform.** Replace the in-memory-only apply result with an atomic, idempotent persisted timeline revision and real PostgreSQL acceptance.
10. **#1196 — Productization and public-launch gap.** Complete the customer journey, unify existing workspaces, expose only working capabilities and refresh release truth after every batch.

### Batch 366–371 follow-through

Issue #1792's campaign multiplier and performance-learning workstreams are implemented by the merged Batches 366–371. The issue's separate **margin-aware creative routing** workstream remains open: candidate recommendations must be grounded in measured quality, latency, availability and verified cost; routing remains advisory until a user approves a quote and the existing reservation gates succeed.

Issue #1790's spend-health scope was delivered in merged PR #1791. Close it only with the merged implementation and exact-head CI evidence attached.

## Competitive benchmark and product direction

Public product material reviewed on 26 December 2026 indicates that leading platforms compete beyond prompt-to-video:

- Runway describes a full production lifecycle, its own models, third-party model access, video editing, workflows, an agent and enterprise controls.
- Higgsfield promotes a broad multi-model catalogue, reusable identity, Marketing Studio, camera controls and agent-assisted production.
- Higgsfield's December 2026 Kling 4.5 material advertises multi-shot scenes, native sound and clips up to 45 seconds.

Executive Visuals should not copy proprietary UI or claims. Its defensible position should be the connected workflow:

1. Brief → Creative DNA → script/storyboard → shot/asset continuity → approved generation.
2. Rights, talent consent, product claims, brand assurance and AI provenance carried with every derivative.
3. Quote-first, margin-aware model recommendations based on verified rate cards and observed outcomes.
4. Timeline editing, professional finishing, technical QC, review and private delivery.
5. Campaign variants, client handoff, measurement, fatigue review and approved learning reuse.
6. Customer-facing project economics: planned vs actual provider cost, credit usage, revision cost, cost per approved deliverable and contribution margin.

The product must show which models and workflows are truly configured. Never imply an unavailable model, unsupported format, unverified benchmark or incomplete provider integration is live.

## Commercial controls and launch sequence

### Before paid customer onboarding
- Complete isolated staging auth, database, private storage, worker and recovery acceptance.
- Verify one complete non-production workflow from brief to private export, with evidence at every stage.
- Complete payment sandbox/webhook, subscription entitlement, credit grant, reservation, settlement, refund and duplicate-event replay tests.
- Verify actual provider costs, payment fees, FX assumptions, tax treatment and contribution margin.
- Publish terms, privacy, acceptable-use, refund, support and commercial-use policies.
- Publish an accurate capability matrix that distinguishes available, preview, disabled and blocked features.

### Controlled pilot
- Start with a narrow sellable workflow: short-form product/social campaign production.
- Recruit 5–10 design partners and measure time-to-first-export, successful export rate, repeat use, paid conversion, support burden and gross contribution.
- Keep premium video metered, quoted and approved; no unlimited premium generation.
- Expand marketing only when cohort retention and CAC payback are supported by actual evidence.

### Pricing guardrail
The existing Uganda commercial plan's Starter $9, Creator $29, Studio $79 and Agency $199 figures remain **proposed hypotheses**, not approved published offers. Do not publish credit allowances until they are stress-tested against the current provider rate card, retry/refund rates, storage/egress, payment fees, taxes and FX. No subscription may promise unlimited premium generation.

## Operating rules for subsequent batches

- Work from the canonical feature branch and preserve existing production, staging, database, storage and workspace resources.
- Prefer existing repositories, queues, ledgers, provider adapters and workspace documents. Do not introduce parallel systems.
- Keep remote generation, checkout, publication, external ad spend and destructive operations disabled by default.
- No paid infrastructure or provider calls without exact cost review and explicit approval.
- No hosted migration, production deployment or merge until exact-head CI, base/head review and the relevant live acceptance evidence are complete.
- Every batch must update the release ledger with what is merged, what passed CI, what passed live staging acceptance and what is production-verified. These statuses are not interchangeable.

## Next implementation priority

**Batch 373: Margin-Aware Creative Routing and Costed Variant Recommendations.** Complete the remaining Workstream C of issue #1792 by reusing the existing provider rate cards, verified quote policy, workload telemetry and customer-credit reservation gates. Recommendations must expose evidence, quality/latency confidence, quote expiry and margin impact; they must never submit provider work or reserve/deduct credits automatically. Add tenant-safe API/UI integration and tests. Do not create a second provider registry or billing path.

## Evidence links

- [Batch 371 PR #1799](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/pull/1799)
- [Batch 370 PR #1798](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/pull/1798)
- [Batch 369 PR #1797](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/pull/1797)
- [Batch 368 PR #1796](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/pull/1796)
- [Batch 367 PR #1794](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/pull/1794)
- [Batch 366 PR #1793](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/pull/1793)
- [Batches 364–365 PR #1791](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/pull/1791)
- [Productization issue #1196](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/issues/1196)
- [Campaign multiplier issue #1792](https://github.com/Chrishem2003/EXECUTIVE-VISUALS/issues/1792)
- [Commercial launch and Uganda unit economics](COMMERCIAL-LAUNCH-UGANDA-UNIT-ECONOMICS-2026-12-16.md)
