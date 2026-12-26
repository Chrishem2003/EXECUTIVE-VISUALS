# Batch 386 — campaign brief and delivery-template integrity

## Customer risk
Campaign planning previously trimmed oversized brief fields silently. A long product promise or CTA could therefore be changed before a customer reviewed the generated creative. Runtime-invalid objective and recipe values could fall back to defaults without making the change obvious. Delivery templates were selected by advertised aspect ratio without proving that their pixel dimensions agreed, and duplicate enabled template identities could create ambiguous deliverables.

## Delivered
- Reject malformed campaign brief objects and non-text brief fields.
- Enforce explicit field limits for product, audience, promise, proof, CTA and tone; never silently truncate campaign meaning.
- Reject unsupported campaign objectives and creative recipe IDs rather than silently falling back.
- Bound raw format entries before deduplication.
- Bound template catalog evaluation to 100 entries and reject malformed enabled templates.
- Require unique enabled template IDs and unique normalized channel/name/aspect-ratio identities.
- Verify selected template pixel dimensions match the advertised aspect ratio within 1.5 percent.
- Validate selected template duration bounds before compiling the delivery pack.
- Keep disabled templates out of identity conflicts and production selection.

## Verification
```sh
npm run verify:campaign-variant-matrix
npm run verify:campaign-variant-delivery
npm run typecheck
npm run build
```

## Safety
Planning and delivery-pack compilation only. The batch does not submit provider jobs, render media, reserve or deduct credits, publish campaigns, mutate brand records or customer data, or change persistence. It does not claim that supplied proof is verified. No migrations, staging writes, production changes, paid infrastructure or deployments.
