# Live provider pricing — Batch 177

## FAL live model pricing

The authenticated `GET /api/providers/fal/pricing?model=<exact-model-id>` endpoint returns the current published per-unit price from FAL's Platform API.

The endpoint:
- Requires a server-side `FAL_KEY`.
- Allows only exact model IDs listed in `FAL_VIDEO_MODEL`, `FAL_IMAGE_MODEL`, or the comma-separated `FAL_ALLOWED_MODELS` allowlist.
- Is rate-limited per authenticated user.
- Does not submit generation requests, reserve credits, or expose credentials.
- Returns only one unambiguous exact endpoint price; missing or malformed evidence fails closed.
- Labels the result informational only. It is not the final customer price or a guaranteed quote.

FAL bills by model-specific units (for example, image, megapixel, video second, or request). Prices may change. A customer quote must still apply the product's margin, currency conversion, tax and customer credit policy. After a generation, actual provider cost must be reconciled against the exact request's billing event; a published unit price is not a substitute for actual billing evidence.

## Staging configuration

Keep `FAL_KEY` in the Render staging service's secret environment variables. Do not paste it into chat, source code, Supabase SQL, client-side configuration or GitHub. Do not enable remote execution merely to test the pricing endpoint.

No provider call is made by marketplace discovery. The live pricing lookup is an authenticated read-only request to FAL's official pricing API.
