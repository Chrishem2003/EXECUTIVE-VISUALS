# Batch 389 — subscription entitlement reader trust boundaries

## Customer and commercial risk
Every paid generation request depends on resolving one verified, current subscription for the authenticated owner. The server-only reader previously accepted endpoint forms beyond a trusted Supabase origin and checked response size only after fully buffering the body. It also accepted unbounded service credential strings. Those are avoidable network, memory and secret-handling risks at a billing authorization boundary.

## Delivered
- Require a bounded service-role credential and reject CR/LF header injection.
- Validate the Supabase URL as a root HTTPS origin with no credentials, path, query, fragment, IP literal, local-only hostname or nonstandard port.
- Preserve explicit localhost HTTP support for local development only.
- Continue to use redirect:error and bounded abort timeouts.
- Stream and cap entitlement lookup responses at 128 KiB before buffering.
- Reject oversized, malformed and ambiguous responses with fail-closed subscription lookup errors.
- Add regression coverage for endpoint validation, local development, credential boundaries, streaming limits, malformed JSON, redirect handling and timeout behavior.

## Verification
```sh
node --test server/tests/subscription-entitlements.test.mjs
npm run typecheck
npm run build
```

## Safety
Read-only subscription lookup hardening. No subscription mutation, credit grant, checkout activation, payment, entitlement publication, migration, staging write, production change, credential rotation, paid infrastructure or deployment.
