# Batch 385 — campaign tracking export integrity

## Customer and commercial risk
Campaign UTM links are the handoff between generated creative and downstream measurement. Previously, link generation accepted IP-literal and some local-only hosts, and two deliverables whose names normalized to the same UTM identity could produce indistinguishable tracking. CSV export also checked only for an `https://` prefix, not a parsed public-host URL or unique deliverable identity.

## Delivered
- Centralize public HTTPS destination validation for link generation and CSV export.
- Reject embedded credentials, IPv4/IPv6 literals, single-label hosts, localhost, `.local`, `.internal` and `.home.arpa` destinations.
- Bound destination URLs to 2,048 characters.
- Require unique channel/template identities after the same normalization used in UTM parameters, preventing collisions such as `Instagram-Reel` and `Instagram Reel`.
- Validate CSV rows with parsed HTTPS destinations, bounded channel/template metadata and unique identities.
- Preserve CSV quoting and spreadsheet-formula neutralization.
- Keep the feature as a link builder/exporter only; it does not fetch URLs or claim to collect traffic/conversion data.

## Verification
```sh
npm run verify:campaign-tracking-links
npm run typecheck
npm run build
```

Exact-head CI is required before acceptance. No analytics data is imported, no customer records are changed, no provider calls or credit operations occur, and no campaigns are scheduled or published. No migrations, staging writes, production changes, paid infrastructure or deployment are included.
