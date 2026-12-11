# Runway live image model discovery

**Status:** read-only provider catalog discovery; no image generation or credit spending.

The adapter calls Runway Dev GET `/v1/model_catalog` with `includeSchema=true`, `includePrice=true`, and a documented endpoint filter. It requires both `RUNWAY_IMAGE_CATALOG_ENABLED=true` and `RUNWAY_IMAGE_ALLOW_REMOTE=true`, plus a server-side Runway API key. The call is bounded by a timeout and a 3 MiB response limit.

Provider admission is reported separately from Executive Visuals execution readiness. A provider entry marked `available` is not executable unless this repository also has an implemented adapter. Nano Banana 3 and all other Runway image entries remain `catalog_available_adapter_pending` until this repository implements generation, task polling, private output ingestion, and actual-cost settlement with conformance tests.

Source: [Runway Dev API reference — List available models](https://docs.dev.runwayml.com/api/).

No live provider call, generation, credit spend, credential change, storage write, database migration, deployment or production change was performed by the tests.