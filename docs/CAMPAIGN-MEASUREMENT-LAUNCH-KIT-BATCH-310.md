# Batch 310 — Campaign Measurement Launch Kit

## Customer value
The campaign handoff creates channel-specific UTM destination links from the same delivery pack used to plan creative variants. Customers can send each channel's asset to its matching tracked landing page and export the complete link sheet for their media buyer or analytics team.

## UTM contract
- `utm_source`: normalized delivery channel.
- `utm_medium`: customer-selected medium (defaults to `paid_social`).
- `utm_campaign`: normalized campaign name (defaults to product name).
- `utm_content`: normalized channel template name.
- `utm_id`: optional customer-supplied stable campaign identifier.

Existing destination query parameters and URL fragments are preserved; existing UTM values are replaced to avoid duplicate attribution keys. Destinations must be public HTTPS URLs without embedded credentials.

## Deliverables
- Browser-side deterministic URL builder.
- One unique tracking link per enabled campaign delivery template.
- Copyable links and CSV export.
- CSV escaping and spreadsheet-formula-injection protection.
- Nine focused tests, included in product verification batch 06.

## Explicit measurement boundary
This feature generates measurement-ready links; it does not collect page visits, purchases, ad spend, consent or conversion events. It does not connect to Meta, TikTok, Google Ads or analytics accounts and must not display estimated link clicks or ROAS as observed performance. Actual attribution dashboards require separately implemented, privacy-reviewed event collection and platform integration.
