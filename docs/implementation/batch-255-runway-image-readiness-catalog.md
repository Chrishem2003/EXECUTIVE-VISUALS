# Batch 255 — expose Nano Banana 3 without false execution readiness

## Product behavior
When the image provider selector is explicitly set to `runway`, the provider catalog now surfaces the verified Nano Banana 3 model profile and published pricing metadata.

The model is deliberately marked `adapter_required`, `available: false`, and `executable: false`. The provider itself remains disabled and advertises no executable image capability. A configured Runway key or remote opt-in cannot change that status.

## Why
Batch 254 verified the published Nano Banana 3 price schedule and request limits, but explicitly deferred the generation adapter. Before this batch, the provider catalog did not surface the model at all. Showing the model with an explicit non-executable state closes that discovery gap without implying that generation, private output ingestion, durable task tracking or actual-cost settlement is available.

## Acceptance
- Runway image selection exposes the exact `nano_banana_3` catalog entry.
- The model remains disabled even when credentials, image gateway enablement and remote opt-in flags are present.
- `image.generate` cannot resolve to the Runway provider.
- Gemini and generic image gateway catalogs do not incorrectly display the Runway model.
- Provider credentials remain absent from serialized catalog output.

No provider request, paid generation, credit reservation, storage write, migration, deployment or production change is performed.
