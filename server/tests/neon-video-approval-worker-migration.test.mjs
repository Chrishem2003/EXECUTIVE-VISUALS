import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migrationPath = new URL("../../database/neon/migrations/0028_video_approval_worker_snapshot_read.sql", import.meta.url);

test("Neon worker can read approved production snapshots only through the scoped SECURITY DEFINER RPC", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.match(sql, /revoke all on function executive_visuals\.get_video_generation_approval_v1\(uuid,uuid,uuid\) from public/i);
  assert.match(sql, /grant execute on function executive_visuals\.get_video_generation_approval_v1\(uuid,uuid,uuid\)\s+to executive_visuals_worker_login/i);
  assert.doesNotMatch(sql, /grant\s+(?:select|insert|update|delete|all)\s+on\s+executive_visuals\.(?:video_generation_approvals|video_generation_approval_shots)/i);
});

test("worker snapshot grant migration is transactional and changes no API privileges", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.match(sql, /^begin;/i);
  assert.match(sql, /commit;\s*$/i);
  assert.doesNotMatch(sql, /to executive_visuals_api_login/i);
  assert.doesNotMatch(sql, /to public/i);
});
