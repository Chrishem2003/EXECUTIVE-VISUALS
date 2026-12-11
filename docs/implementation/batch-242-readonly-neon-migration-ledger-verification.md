# Batch 242 — read-only Neon migration ledger verification

## Change

Adds `npm run verify:neon-migration-ledger` to compare the deployed staging migration ledger with the source-controlled Neon SQL files.

The verifier:
- reads only `executive_visuals.schema_migrations` inside an explicit PostgreSQL `BEGIN READ ONLY` transaction;
- validates migration filenames, contiguous source and applied versions, and duplicate records;
- computes the Git blob SHA-1 for each applied migration source file and compares it to the recorded `source_git_blob_sha`;
- fails closed when an applied migration has no source file or its contents have drifted;
- reports source-controlled migrations that are not yet applied without applying them.

It uses the direct (unpooled) PostgreSQL connection and never creates a schema/table, changes migration history, or executes migration SQL.

## Regression coverage

Tests cover exact source/ledger matches, unapplied migrations, missing source files, SHA drift, malformed/duplicate rows, version gaps and the read-only transaction boundary.

## Staging finding that motivated this batch

The isolated staging database has 13 applied migration records through `0013_batch_178_audio_localization_vector_artifacts.sql`. The open Batch 237 branch contains the exact source files for migrations 0010–0013, plus later unapplied migrations 0014–0021. Current `main` contains only 0001–0009. This verifier makes that source-control gap detectable before future migration work.

## Safety

Source, tests and documentation only. No connection string, secret, environment variable, database write, migration, provider request, paid resource, deployment, restart, merge or deletion was performed.
