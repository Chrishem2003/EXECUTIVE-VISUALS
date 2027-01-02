# Batch 485 — Verified customer delivery handoff

## Competitive context

Runway's Agent combines conversational creative direction, multi-shot production and timeline editing. Higgsfield differentiates with campaign-oriented generation, character consistency and model orchestration. Frame.io has made centralized review, precise comments and approval collaboration table stakes. Executive Visuals should compete beyond generation by connecting approved creative work to trustworthy commercial delivery.

References:
- https://runway.com/product/agent
- https://higgsfield.ai/creator-hub/help-center/tools/which-higgsfield-tool-should-i-use
- https://frame.io/features/review-and-approval

## Delivered

- Added `verifyStoredObject` to the private Cloud Asset Repository. It re-reads the tenant-scoped metadata row, checks active state and safe bucket/object-path identity, authorizes project read access, then independently downloads and verifies stored bytes against the recorded byte size, SHA-256 and media type.
- Added `createCustomerDeliveryHandoffService`, which accepts only an integrity-valid, human-approved delivery package.
- Requires an exact one-to-one mapping between package deliverables and private asset IDs.
- Re-verifies every asset from private storage before signing.
- Enforces project scope, MP4 media, expected resolution and frame rate, current rights clearance and required subject-consent evidence.
- Issues short-lived HTTPS private-storage links (30–300 seconds; default 120 seconds).
- Produces a link-free delivery manifest and SHA-256 digest, while returning the time-limited download links separately.
- Adds tests for approval, tampering, incomplete/duplicate bindings, tenant/project mismatch, stored checksum mismatch, rights/consent expiry, media profile mismatch, unsafe links and TTL bounds.

## Safety boundaries

- No asset is made public; the storage bucket remains private.
- No provider generation, render, publishing, payment, credit reservation or credit deduction occurs.
- No schema migration, production deployment or paid infrastructure is introduced.
- Signed object-store URLs are bearer links and remain usable until their expiry. This batch does not claim instant revocation or durable customer download audit logging; those require a persisted handoff-grant ledger and authenticated download proxy in a subsequent integration batch.
- Wired the handoff service into the Cloud Asset Service composition, the PostgreSQL campaign API and Campaign Factory UI. The API requires project owner/reviewer role and the existing workspace revision check; the UI asks the reviewer to bind one private asset UUID to each deliverable.
- The UI keeps the generated links in current-page memory only. Refreshing the page requires issuing a fresh handoff. No customer portal, persisted handoff grant, recipient identity, durable download audit or instant revocation is claimed.

## Verification

- `npm run verify:customer-delivery-handoff`
- `npm run verify:customer-delivery-packages`
- `npm run typecheck`
- `npm run build`
- `npm run verify:cloud-queue`

## Next acceptance

Integrate a durable handoff grant with recipient scope, revocation, access-event audit, download proxy, package revision pinning and delivery receipts. Preserve tenant isolation and do not treat a signed URL as a revocable grant.
