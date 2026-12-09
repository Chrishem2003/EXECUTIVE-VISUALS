import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createCloudWorkflowStateRepository } from "../cloud-workflow-state.mjs";

const ids = {
  jobId: "11111111-1111-4111-8111-111111111111",
  runId: "22222222-2222-4222-8222-222222222222",
  leaseToken: "33333333-3333-4333-8333-333333333333",
  workerId: "workflow-worker-1"
};
const base = { url: "https://staging.example.test", serviceRoleKey: "server-only-test-secret" };
function response(value, status = 200) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(value) };
}

test("workflow run transitions call the lease-fenced RPC in the private schema", async () => {
  let request;
  const repository = createCloudWorkflowStateRepository({
    ...base,
    fetchImpl: async (url, options) => {
      request = { url, options, body: JSON.parse(options.body) };
      return response(true);
    }
  });
  assert.equal(await repository.setRunState({ ...ids, status: "running" }), true);
  assert.equal(request.url, "https://staging.example.test/rest/v1/rpc/set_workflow_run_state_v1");
  assert.equal(request.options.method, "POST");
  assert.equal(request.options.headers["content-profile"], "executive_visuals");
  assert.equal(request.options.headers["accept-profile"], "executive_visuals");
  assert.equal(request.body.p_job_id, ids.jobId);
  assert.equal(request.body.p_worker_id, ids.workerId);
  assert.equal(request.body.p_lease_token, ids.leaseToken);
  assert.equal(request.body.p_run_id, ids.runId);
  assert.equal(request.body.p_status, "running");
});

test("workflow node transitions use compare-and-set state and preserve structured evidence", async () => {
  let request;
  const repository = createCloudWorkflowStateRepository({
    ...base,
    fetchImpl: async (url, options) => {
      request = { url, body: JSON.parse(options.body) };
      return response(true);
    }
  });
  assert.equal(await repository.setNodeState({
    ...ids, nodeId: "render-shot-1", expectedStatus: "running", status: "completed",
    attempt: 2, input: { prompt: "test" }, output: { assetId: "asset-1" }, error: null
  }), true);
  assert.equal(request.url.endsWith("/set_workflow_node_state_v1"), true);
  assert.deepEqual(request.body, {
    p_job_id: ids.jobId, p_worker_id: ids.workerId, p_lease_token: ids.leaseToken,
    p_run_id: ids.runId, p_node_id: "render-shot-1", p_expected_status: "running",
    p_status: "completed", p_attempt: 2, p_input: { prompt: "test" },
    p_output: { assetId: "asset-1" }, p_error: null
  });
});

test("workflow state repository accepts modern Supabase secret keys without Bearer auth", async () => {
  let headers;
  const repository = createCloudWorkflowStateRepository({
    url: base.url, serviceRoleKey: "sb_secret_modern",
    fetchImpl: async (_url, options) => { headers = options.headers; return response(false); }
  });
  assert.equal(await repository.setRunState({ ...ids, status: "blocked" }), false);
  assert.equal(headers.apikey, "sb_secret_modern");
  assert.equal("authorization" in headers, false);
});

test("workflow state rejects invalid identities, states and payloads before network access", async () => {
  let calls = 0;
  const repository = createCloudWorkflowStateRepository({
    ...base, fetchImpl: async () => { calls++; return response(true); }
  });
  await assert.rejects(repository.setRunState({ ...ids, runId: "bad", status: "running" }), error => error.code === "CLOUD_WORKFLOW_STATE_INVALID_ID");
  await assert.rejects(repository.setRunState({ ...ids, status: "queued" }), error => error.code === "CLOUD_WORKFLOW_STATE_INVALID_STATUS");
  await assert.rejects(repository.setRunState({ ...ids, status: "failed", error: [] }), error => error.code === "CLOUD_WORKFLOW_STATE_INVALID_ERROR");
  await assert.rejects(repository.setNodeState({ ...ids, nodeId: "n1", expectedStatus: "queued", status: "completed", attempt: 0 }), error => error.code === "CLOUD_WORKFLOW_STATE_INVALID_STATUS");
  await assert.rejects(repository.setNodeState({ ...ids, nodeId: "n1", expectedStatus: "running", status: "completed", attempt: -1 }), error => error.code === "CLOUD_WORKFLOW_STATE_INVALID_ATTEMPT");
  await assert.rejects(repository.setNodeState({ ...ids, nodeId: "n1", expectedStatus: "running", status: "completed", attempt: 1, output: [] }), error => error.code === "CLOUD_WORKFLOW_STATE_INVALID_OUTPUT");
  assert.equal(calls, 0);
});

test("stale lease and compare-and-set misses are returned as false without retries", async () => {
  let calls = 0;
  const repository = createCloudWorkflowStateRepository({
    ...base, fetchImpl: async () => { calls++; return response(false); }
  });
  assert.equal(await repository.setRunState({ ...ids, status: "completed" }), false);
  assert.equal(await repository.setNodeState({
    ...ids, nodeId: "n1", expectedStatus: "running", status: "completed", attempt: 1,
    output: { assetId: "asset-1" }
  }), false);
  assert.equal(calls, 2);
});

test("database transition errors retain stable codes and redact server credentials", async () => {
  const repository = createCloudWorkflowStateRepository({
    ...base,
    fetchImpl: async () => response({ message: "WORKFLOW_NODE_STATE_TRANSITION_INVALID " + base.serviceRoleKey }, 400)
  });
  await assert.rejects(
    repository.setNodeState({ ...ids, nodeId: "n1", expectedStatus: "pending", status: "completed", attempt: 1 }),
    error => error.code === "WORKFLOW_NODE_STATE_TRANSITION_INVALID" && error.status === 400 && !error.message.includes(base.serviceRoleKey)
  );
});

test("lease-fenced workflow migration locks the job, checks attempt token and appends events", async () => {
  const sql = await readFile(new URL("../../supabase/migrations/20261130190000_lease_fenced_workflow_state_transitions.sql", import.meta.url), "utf8");
  assert.ok(sql.includes("CREATE OR REPLACE FUNCTION executive_visuals.set_workflow_run_state_v1"));
  assert.ok(sql.includes("CREATE OR REPLACE FUNCTION executive_visuals.set_workflow_node_state_v1"));
  assert.ok(sql.includes("CREATE OR REPLACE FUNCTION executive_visuals.heartbeat_workflow_lease_v1"));
  assert.ok(sql.includes("p_lease_seconds NOT BETWEEN 15 AND 600"));
  assert.ok(sql.includes("lease_heartbeat_at = clock_timestamp()"));
  assert.ok(sql.includes("REVOKE ALL ON FUNCTION executive_visuals.heartbeat_workflow_lease_v1"));
  assert.ok(sql.includes("GRANT EXECUTE ON FUNCTION executive_visuals.heartbeat_workflow_lease_v1"));
  assert.ok(sql.includes("lease_expires_at > clock_timestamp()"));
  assert.ok(sql.includes("input->>'runId' = p_run_id::text"));
  assert.ok(sql.includes("lease_token = p_lease_token"));
  assert.ok(sql.includes("lease_expires_at > clock_timestamp()"));
  assert.ok(sql.includes("FOR UPDATE"));
  assert.ok(sql.includes("p_expected_status"));
  assert.ok(sql.includes("v_run.status NOT IN ('queued','running','blocked','awaiting_approval')"));
  assert.ok(sql.includes("'workflow.run.status'"));
  assert.ok(sql.includes("IF p_status IN ('completed','partial','failed','cancelled') THEN"));
  assert.ok(sql.includes("WHEN 'completed' THEN 'succeeded'"));
  assert.ok(sql.includes("lease_token = NULL"));
  assert.ok(sql.includes("'job.finished'"));
  assert.ok(sql.includes("'workflow.node.status'"));
  assert.ok(sql.includes("REVOKE ALL ON FUNCTION executive_visuals.set_workflow_node_state_v1"));
  assert.ok(sql.includes("TO service_role"));
});


test("workflow lease heartbeat extends only the current run lease through the private RPC", async () => {
  let request;
  const repository = createCloudWorkflowStateRepository({
    ...base,
    fetchImpl: async (url, options) => {
      request = { url, options, body: JSON.parse(options.body) };
      return response(true);
    }
  });
  assert.equal(await repository.heartbeatLease({ ...ids, leaseSeconds: 180 }), true);
  assert.equal(request.url, "https://staging.example.test/rest/v1/rpc/heartbeat_workflow_lease_v1");
  assert.equal(request.options.headers["content-profile"], "executive_visuals");
  assert.deepEqual(request.body, {
    p_job_id: ids.jobId, p_worker_id: ids.workerId, p_lease_token: ids.leaseToken,
    p_run_id: ids.runId, p_lease_seconds: 180
  });
});

test("workflow lease heartbeat rejects unsafe extension durations before network access", async () => {
  let calls = 0;
  const repository = createCloudWorkflowStateRepository({
    ...base, fetchImpl: async () => { calls++; return response(true); }
  });
  for (const leaseSeconds of [0, 14, 601, 1.5, "120", NaN]) {
    await assert.rejects(repository.heartbeatLease({ ...ids, leaseSeconds }),
      error => error.code === "CLOUD_WORKFLOW_STATE_INVALID_LEASE_DURATION");
  }
  await assert.rejects(repository.heartbeatLease({ ...ids, leaseToken: "bad" }),
    error => error.code === "CLOUD_WORKFLOW_STATE_INVALID_LEASE");
  assert.equal(calls, 0);
});
