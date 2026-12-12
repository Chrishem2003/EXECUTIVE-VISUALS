# Batch 329 — Product Page Intelligence for Campaign Creation

## Purpose

Reduce campaign setup friction by turning a public product page into a source-linked product profile that can seed the channel-aware campaign planner.

## Included

- Authenticated, project-scoped product-page preview endpoint.
- Reuses the existing public-HTTPS research fetcher with DNS resolution checks, private/reserved IP rejection, pinned request addresses, redirect revalidation, response size limits and timeouts.
- Extracts Product/ProductGroup JSON-LD, Open Graph and common product metadata: product name, brand, description, SKU, listed price/currency, availability and public image URLs.
- Stores the imported profile on the open timeline with undo/revision persistence.
- Product name can seed the campaign planner's product field when no saved campaign plan exists.
- UI preserves the source URL, fetch time and image references for human review.
- Audit event records source host and limited extraction metadata, not full source-page contents.

## Evidence and rights boundaries

Product-page content is untrusted source material. Imported copy is not an approved advertising claim, price is not guaranteed current, availability can change, and page ownership does not establish reuse rights for images. The feature does not download third-party images, infer audience, certify claims, generate ads, reserve credits or publish campaigns. The user must verify facts, claims, pricing, rights and placement suitability before production.

Pages that block automated access, require authentication, or expose insufficient product metadata may not import; manual brief entry remains available.
