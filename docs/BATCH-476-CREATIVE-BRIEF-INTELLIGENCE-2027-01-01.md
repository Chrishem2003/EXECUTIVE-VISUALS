# Batch 476 — Creative Brief Intelligence

Date: 2027-01-01
Branch: `feat/batch-476-creative-brief-intelligence-2027-01-01`
Base: Batch 475 / PR #1902
Status: Draft PR; exact-head quality, product verification, Neon financial integration, Neon workflow integration, SQLite migration preflight and billing self-service workflows passed. Cloudflare production deploy step was skipped.

## Competitive reverse-engineering notes

This is a public-behavior and documented-workflow comparison, not a claim to have decompiled competitor binaries or accessed private systems. REA's investigation model calls for examining a supplied local artifact or recording, tracing the feature with evidence, and documenting what remains unknown. No competitor app binaries, private accounts, authenticated sessions or user recordings were supplied in this execution, so this batch uses publicly documented product behavior and the repository's own implementation as evidence. It does not copy proprietary code, assets, prompts or private interfaces.

### Runway

Public product documentation describes model-agnostic media workflows chaining image, video, audio and text tasks, with versioned endpoints, recipe-style production pipelines, and model routing by quality, speed or cost with a price ceiling. The product also exposes model evaluation across quality, speed and cost.

Sources:
- https://runway.com/workflows
- https://runway.com/runway-dev
- https://dev.runwayml.com/

### Higgsfield

Public product documentation emphasizes cinematic camera/lens and lighting controls, reusable characters/locations/props, multi-shot generation and video-to-video editing across models.

Sources:
- https://higgsfield.ai/ai-video
- https://higgsfield.ai/ai-video-editor
- https://higgsfield.ai/about

### TikTok Symphony

TikTok's public product material describes TikTok-first scripts, creative previews, captions, localization/dubbing and platform-native creative production. Its public guidance also emphasizes human review of facts, claims, assets and permissions before use. Symphony's documented Seedance integration describes multimodal references and timestamp-specific creative direction.

Sources:
- https://ads.tiktok.com/resources/help/article/about-symphony-creative-studio
- https://ads.tiktok.com/business/en/blog/tiktok-symphony-ai-creative-suite
- https://ads.tiktok.com/affiliate/university/ai-video-for-tiktok-ads

## Product gap addressed

Executive Visuals already persists campaign briefs, pins approved Creative DNA versions, records approved learning with source lineage, and displays project-scoped creative memory. The missing connection was translating that approved memory into an actionable, customer-visible strategy when a new campaign is created.

Batch 476 closes that gap with a deterministic, explainable compiler:

- Maps each supported campaign objective to a suggested measurement focus (sales, leads, traffic, awareness, engagement or app installs).
- Converts eligible inherited memory into bounded test hypotheses, retaining report ID, platform, confidence and expiry.
- Excludes incomplete or expired learning rather than silently applying it.
- Flags missing audience, product, offer and CTA details before the brief is considered ready for human review.
- Adds creative direction and experiment-design guardrails.
- Explicitly prohibits causal-lift claims from imported observational memory.
- Surfaces the strategy on campaign cards with source lineage and human-review status.

## Safety and commercial boundaries

The compiler is deterministic and advisory. It does not call an LLM or a media provider, create a generation job, reserve or deduct credits, change a budget, publish content, or grant approval. Campaigns remain drafts. Production admission remains governed by existing approval, quote, brand, rights and assurance gates.

The strategy is compiled from the current project's already filtered owner-approved memory. It does not query another project, agency or client. Existing database storage is reused; no schema migration or infrastructure is added.

## Verification

New unit coverage validates objective-to-measurement mapping, evidence lineage, expiry filtering, bounded memory input, missing brief details and observational-data caveats. API coverage validates that campaign creation stores the strategy using only the current project's eligible memory. UI contract coverage validates that the campaign card displays measurement focus and sourced hypotheses.

Required release evidence: exact-head GitHub quality workflow, typecheck, build and relevant product-verification shard must pass. No production deployment or merge is part of this batch.

### Adobe Firefly Creative Production

Adobe publicly describes governed, reusable production workflows that scale approved campaign assets into channel, market and audience variants, with brand controls, templates and human review. Its enterprise material explicitly cautions that generated outputs still require accuracy, offer, pricing, legal and regulatory review.

Sources:
- https://business.adobe.com/products/firefly-business/firefly-creative-production
- https://helpx.adobe.com/sg/firefly/web/work-with-enterprise-features/creative-production/creative-production-overview.html

### Canva Magic Studio and video workflows

Canva publicly emphasizes editable video, team collaboration, brand kits and multi-format localization. Its recent MCP announcement describes generating an editable on-brand video from a brief, approving a timed production breakdown before generation, then refining the result in its editor.

Sources:
- https://www.canva.com/newsroom/news/canva-mcp-video-generation/
- https://www.canva.com/video-editor/ai/
- https://www.canva.com/newsroom/news/magic-studio/

### Competitive synthesis

Across these products, the differentiating baseline is no longer just text-to-video: competitors are combining model access, repeatable pipelines, brand governance, channel adaptation, collaboration and review. Executive Visuals' defensible opportunity is to connect those capabilities to evidence-backed creative memory, measurable campaign objectives, rights lineage, provider-cost-aware routing and customer contribution economics in one project-scoped operating system. Batch 476 implements the missing bridge from approved memory to a measurable, human-reviewable campaign strategy; it does not claim parity with competitor generation/editing capabilities that remain separately gated or unfinished.
