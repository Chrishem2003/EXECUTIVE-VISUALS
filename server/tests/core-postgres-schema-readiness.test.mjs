import test from "node:test";
import assert from "node:assert/strict";
import { inspectCorePostgresSchema } from "../core-postgres-schema-readiness.mjs";

const complete = Object.fromEntries([
  "schema_migrations", "users", "projects", "project_workspace_documents",
  "project_members", "assets", "workflows", "jobs", "workflow_runs", "workflow_node_runs",
  "job_events", "model_usage_events", "claim_next_job_v1",
  "renew_job_lease_v1", "settle_job_v1", "recover_expired_jobs_v1"
].map((key) => [key, true]));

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

test("core PostgreSQL startup accepts all project and runtime repository relations", async () => {
  const pool = poolFor(complete);
  const result = await inspectCorePostgresSchema(pool);
  assert.equal(result.ready, true);
  assert.deepEqual(result.missingRelations, []);
  assert.deepEqual(result.missingWorkerFunctions, []);
  assert.equal(pool.calls.length, 1);
  assert.match(pool.calls[0], /to_regclass/);
});

test("core PostgreSQL startup reports every missing runtime relation", async () => {
  const row = { ...complete, workflow_runs: false, workflow_node_runs: false, job_events: false };
  const result = await inspectCorePostgresSchema(poolFor(row));
  assert.equal(result.ready, false);
  assert.deepEqual(result.missingRelations, ["workflow_runs", "workflow_node_runs", "job_events"]);
});


test("project membership relation is part of the required application schema", async () => {
  const result = await inspectCorePostgresSchema(poolFor({ ...complete, project_members: false }));
  assert.equal(result.ready, false);
  assert.deepEqual(result.missingRelations, ["project_members"]);
});

test("worker RPCs are not required until worker execution is enabled", async () => {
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
