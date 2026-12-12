import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sql = await readFile(new URL("../../database/neon/migrations/0025_revoke_workflow_asset_direct_reads.sql", import.meta.url), "utf8");

test("revokes direct workflow table reads from both runtime roles", () => {
  for (const table of ["workflow_assets", "workflow_runs", "workflow_node_runs", "workflow_cancellation_requests"]) {
    assert.ok(sql.includes("executive_visuals." + table));
  }
  assert.match(sql, /REVOKE SELECT ON TABLE\s+executive_visuals\.workflow_assets/);
  assert.match(sql, /FROM executive_visuals_api_login, executive_visuals_worker_login/);
  assert.match(sql, /has_table_privilege\(/);
  assert.match(sql, /ALTER DEFAULT PRIVILEGES FOR ROLE executive_visuals_owner IN SCHEMA executive_visuals/);
  assert.match(sql, /WORKFLOW_DEFAULT_TABLE_READ_NOT_REVOKED/);
  assert.match(sql, /WORKFLOW_INTERNAL_TABLE_READ_NOT_REVOKED/);
  assert.match(sql, /'SELECT'/);
  assert.doesNotMatch(sql, /DROP TABLE|TRUNCATE|DELETE FROM/i);
});

test("keeps owner/project-scoped RPCs as the supported access path", () => {
  assert.doesNotMatch(sql, /CREATE OR REPLACE FUNCTION|DROP FUNCTION|REVOKE EXECUTE/i);
});
