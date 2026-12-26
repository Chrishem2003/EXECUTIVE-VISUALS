# Campaign Copy Compliance Gate — Batch 309

## Why
Competitors increasingly bundle campaign creation and production. Executive Visuals must also make campaign drafts safer to hand off, with actionable brand-language checks rather than a passive checklist.

## Implementation
- Deterministic scan of product, promise, evidence, CTA, hooks, captions, script beats and production notes.
- Case-insensitive whole-word matching against the active brand kit's prohibited terms.
- Per-deliverable enforcement of configured required brand phrases, using case-insensitive whole-term matching so one channel cannot satisfy another channel's requirement.
- Flags absolute, guarantee, safety, medical and regulated-sounding claim language for substantiation review.
- Hard blockers for prohibited brand terms, missing evidence, missing CTA, missing promise and missing channel deliverables.
- Advisory for unconfigured legal footer.
- Per-channel issue location and severity.
- Nine regression tests, included in product verification.

## Boundaries
This is a deterministic copy preflight, not legal advice, fact verification, platform-policy certification or a guarantee of compliance. A clean result means ready for human review only. It never approves, generates, spends credits or publishes.
