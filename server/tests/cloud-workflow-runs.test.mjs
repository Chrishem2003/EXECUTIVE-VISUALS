import test from "node:test";
import assert from "node:assert/strict";
import { createCloudWorkflowRunRepository } from "../cloud-workflow-runs.mjs";

const ids = {
  runId: "11111111-1111-4111-8111-111111111111",
  jobId: "22222222-2222-4222-8222-222222222222",
  workflowId: "33333333-3333-4333-8333-333333333333",
  ownerId: "44444444-4444-4444-8444-444444444444",
  projectId: "55555555-5555-4555-8555-555555555555"
};
const config = { url: "https://staging.example.test", serviceRoleKey: "test-service-role", authorize: async () => true };
const snapshot = { nodes: [{ id: "n1" }], edges: [], runPlan: { executionOrder: ["n1"] } };
const nodes = [{ nodeId: "n1", status: "pending", output: null }];

function response(data, status = 200) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(data), json: async () => data };
}

test("workflow run repository calls the atomic RPC with all state and queue records", async () => {
  let captured;
  const repository = createCloudWorkflowRunRepository({
    ...config,
    fetchImpl: async (url, options) => {
      captured = { url, method: options.method, body: JSON.parse(options.body), headers: options.headers };
      return response([{ run_id: ids.runId, job_id: ids.jobId, status: "queued", replayed: false }]);
    }
  });
  const result = await repository.create({
    ...ids, workflowRevision: 4, snapshot, snapshotHash: "a".repeat(64), nodes
  });
  assert.deepEqual(result, { runId: ids.runId, jobId: ids.jobId, status: "queued", replayed: false });
  assert.equal(captured.url.endsWith("/rest/v1/rpc/create_workflow_run_v1"), true);
  assert.equal(captured.method, "POST");
  assert.equal(captured.headers["content-profile"], "executive_visuals");
  assert.equal(captured.body.p_run_id, ids.runId);
  assert.equal(captured.body.p_job_id, ids.jobId);
  assert.equal(captured.body.p_workflow_revision, 4);
  assert.deepEqual(captured.body.p_nodes, nodes);
});

test("workflow run repository rejects invalid nodes and unauthorized project execution before RPC", async () => {
  let calls = 0;
  const repository = createCloudWorkflowRunRepository({
    ...config,
    authorize: async () => false,
    fetchImpl: async () => { calls++; return response([]); }
  });
  await assert.rejects(
    repository.create({ ...ids, workflowRevision: 1, snapshot, snapshotHash: "a".repeat(64), nodes }),
    error => error.code === "CLOUD_WORKFLOW_RUN_ACCESS_DENIED"
  );
  await assert.rejects(
    repository.create({ ...ids, workflowRevision: 1, snapshot, snapshotHash: "a".repeat(64), nodes: [{ nodeId: "n1", status: "skipped", output: null }] }),
    error => error.code === "CLOUD_WORKFLOW_RUN_INVALID_NODES"
  );
  assert.equal(calls, 0);
});

test("workflow run repository requires stable IDs, revision and snapshot hash", async () => {
  const repository = createCloudWorkflowRunRepository({ ...config, fetchImpl: async () => response(true) });
  await assert.rejects(
    repository.create({ ...ids, runId: "not-a-uuid", workflowRevision: 1, snapshot, snapshotHash: "a".repeat(64), nodes }),
    error => error.code === "CLOUD_WORKFLOW_RUN_INVALID_ID"
  );
  await assert.rejects(
    repository.create({ ...ids, workflowRevision: 0, snapshot, snapshotHash: "a".repeat(64), nodes }),
    error => error.code === "CLOUD_WORKFLOW_RUN_INVALID_REVISION"
  );
  await assert.rejects(
    repository.create({ ...ids, workflowRevision: 1, snapshot, snapshotHash: "bad", nodes }),
    error => error.code === "CLOUD_WORKFLOW_RUN_INVALID_SNAPSHOT"
  );
});

test("workflow run repository reports persistence readiness", async () => {
  const repository = createCloudWorkflowRunRepository({
    ...config, fetchImpl: async () => response(true)
  });
  assert.deepEqual(await repository.checkReadiness(), {
    backend: "supabase-postgres", ready: true, atomicRunAndQueue: true
  });
});

test("workflow run repository maps RPC failures to stable error codes", async () => {
  const repository = createCloudWorkflowRunRepository({
    ...config,
    fetchImpl: async () => response({ message: "WORKFLOW_RUN_SOURCE_REVISION_CONFLICT" }, 409)
  });
  await assert.rejects(
    repository.create({ ...ids, workflowRevision: 1, snapshot, snapshotHash: "a".repeat(64), nodes }),
    error => error.code === "WORKFLOW_RUN_SOURCE_REVISION_CONFLICT" && error.status === 409
  );
});


test("workflow run repository lists only rows in the authorized owner or project scope", async () => {
  const requests = [];
  const repository = createCloudWorkflowRunRepository({
    ...config,
    authorize: async input => input.ownerId === ids.ownerId && input.projectId === ids.projectId && input.action === "read",
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return response([{
        id: ids.runId, workflow_id: ids.workflowId, owner_id: ids.ownerId,
        project_id: ids.projectId, job_id: ids.jobId, workflow_revision: 4,
        snapshot_hash: "a".repeat(64), snapshot, status: "queued", error: null,
        created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z", completed_at: null
      }]);
    }
  });
  const rows = await repository.list({ workflowId: ids.workflowId, ownerId: ids.ownerId, projectId: ids.projectId, limit: 20 });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, ids.runId);
  assert.equal(rows[0].workflowRevision, 4);
  const url = new URL(requests[0].url);
  assert.equal(url.pathname, "/rest/v1/workflow_runs");
  assert.equal(url.searchParams.get("workflow_id"), "eq." + ids.workflowId);
  assert.equal(url.searchParams.get("project_id"), "eq." + ids.projectId);
  assert.equal(url.searchParams.get("limit"), "20");
  assert.equal(requests[0].options.method, "GET");
  assert.equal(requests[0].options.headers["accept-profile"], "executive_visuals");
});

test("workflow run repository rejects unauthorized project reads before querying PostgreSQL", async () => {
  let calls = 0;
  const repository = createCloudWorkflowRunRepository({
    ...config,
    authorize: async () => false,
    fetchImpl: async () => { calls++; return response([]); }
  });
  await assert.rejects(
    repository.list({ workflowId: ids.workflowId, ownerId: ids.ownerId, projectId: ids.projectId }),
    error => error.code === "CLOUD_WORKFLOW_RUN_ACCESS_DENIED" && error.status === 403
  );
  await assert.rejects(
    repository.get({ runId: ids.runId, ownerId: ids.ownerId, projectId: ids.projectId }),
    error => error.code === "CLOUD_WORKFLOW_RUN_ACCESS_DENIED" && error.status === 403
  );
  assert.equal(calls, 0);
});

test("workflow run repository reads one run and its node execution evidence", async () => {
  const requests = [];
  const repository = createCloudWorkflowRunRepository({
    ...config,
    fetchImpl: async url => {
      requests.push(url);
      if (url.includes("/workflow_runs?")) return response([{
        id: ids.runId, workflow_id: ids.workflowId, owner_id: ids.ownerId,
        project_id: null, job_id: ids.jobId, workflow_revision: 4,
        snapshot_hash: "b".repeat(64), snapshot, status: "running", error: null,
        created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:01:00Z", completed_at: null
      }]);
      return response([{
        node_id: "n1", status: "completed", attempt: 2,
        input: { prompt: "test" }, output: { assetId: "asset-1" }, error: null,
        started_at: "2026-12-01T10:00:10Z", completed_at: "2026-12-01T10:00:30Z"
      }]);
    }
  });
  const run = await repository.get({ runId: ids.runId, ownerId: ids.ownerId });
  assert.equal(run.id, ids.runId);
  assert.equal(run.status, "running");
  assert.deepEqual(run.nodes, [{
    nodeId: "n1", status: "completed", attempt: 2,
    input: { prompt: "test" }, output: { assetId: "asset-1" }, error: null,
    startedAt: "2026-12-01T10:00:10Z", completedAt: "2026-12-01T10:00:30Z"
  }]);
  assert.equal(requests.length, 2);
  assert.equal(new URL(requests[0]).searchParams.get("owner_id"), "eq." + ids.ownerId);
  assert.equal(new URL(requests[1]).searchParams.get("run_id"), "eq." + ids.runId);
});

test("workflow run repository returns null for missing or cross-owner run IDs", async () => {
  const repository = createCloudWorkflowRunRepository({ ...config, fetchImpl: async () => response([]) });
  assert.equal(await repository.get({ runId: ids.runId, ownerId: ids.ownerId }), null);
});

test("workflow run repository validates list bounds and detects out-of-scope database rows", async () => {
  let calls = 0;
  const repository = createCloudWorkflowRunRepository({
    ...config,
    fetchImpl: async () => {
      calls++;
      return response([{
        id: ids.runId, workflow_id: ids.workflowId, owner_id: ids.ownerId,
        project_id: ids.projectId, job_id: ids.jobId, workflow_revision: 1,
        snapshot_hash: "a".repeat(64), snapshot, status: "queued", error: null,
        created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z", completed_at: null
      }]);
    }
  });
  await assert.rejects(
    repository.list({ workflowId: ids.workflowId, ownerId: ids.ownerId, limit: 101 }),
    error => error.code === "CLOUD_WORKFLOW_RUN_INVALID_LIMIT"
  );
  await assert.rejects(
    repository.list({ workflowId: ids.workflowId, ownerId: ids.ownerId }),
    error => error.code === "CLOUD_WORKFLOW_RUN_SCOPE_VIOLATION"
  );
  assert.equal(calls, 1);
});


test("workflow run repository scopes personal history by owner and omits node reads when requested", async () => {
  const requests = [];
  const repository = createCloudWorkflowRunRepository({
    ...config,
    fetchImpl: async url => {
      requests.push(url);
      return response([{
        id: ids.runId, workflow_id: ids.workflowId, owner_id: ids.ownerId,
        project_id: null, job_id: ids.jobId, workflow_revision: 2,
        snapshot_hash: "c".repeat(64), snapshot, status: "completed", error: null,
        created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:01:00Z",
        completed_at: "2026-12-01T10:01:00Z"
      }]);
    }
  });
  const rows = await repository.list({ workflowId: ids.workflowId, ownerId: ids.ownerId });
  assert.equal(rows.length, 1);
  assert.equal(new URL(requests[0]).searchParams.get("owner_id"), "eq." + ids.ownerId);
  const detail = await repository.get({ runId: ids.runId, ownerId: ids.ownerId, includeNodes: false });
  assert.deepEqual(detail.nodes, []);
  assert.equal(requests.length, 2);
});

test("workflow run repository rejects malformed and oversized PostgREST responses", async () => {
  const malformed = createCloudWorkflowRunRepository({
    ...config,
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => "not-json" })
  });
  await assert.rejects(
    malformed.list({ workflowId: ids.workflowId, ownerId: ids.ownerId }),
    error => error.code === "CLOUD_WORKFLOW_RUN_INVALID_RESPONSE"
  );
  const oversized = createCloudWorkflowRunRepository({
    ...config,
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => "x".repeat(4 * 1024 * 1024 + 1) })
  });
  await assert.rejects(
    oversized.list({ workflowId: ids.workflowId, ownerId: ids.ownerId }),
    error => error.code === "CLOUD_WORKFLOW_RUN_RESPONSE_TOO_LARGE"
  );
});


test("workflow run repository rejects structurally invalid run and node records", async () => {
  const invalidRun = createCloudWorkflowRunRepository({
    ...config,
    fetchImpl: async () => response([{
      id: ids.runId, workflow_id: ids.workflowId, owner_id: ids.ownerId,
      project_id: null, job_id: ids.jobId, workflow_revision: 0,
      snapshot_hash: "d".repeat(64), snapshot, status: "queued", error: null,
      created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z", completed_at: null
    }])
  });
  await assert.rejects(
    invalidRun.get({ runId: ids.runId, ownerId: ids.ownerId, includeNodes: false }),
    error => error.code === "CLOUD_WORKFLOW_RUN_INVALID_RESPONSE"
  );
  let count = 0;
  const invalidNode = createCloudWorkflowRunRepository({
    ...config,
    fetchImpl: async () => {
      count++;
      if (count === 1) return response([{
        id: ids.runId, workflow_id: ids.workflowId, owner_id: ids.ownerId,
        project_id: null, job_id: ids.jobId, workflow_revision: 1,
        snapshot_hash: "e".repeat(64), snapshot, status: "running", error: null,
        created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z", completed_at: null
      }]);
      return response([{ node_id: "n1", status: "unknown", attempt: -1, input: [], output: null, error: null }]);
    }
  });
  await assert.rejects(
    invalidNode.get({ runId: ids.runId, ownerId: ids.ownerId }),
    error => error.code === "CLOUD_WORKFLOW_RUN_INVALID_RESPONSE"
  );
});
