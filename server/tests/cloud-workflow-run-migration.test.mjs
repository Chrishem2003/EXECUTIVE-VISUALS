import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sql = await readFile(new URL("../../supabase/migrations/20261130180000_atomic_workflow_run_enqueue.sql", import.meta.url), "utf8");

test("workflow enqueue is one transaction and creates queue, run, nodes and event atomically", () => {
  assert.match(sql.trimStart(), /^BEGIN;/);
  assert.match(sql.trimEnd(), /COMMIT;$/);
  assert.match(sql, /INSERT INTO executive_visuals\.jobs/);
  assert.match(sql, /INSERT INTO executive_visuals\.workflow_runs/);
  assert.match(sql, /INSERT INTO executive_visuals\.workflow_node_runs/);
  assert.match(sql, /INSERT INTO executive_visuals\.job_events/);
  assert.equal((sql.match(/CREATE OR REPLACE FUNCTION/g) || []).length, 2);
});

test("workflow enqueue validates owner/editor scope, source revision and duplicate node IDs", () => {
  assert.match(sql, /v_workflow\.revision IS DISTINCT FROM p_workflow_revision/);
  assert.match(sql, /p\.owner_id = p_owner_id/);
  assert.match(sql, /pm\.member_id = p_owner_id[\s\S]*?pm\.role = 'editor'/);
  assert.match(sql, /count\(DISTINCT n\.value->>'nodeId'\)/);
  assert.match(sql, /WORKFLOW_RUN_SOURCE_REVISION_CONFLICT/);
  assert.match(sql, /WORKFLOW_RUN_ACCESS_DENIED/);
});

test("workflow enqueue is idempotent and restricted to the server service role", () => {
  assert.match(sql, /pg_advisory_xact_lock\(hashtextextended\(p_run_id::text, 0\)\)/);
  assert.match(sql, /idempotency_key = 'workflow-run:'/);
  assert.match(sql, /WORKFLOW_RUN_IDEMPOTENCY_CONFLICT/);
  assert.match(sql, /WORKFLOW_RUN_NODE_REPLAY_CONFLICT/);
  assert.match(sql, /r\.node_id = n\.value->>'nodeId'/);
  assert.equal(/r\.status = n\.value->>'status'/.test(sql), false);
  assert.match(sql, /SECURITY DEFINER/);
  assert.match(sql, /SET search_path = pg_catalog, executive_visuals/);
  assert.match(sql, /REVOKE ALL ON FUNCTION[\s\S]*FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION[\s\S]*TO service_role/);
  assert.match(sql, /workflow_run_enqueue_readiness_v1/);
  assert.match(sql, /NOTIFY pgrst, 'reload schema'/);
  assert.match(sql, /to_regprocedure\('executive_visuals\.create_workflow_run_v1/);
});

test("workflow enqueue migration is additive and contains no destructive statements", () => {
  assert.equal(/\bDROP\s+(TABLE|SCHEMA|COLUMN|FUNCTION)\b/i.test(sql), false);
  assert.equal(/\bTRUNCATE\b/i.test(sql), false);
  assert.equal(/\bDELETE\s+FROM\b/i.test(sql), false);
});
