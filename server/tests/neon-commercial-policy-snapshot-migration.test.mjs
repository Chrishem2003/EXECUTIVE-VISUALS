import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(new URL("../../database/neon/migrations/0011_video_commercial_policy_snapshots.sql", import.meta.url), "utf8");
const verifier = await readFile(new URL("../../scripts/verify-neon-video-approval-bridge-postgres.sql", import.meta.url), "utf8");
const repository = await readFile(new URL("../neon-postgres-video-approvals.mjs", import.meta.url), "utf8");
const quotePolicy = await readFile(new URL("../neon-customer-credit-policy.mjs", import.meta.url), "utf8");

test("Neon commercial policy snapshot migration is additive and bounded", () => {
  assert.match(migration, /add column if not exists commercial_policy_snapshot jsonb/i);
  assert.match(migration, /commercial_policy_snapshot is null or/i);
  assert.match(migration, /jsonb_typeof\(commercial_policy_snapshot\)='object'/i);
  assert.match(migration, /octet_length\(commercial_policy_snapshot::text\)<=8192/i);
  assert.doesNotMatch(migration, /\b(drop\s+table|truncate\s+table|delete\s+from)\b/i);
});

test("Neon approval bridge persists and reuses the immutable policy snapshot", () => {
  assert.match(repository, /commercial_policy_snapshot/);
  assert.match(repository, /commercialPolicySnapshot/);
  assert.match(repository, /commercialPolicySnapshot\?JSON\.stringify\(commercialPolicySnapshot\):null/);
  assert.match(repository, /Persisted Neon provider reservation is missing its immutable commercial pricing snapshot/);
  assert.match(quotePolicy, /const persisted = shot\?\.commercialPolicySnapshot/);
  assert.match(quotePolicy, /const policy = persisted \|\| configured/);
  assert.match(quotePolicy, /priceProviderOperation/);
});

test("Neon staging readiness verifier requires the commercial snapshot column and constraint", () => {
  assert.match(verifier, /NEON_COMMERCIAL_POLICY_SNAPSHOT_COLUMN_MISSING/);
  assert.match(verifier, /NEON_COMMERCIAL_POLICY_SNAPSHOT_CONSTRAINT_MISSING/);
});
