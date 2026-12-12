# Clean staging migration runner verification status

The first PostgreSQL 17/18 workflow attempt exposed a unit-test defect in the nested transaction-control detector. The detector has been corrected to detect transaction statements after preceding SQL commands, and the tests now include migrations with leading SQL comments.

The original run is retained as failed evidence; it is not relabeled successful. A fresh pull-request workflow run must pass before the live staging database is eligible for schema application.

The live Neon database `executive_visuals_clean` remains empty and unchanged pending acceptance.
