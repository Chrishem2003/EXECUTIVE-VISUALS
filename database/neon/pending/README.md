# Deferred Neon operator-review evidence migration

This SQL is intentionally kept outside the numbered migration directory.

The evidence migration references:
- executive_visuals.video_transformation_submission_receipts
- executive_visuals.video_transformation_submission_operator_reviews

Neither prerequisite table is created by the currently reconciled Neon migration history. The current staging database also does not contain these tables. The application tree contains an isolated operator-review API factory, but no matching Neon repository/runtime wiring was found in the current integration branch.

Do not move this SQL into the numbered migration sequence or apply it until a separately reviewed batch adds the prerequisite receipt/review schema, a tenant-scoped repository implementation, runtime wiring, and PostgreSQL integration coverage.

This is a release blocker for operator-review evidence, not for the core video workflow migration sequence.
