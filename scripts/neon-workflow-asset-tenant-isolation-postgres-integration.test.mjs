import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const integration = await readFile(new URL("../scripts/neon-workflow-asset-tenant-isolation-postgres-integration.sql", import.meta.url), "utf8");

test("real PostgreSQL acceptance exercises both tenant identities through the granted asset RPCs", () => {
  assert.match(integration, /SET ROLE executive_visuals_api_login/);
  assert.match(integration, /SET ROLE executive_visuals_worker_login/);
  assert.match(integration, /register_workflow_asset_v1/);
  assert.match(integration, /list_workflow_assets_v1/);
  assert.match(integration, /get_workflow_asset_v1/);
  assert.match(integration, /CROSS_PROJECT_ASSET_LIST_LEAK/);
  assert.match(integration, /CROSS_TENANT_ASSET_GET_LEAK/);
  assert.match(integration, /WORKER_CROSS_TENANT_ASSET_GET_LEAK/);
});

test("real PostgreSQL acceptance rejects direct table access and future default grants", () => {
  assert.match(integration, /API_RUNTIME_ROLE_HAS_DIRECT_WORKFLOW_TABLE_READ/);
  assert.match(integration, /WORKER_RUNTIME_ROLE_HAS_DIRECT_WORKFLOW_TABLE_ACCESS/);
  assert.match(integration, /WORKER_DIRECT_UPLOAD_INTENT_READ_SUCCEEDED/);
  assert.match(integration, /WORKFLOW_DEFAULT_SELECT_GRANTS_REMAIN/);
  assert.match(integration, /has_table_privilege/);
  assert.match(integration, /pg_default_acl/);
});

test("the acceptance uses isolated deterministic fixtures and does not delete or alter existing records", () => {
  assert.match(integration, /batch-274/);
  assert.doesNotMatch(integration, /DROP TABLE|TRUNCATE|DELETE FROM|ALTER TABLE/i);
});
