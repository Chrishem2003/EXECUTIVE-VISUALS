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
