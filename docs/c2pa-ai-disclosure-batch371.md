# Batch 371 — C2PA AI Model Disclosure

## Purpose

Extend the existing Content Credentials pipeline with the C2PA-standard `c2pa.ai-disclosure` assertion. This makes the AI model recorded by an actual processing execution available as machine-readable provenance in a signed derivative.

## Behavior

- The local and cloud AI image/video upscaling executors pass the model name returned by the processing adapter to the C2PA preservation path.
- The preservation path adds `c2pa.ai-disclosure` only when an explicit model disclosure is supplied.
- The assertion uses the standard generic model type `c2pa.types.model` and the execution-reported model name. It does not infer a model from a user prompt, provider label, or guessed default.
- Optional model identifier, scientific domain and human-oversight level are accepted only when explicitly supplied and bounded. Human oversight values are restricted to the C2PA vocabulary.
- The verifier extracts a bounded public summary from the active manifest and returns model type/name, optional identifier, scientific domain and human oversight level. Arbitrary assertion metadata is not exposed.
- If the installed SDK cannot add the requested standard assertion, signing fails closed. The original derivative remains unchanged.
- Existing checksum, source ingredient, signer, validation, cancellation and atomic replacement controls remain in force.

## Trust and privacy boundaries

A signed AI disclosure means the assertion is included in a signed C2PA claim. It does not independently prove that the named model was used, prove the truth of every model field, establish signer trust, or establish factual accuracy. The source is the processing adapter's execution result; production trust still depends on the configured signer and trust policy.

Human oversight is not guessed. No oversight level is written unless a verified workflow decision explicitly supplies one. Prompts, customer content, provider credentials and arbitrary metadata are not copied into the assertion or the public inspection summary.

## Verification

`npm run verify:provenance` includes:
- a verifier unit test for bounded AI disclosure extraction and metadata redaction;
- a real CAI SDK signing and verification round-trip with `c2pa.ai-disclosure`;
- a local AI-upscale execution round-trip proving that the adapter-reported model is embedded in the published derivative;
- fail-closed tests for incomplete disclosure and SDKs without assertion support.

No production keys, trust anchors, deployments, migrations, paid services or provider calls are configured by this batch.
