import test from "node:test";
import assert from "node:assert/strict";
import { inspectCorePostgresSchema } from "../core-postgres-schema-readiness.mjs";

const RLS_TABLES = [
  "users", "projects", "project_workspace_documents", "project_members",
  "assets", "workflows", "jobs", "workflow_runs", "workflow_node_runs",
  "job_events", "model_usage_events"
];
const complete = Object.fromEntries([
  "schema_migrations", "users", "projects", "project_workspace_documents",
  "project_members", "assets", "workflows", "jobs", "workflow_runs",
  "workflow_node_runs", "job_events", "model_usage_events", "claim_next_job_v1",
  "renew_job_lease_v1", "settle_job_v1", "recover_expired_jobs_v1"
].map((key) => [key, true]));
complete.rls_status = RLS_TABLES.map((table) => ({ table, rlsEnabled: true, policyCount: 1 }));
complete.runtime_role_safe = true;

function poolFor(row) {
  const calls = [];
  return {
    calls,
    async query(sql) {
      calls.push(sql);
      return { rows: [row] };
    }
  };
}

test("core PostgreSQL startup accepts all repository relations with tenant RLS policies", async () => {
  const pool = poolFor(complete);
  const result = await inspectCorePostgresSchema(pool);
  assert.equal(result.ready, true);
  assert.deepEqual(result.missingRelations, []);
  assert.deepEqual(result.missingRlsRelations, []);
  assert.deepEqual(result.missingRlsPolicies, []);
  assert.deepEqual(result.missingRuntimeRolePrivileges, []);
  assert.deepEqual(result.missingWorkerFunctions, []);
  assert.equal(pool.calls.length, 1);
  assert.match(pool.calls[0], /to_regclass/);
  assert.match(pool.calls[0], /pg_policies/);
});

test("startup reports every missing runtime relation", async () => {
  const row = { ...complete, workflow_runs: false, workflow_node_runs: false, job_events: false };
  const result = await inspectCorePostgresSchema(poolFor(row));
  assert.equal(result.ready, false);
  assert.deepEqual(result.missingRelations, ["workflow_runs", "workflow_node_runs", "job_events"]);
});

test("startup blocks when any required tenant table has row-level security disabled", async () => {
  const row = {
    ...complete,
    rls_status: complete.rls_status.map((item) =>
      item.table === "assets" ? { ...item, rlsEnabled: false } : item
    )
  };
  const result = await inspectCorePostgresSchema(poolFor(row));
  assert.equal(result.ready, false);
  assert.deepEqual(result.missingRlsRelations, ["assets"]);
});

test("startup blocks when a tenant table has no row-level security policy", async () => {
  const row = {
    ...complete,
    rls_status: complete.rls_status.map((item) =>
      item.table === "workflow_runs" ? { ...item, policyCount: 0 } : item
    )
  };
  const result = await inspectCorePostgresSchema(poolFor(row));
  assert.equal(result.ready, false);
  assert.deepEqual(result.missingRlsPolicies, ["workflow_runs"]);
});

test("project membership is included in required row-level security checks", async () => {
  const row = {
    ...complete,
    rls_status: complete.rls_status.filter((item) => item.table !== "project_members")
  };
  const result = await inspectCorePostgresSchema(poolFor(row));
  assert.equal(result.ready, false);
  assert.deepEqual(result.missingRlsRelations, ["project_members"]);
  assert.deepEqual(result.missingRlsPolicies, ["project_members"]);
});


test("startup blocks a database login that bypasses the dedicated runtime role", async () => {
  const result = await inspectCorePostgresSchema(poolFor({ ...complete, runtime_role_safe: false }));
  assert.equal(result.ready, false);
  assert.deepEqual(result.missingRuntimeRolePrivileges, [
    "runtime login must be a non-owner, non-superuser, non-BYPASSRLS member of ev_core_app"
  ]);
});
\ntest("worker RPCs are not required until worker execution is enabled", async () => {
  const row = { ...complete, claim_next_job_v1: false, settle_job_v1: false };
  const result = await inspectCorePostgresSchema(poolFor(row));
  assert.equal(result.ready, true);
  assert.deepEqual(result.missingWorkerFunctions, []);
});

test("worker-enabled readiness requires every fenced lease and settlement RPC", async () => {
  const row = { ...complete, claim_next_job_v1: false, recover_expired_jobs_v1: false };
  const result = await inspectCorePostgresSchema(poolFor(row), { requireWorkerFunctions: true });
  assert.equal(result.ready, false);
  assert.deepEqual(result.missingWorkerFunctions, ["claim_next_job_v1", "recover_expired_jobs_v1"]);
});

test("invalid pools are rejected without attempting a query", async () => {
  await assert.rejects(() => inspectCorePostgresSchema(null), {
    name: "TypeError",
    message: "A PostgreSQL pool with a query method is required."
  });
});
