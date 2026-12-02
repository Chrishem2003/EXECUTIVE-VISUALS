import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const migration=await readFile(new URL("../../database/neon/migrations/0016_durable_workflow_asset_registry.sql",import.meta.url),"utf8");

test("creates a private asset registry with tenant-bound object paths and integrity metadata",()=>{
 assert.match(migration,/CREATE TABLE executive_visuals\.workflow_assets/i);
 assert.match(migration,/owner_id uuid NOT NULL[\s\S]*?project_id uuid NOT NULL/i);
 assert.match(migration,/object_path LIKE owner_id::text \|\| '\/' \|\| project_id::text \|\| '\/' \|\| id::text/i);
 assert.match(migration,/byte_size bigint NOT NULL CHECK \(byte_size BETWEEN 1 AND 262144000\)/i);
 assert.match(migration,/sha256 text NOT NULL CHECK \(sha256 ~ '\^\[a-f0-9\]\{64\}\$'\)/i);
 assert.match(migration,/state text NOT NULL DEFAULT 'ready'[\s\S]*?'quarantined','deleted'/i);
});

test("registers assets idempotently and refuses changed identity or checksum",()=>{
 assert.match(migration,/ON CONFLICT\(id\) DO NOTHING/i);
 assert.match(migration,/WORKFLOW_ASSET_IDEMPOTENCY_CONFLICT/i);
 assert.match(migration,/v_inserted=0/i);
});

test("asset lookup is owner and project scoped and exposes only ready assets",()=>{
 assert.match(migration,/WHERE a\.id=p_asset_id AND a\.owner_id=p_owner_id AND a\.project_id=p_project_id AND a\.state='ready'/i);
});

test("grants only the required asset RPCs and no direct table access",()=>{
 assert.match(migration,/GRANT EXECUTE ON FUNCTION executive_visuals\.register_workflow_asset_v1[\s\S]*?TO executive_visuals_api_login/i);
 assert.match(migration,/GRANT EXECUTE ON FUNCTION executive_visuals\.get_workflow_asset_v1[\s\S]*?TO executive_visuals_api_login,executive_visuals_worker_login/i);
 assert.match(migration,/GRANT EXECUTE ON FUNCTION executive_visuals\.quarantine_workflow_asset_v1[\s\S]*?TO executive_visuals_worker_login/i);
 assert.doesNotMatch(migration,/GRANT\s+(?:SELECT|INSERT|UPDATE|DELETE|ALL)\s+ON\s+executive_visuals\.workflow_assets/i);
 assert.match(migration,/REVOKE ALL ON FUNCTION[\s\S]*?FROM PUBLIC/i);
});

test("clean Neon migration acceptance covers the durable workflow worker PR stack",async()=>{
 const workflow=await readFile(new URL("../../.github/workflows/neon-clean-staging-migrations.yml",import.meta.url),"utf8");
  assert.ok(workflow.includes("feat/neon-durable-workflow-execution-2026-11-30"));
  assert.ok(workflow.includes("feat/neon-durable-workflow-worker-2026-11-30"));
  assert.ok(workflow.includes('"database/neon/migrations/**"'));
  assert.ok(workflow.includes('"server/neon-workflow-node-executor.mjs"'));
  assert.ok(workflow.includes('"server/tests/neon-workflow-node-executor.test.mjs"'));
  assert.ok(workflow.includes("Apply all numbered migrations from an empty database"));
  assert.ok(workflow.includes("Verify workflow execution creation, fencing, checkpoints and role grants"));
});
