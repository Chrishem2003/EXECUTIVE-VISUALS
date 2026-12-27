# Batch 388 — credit grant relay transport integrity

## Customer and financial risk
The cross-database credit-pack relay is the handoff between a verified payment/credit grant in Supabase and the isolated Neon execution wallet. A malformed endpoint, oversized or invalid RPC response, or unbounded network wait could stall the relay or make recovery harder. The existing immutable idempotency key remains the source of duplicate-grant protection; this batch hardens the transport around it.

## Delivered
- Parse and validate the Supabase endpoint as a public HTTPS origin.
- Reject credentials, IP literals, localhost and local-only hostnames, query strings, fragments, paths and nonstandard ports.
- Bound server credential length and reject CR/LF header injection.
- Validate bounded request timeouts and apply an AbortController to each RPC.
- Use redirect:error so service credentials are not forwarded through redirects.
- Bound RPC response bodies to 256 KiB and reject malformed JSON.
- Return generic database errors without forwarding raw server response details.
- Reject claim responses larger than the requested batch.
- Preserve the same payment-derived idempotency key across retries and acknowledgement loss.
- Add regression coverage for endpoint, timeout, payload and error boundaries.

## Verification
```sh
npm run verify:generation-credit-grant-outbox
npm run typecheck
npm run build
```

## Safety
Relay transport validation only. The batch does not issue a credit grant itself, change the Neon ledger, change the Supabase outbox schema, retry existing production rows, initiate payments, activate checkout, alter customer subscriptions, or touch provider credentials. No migrations, staging writes, production changes, paid infrastructure or deployments.
