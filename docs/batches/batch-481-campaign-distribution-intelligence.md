# Batch 481 — Campaign Distribution Intelligence

## Product outcome
Compiles one approved campaign production blueprint into a channel-aware distribution plan for TikTok, Instagram Reels, YouTube Shorts, YouTube, LinkedIn and Facebook. Each destination receives an explicit format, opening direction, caption direction, inherited CTA and adaptation/review checks.

## Differentiation
The plan keeps one campaign strategy and brand lineage while making channel adaptations explicit. It prevents teams from treating one crop and caption as a universal deliverable, and preserves evidence/proof limits and review boundaries across destinations.

## Safety and economics
This is a deterministic planning artifact. It does not call a model or media provider, create generation jobs, reserve or deduct credits, render media, publish content, or certify current platform policy. Live platform specifications must be checked at export time. Every item remains draft for human review.

## Verification
- `node --experimental-strip-types --test server/tests/campaign-distribution-intelligence.test.mjs`
- `npm run typecheck`
- `npm run build`
- Relevant campaign intelligence and full repository CI on the exact PR head.
