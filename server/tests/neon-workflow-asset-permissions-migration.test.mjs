import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sql = await readFile(new URL("../../database/neon/migrations/0025_revoke_workflow_asset_direct_reads.sql", import.meta.url), "utf8");

test("revokes direct asset table reads from both runtime roles", () => {
  assert.match(sql, /REVOKE SELECT ON TABLE executive_visuals\.workflow_assets/);
  assert.match(sql, /FROM executive_visuals_api_login, executive_visuals_worker_login/);
  assert.match(sql, /has_table_privilege\(/);
  assert.match(sql, /WORKFLOW_ASSET_DIRECT_TABLE_READ_NOT_REVOKED/);
  assert.match(sql, /'SELECT'/);
  assert.doesNotMatch(sql, /DROP TABLE|TRUNCATE|DELETE FROM/i);
});

test("keeps owner/project-scoped RPCs as the supported access path", () => {
  assert.match(sql, /SECURITY DEFINER/i) === false;
  assert.doesNotMatch(sql, /DROP FUNCTION|REVOKE EXECUTE/i);
});
