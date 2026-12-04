# Series Continuity Audit — Batch 307

Adds a deterministic structural audit of existing Series Producer story-bible bindings.

- Measures shot-level and per-episode continuity coverage.
- Finds missing/deleted scene and shot references (blockers).
- Finds unbound scenes/shots and missing visual reference assets (warnings).
- Finds unused bible records (informational).
- Surfaces coverage and issues directly in Series Producer.
- Adds five test scenarios to the product verification suite.

The audit checks reference structure only. It does not inspect images, assert semantic identity, call providers, spend credits, render media or publish. A clean result means ready for human review, not approved for production.
