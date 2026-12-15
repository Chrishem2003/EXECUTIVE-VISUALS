import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = async name => readFile(new URL("../migrations/postgres/" + name, import.meta.url), "utf8");

test("core PostgreSQL RLS migration scopes policies to transaction-local authenticated actor", async () => {
  const sql = await migration("0002-core-application-rls.sql");
  assert.match(sql, /current_setting\('app\.current_user_id', true\)/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION executive_visuals_core\.project_access_role[\s\S]*SECURITY DEFINER[\s\S]*SET search_path = pg_catalog, executive_visuals_core/);
  assert.match(sql, /ALTER TABLE executive_visuals_core\.%I ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /CREATE POLICY projects_member_select[\s\S]*project_can_read\(id\)/);
  assert.match(sql, /CREATE POLICY projects_owner_insert[\s\S]*owner_id = executive_visuals_core\.current_actor_id\(\)/);
  assert.match(sql, /CREATE POLICY project_members_owner_delete[\s\S]*project_access_role\(project_id\) = 'owner'/);
  assert.match(sql, /guard_tenant_scope_immutable/);
  assert.match(sql, /REVOKE ALL ON TABLE executive_visuals_core\.schema_migrations FROM PUBLIC/);
  assert.match(sql, /0002_core_application_rls/);
});

test("core PostgreSQL runtime role is non-owner, non-login and has least-privilege grants", async () => {
  const sql = await migration("0002a-core-application-runtime-role-grants.sql");
  assert.match(sql, /CREATE ROLE ev_core_app NOLOGIN NOSUPERUSER[\\s\\S]*NOBYPASSRLS/);
  assert.match(sql, /GRANT USAGE ON SCHEMA executive_visuals_core TO ev_core_app/);
  assert.match(sql, /GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES/);
  assert.match(sql, /REVOKE ALL ON TABLE executive_visuals_core\\.schema_migrations FROM ev_core_app/);
  assert.match(sql, /REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA executive_visuals_core FROM PUBLIC/);
  assert.match(sql, /GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA executive_visuals_core TO ev_core_app/);
  assert.match(sql, /0002a_core_application_runtime_role_grants/);
});

test("core PostgreSQL worker migration fences claims, renewals, settlements and recovery", async () => {
  const sql = await migration("0004-core-worker-leases.sql");
  for (const fn of [
    "claim_next_job_v1",
    "renew_job_lease_v1",
    "assert_job_lease_v1",
    "settle_job_v1",
    "recover_expired_jobs_v1",
    "request_job_cancellation_v1"
  ]) assert.ok(sql.includes(fn), "missing worker lease function " + fn);
  assert.match(sql, /FOR UPDATE SKIP LOCKED/);
  assert.match(sql, /lease_token/);
  assert.match(sql, /lease_expires_at/);
  assert.match(sql, /REVOKE ALL ON FUNCTION executive_visuals_core\.claim_next_job_v1/);
  assert.match(sql, /0004_core_worker_leases/);
});

test("core PostgreSQL runtime migration preserves large media sizes and append-only usage events", async () => {
  const sql = await migration("0003-core-runtime-persistence.sql");
  assert.match(sql, /assets ALTER COLUMN byte_size TYPE BIGINT/);
  assert.match(sql, /model_usage_events ALTER COLUMN estimated_cost_micros TYPE BIGINT/);
  assert.match(sql, /DROP POLICY IF EXISTS model_usage_events_project_update/);
  assert.match(sql, /DROP POLICY IF EXISTS model_usage_events_project_delete/);
  assert.match(sql, /0003_core_runtime_persistence/);
});
