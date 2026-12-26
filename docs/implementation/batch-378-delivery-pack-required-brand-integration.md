# Batch 378 — required brand phrase integration

## Gap closed
Batch 377 added required brand-language checks to the campaign copy audit contract. The Campaign Factory delivery-pack compiler did not yet carry the project brand kit's `requiredTerms` into the generated pack, so the new rule could not be reliably exercised on normal Campaign Factory output.

## Implementation
- Normalize `brandKit.requiredTerms` using the existing bounded text cleaner.
- Ignore empty and one-character values; cap at 80 terms and 120 characters each.
- Carry required phrases into `pack.brand.requiredTerms`.
- Expose the field in the public TypeScript declaration.
- Include required phrases in the Markdown campaign handoff.
- Verify direct integration by passing the compiled delivery pack into `auditCampaignCopy` and asserting channel-specific blockers.
- Verify that adding the phrase to each deliverable clears only the required-language blockers.

## Safety and product boundary
The compiler does not silently inject mandatory copy. It surfaces omissions as blockers so a human can decide where and how approved language should appear. This is deterministic text policy enforcement, not legal or factual certification. No media generation, provider call, credit reservation, approval, or publication is triggered.

## Verification
The focused regression suite is `node --test server/tests/campaign-delivery-pack.test.mjs`. The existing campaign delivery-pack test is included in the product verification server shards.
