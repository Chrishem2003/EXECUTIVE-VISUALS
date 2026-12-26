# Batch 376 — complete campaign copy compliance scanning

## Change
The deterministic campaign copy preflight now scans generated production notes in addition to product/promise/evidence/CTA fields, hooks, captions and script beats.

## Why it matters
Production notes can contain on-screen claims, creator talking points, supers, disclosures and direction that influence the final published asset. Leaving them outside the audit created a gap where prohibited brand terms and substantiation-sensitive claims could pass the copy gate.

## Regression coverage
- Prohibited terms in production notes create a blocker.
- Absolute or regulated-sounding claims in production notes require human substantiation review.
- Existing channel, hook, caption, script beat, missing-evidence and missing-CTA tests remain intact.
- The existing `verify:campaign-copy-compliance` command runs the focused suite and is already part of `verify:batch:06`.

## Safety
This is a deterministic preflight only. It does not assert legal compliance, verify factual truth, approve creative work, spend credits or publish content. Human review remains mandatory.
