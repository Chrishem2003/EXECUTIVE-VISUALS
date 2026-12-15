import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(new URL("../../database/neon/migrations/0030_durable_workflow_asset_registry.sql", import.meta.url), "utf8");

test("stores bounded tenant-scoped asset metadata with strict object identity", () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS executive_visuals\.workflow_assets/);
  assert.match(migration, /CREATE INDEX IF NOT EXISTS ev_workflow_assets_owner_project_created/);
  assert.match(migration, /owner_id uuid NOT NULL/);
  assert.match(migration, /project_id uuid NOT NULL/);
  assert.match(migration, /byte_size bigint NOT NULL CHECK \(byte_size BETWEEN 1 AND 262144000\)/);
  assert.match(migration, /sha256 text NOT NULL CHECK \(sha256 ~ '\^\[a-f0-9\]\{64\}\$'\)/);
  assert.match(migration, /object_path LIKE owner_id::text \|\| '\/' \|\| project_id::text \|\| '\/' \|\| id::text \|\| '\/%'/);
});

test("denies direct table access and exposes only role-scoped RPCs", () => {
  assert.match(migration, /REVOKE ALL ON TABLE executive_visuals\.workflow_assets FROM PUBLIC, executive_visuals_api_login, executive_visuals_worker_login/);
  assert.match(migration, /REVOKE ALL ON FUNCTION executive_visuals\.register_workflow_asset_v1[\s\S]*?FROM PUBLIC/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION executive_visuals\.register_workflow_asset_v1[\s\S]*?TO executive_visuals_api_login/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION executive_visuals\.get_workflow_asset_v1[\s\S]*?TO executive_visuals_api_login,executive_visuals_worker_login/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION executive_visuals\.quarantine_workflow_asset_v1[\s\S]*?TO executive_visuals_worker_login/);
  assert.match(migration, /SECURITY DEFINER[\s\S]*?SET search_path=pg_catalog,executive_visuals,pg_temp/);
});

test("registration is bounded, idempotent and refuses mismatched tenant or object metadata", () => {
  assert.match(migration, /p_object_path NOT LIKE p_owner_id::text \|\| '\/' \|\| p_project_id::text \|\| '\/' \|\| p_asset_id::text \|\| '\/%'/);
  assert.match(migration, /ON CONFLICT\(id\) DO NOTHING/);
  assert.match(migration, /WORKFLOW_ASSET_IDEMPOTENCY_CONFLICT/);
  assert.match(migration, /p_byte_size IS NULL OR p_byte_size NOT BETWEEN 1 AND 262144000/);
  assert.match(migration, /p_sha256 IS NULL OR p_sha256 !~ '\^\[a-f0-9\]\{64\}\$'/);
});

test("lookup and quarantine are scoped by asset, owner and project", () => {
  assert.match(migration, /WHERE a\.id=p_asset_id AND a\.owner_id=p_owner_id AND a\.project_id=p_project_id AND a\.state='ready'/);
  assert.match(migration, /WHERE id=p_asset_id AND owner_id=p_owner_id AND project_id=p_project_id AND state='ready'/);
  assert.match(migration, /state='quarantined'/);
});


test("migration safely reuses an already-provisioned asset registry", () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS executive_visuals\\.workflow_assets/);
  assert.match(migration, /CREATE INDEX IF NOT EXISTS ev_workflow_assets_owner_project_created/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION executive_visuals\\.register_workflow_asset_v1/);
  assert.doesNotMatch(migration, /\\b(?:DROP TABLE|TRUNCATE)\\b/i);
});
