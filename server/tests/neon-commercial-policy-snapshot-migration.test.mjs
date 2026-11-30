import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(new URL("../../database/neon/migrations/0012_video_commercial_policy_snapshots.sql", import.meta.url), "utf8");

test("Neon commercial policy snapshot migration is additive and bounded", () => {
  assert.match(migration, /add column if not exists commercial_policy_snapshot jsonb/i);
  assert.match(migration, /commercial_policy_snapshot is null or/i);
  assert.match(migration, /jsonb_typeof\(commercial_policy_snapshot\)='object'/i);
  assert.match(migration, /octet_length\(commercial_policy_snapshot::text\)<=8192/i);
  assert.match(migration, /commercial_policy_snapshot=v_policy/i);
  assert.match(migration, /VIDEO_COMMERCIAL_POLICY_SNAPSHOT_REQUIRED/);
  assert.match(migration, /VIDEO_COMMERCIAL_POLICY_SNAPSHOT_CONFLICT/);
  assert.match(migration, /get_video_generation_approval_for_enqueue_v1/);
  assert.ok(migration.includes("revoke all on function executive_visuals.enqueue_approved_video_generation_v1"));
  assert.doesNotMatch(migration, /\b(drop\s+table|truncate\s+table|delete\s+from)\b/i);
});
