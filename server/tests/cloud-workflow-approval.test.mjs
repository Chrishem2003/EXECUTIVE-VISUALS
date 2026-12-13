import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createCloudWorkflowApprovalRepository } from "../cloud-workflow-approval.mjs";

const ids = {
  runId: "21111111-1111-4111-8111-111111111111",
  actorId: "22222222-2222-4222-8222-222222222222",
  requestId: "23333333-3333-4333-8333-333333333333"
};
const config = { url: "https://staging.example.test", serviceRoleKey: "server-only-test-secret" };
function response(value, status = 200) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(value) };
}

test("workflow approval calls the atomic private-schema RPC and preserves the idempotency key", async () => {
  let request;
  const repository = createCloudWorkflowApprovalRepository({
    ...config,
    fetchImpl: async (url, options) => {
      request = { url, options, body: JSON.parse(options.body) };
      return response(true);
    }
  });
  assert.equal(await repository.approve({ ...ids, nodeId: "approval-node-1" }), true);
  assert.equal(request.url, "https://staging.example.test/rest/v1/rpc/approve_workflow_node_v1");
  assert.equal(request.options.method, "POST");
  assert.equal(request.options.redirect, "error");
  assert.equal(request.options.headers["content-profile"], "executive_visuals");
  assert.equal(request.options.headers["accept-profile"], "executive_visuals");
  assert.deepEqual(request.body, {
    p_run_id: ids.runId,
    p_node_id: "approval-node-1",
    p_actor_id: ids.actorId,
    p_request_id: ids.requestId
  });
  assert.equal(request.options.headers.authorization, "Bearer " + config.serviceRoleKey);
});

test("workflow approval supports modern Supabase secret keys", async () => {
  let headers;
  const repository = createCloudWorkflowApprovalRepository({
    url: config.url,
    serviceRoleKey: "sb_secret_modern",
    fetchImpl: async (_url, options) => { headers = options.headers; return response(false); }
  });
  assert.equal(await repository.approve({ ...ids, nodeId: "approval-node-1" }), false);
  assert.equal(headers.apikey, "sb_secret_modern");
  assert.equal("authorization" in headers, false);
});

test("workflow approval validates IDs and node identity before network access", async () => {
  let calls = 0;
  const repository = createCloudWorkflowApprovalRepository({
    ...config, fetchImpl: async () => { calls++; return response(true); }
  });
  await assert.rejects(repository.approve({ ...ids, runId: "bad", nodeId: "approval" }),
    error => error.code === "CLOUD_WORKFLOW_APPROVAL_INVALID_ID");
  await assert.rejects(repository.approve({ ...ids, nodeId: " " }),
    error => error.code === "CLOUD_WORKFLOW_APPROVAL_INVALID_NODE");
  await assert.rejects(repository.approve({ ...ids, nodeId: "x".repeat(257) }),
    error => error.code === "CLOUD_WORKFLOW_APPROVAL_INVALID_NODE");
  assert.equal(calls, 0);
});

test("workflow approval maps authorization and idempotency conflicts without leaking credentials", async () => {
  for (const [payload, status, code] of [
    [{ message: "WORKFLOW_APPROVAL_ACCESS_DENIED " + config.serviceRoleKey }, 403, "WORKFLOW_APPROVAL_ACCESS_DENIED"],
    [{ message: "WORKFLOW_APPROVAL_IDEMPOTENCY_CONFLICT" }, 409, "WORKFLOW_APPROVAL_IDEMPOTENCY_CONFLICT"],
    [{ message: "permission denied " + config.serviceRoleKey }, 500, "CLOUD_WORKFLOW_APPROVAL_DATABASE_ERROR"]
  ]) {
    const repository = createCloudWorkflowApprovalRepository({
      ...config, fetchImpl: async () => response(payload, status)
    });
    await assert.rejects(repository.approve({ ...ids, nodeId: "approval-node-1" }), error =>
      error.code === code && !error.message.includes(config.serviceRoleKey)
    );
  }
});

test("workflow approval rejects malformed, oversized and timed-out RPC responses", async () => {
  const malformed = createCloudWorkflowApprovalRepository({
    ...config, fetchImpl: async () => ({ ok: true, status: 200, text: async () => "not-json" })
  });
  await assert.rejects(malformed.approve({ ...ids, nodeId: "approval" }),
    error => error.code === "CLOUD_WORKFLOW_APPROVAL_INVALID_RESPONSE");
  const oversized = createCloudWorkflowApprovalRepository({
    ...config, fetchImpl: async () => ({ ok: true, status: 200, text: async () => "x".repeat(64 * 1024 + 1) })
  });
  await assert.rejects(oversized.approve({ ...ids, nodeId: "approval" }),
    error => error.code === "CLOUD_WORKFLOW_APPROVAL_INVALID_RESPONSE");
  const timedOut = createCloudWorkflowApprovalRepository({
    ...config,
    fetchImpl: async () => { const error = new Error("aborted"); error.name = "AbortError"; throw error; }
  });
  await assert.rejects(timedOut.approve({ ...ids, nodeId: "approval" }),
    error => error.code === "CLOUD_WORKFLOW_APPROVAL_TIMEOUT" && error.status === 504);
});

test("approval migration atomically completes the approval node, requeues the job and invalidates its old lease", async () => {
  const sql = await readFile(new URL("../../supabase/migrations/20261201180000_atomic_workflow_approval_requeue.sql", import.meta.url), "utf8");
  assert.ok(sql.includes("CREATE OR REPLACE FUNCTION executive_visuals.approve_workflow_node_v1"));
  assert.ok(sql.includes("pg_advisory_xact_lock"));
  assert.ok(sql.includes("FOR UPDATE"));
  assert.ok(sql.includes("WORKFLOW_APPROVAL_IDEMPOTENCY_CONFLICT"));
  assert.ok(sql.includes("pm.role = 'editor'"));
  assert.ok(sql.includes("SET status = 'completed'"));
  assert.ok(sql.includes("SET status = 'queued'"));
  assert.ok(sql.includes("lease_token = NULL"));
  assert.ok(sql.includes("'workflow.run.approved'"));
  assert.ok(sql.includes("'job.requeued'"));
  assert.ok(sql.includes("REVOKE ALL ON FUNCTION executive_visuals.approve_workflow_node_v1"));
  assert.ok(sql.includes("TO service_role"));
});

test("approval PostgreSQL integration fixtures cover authorization, replay and lease invalidation", async () => {
  const integration = await readFile(new URL("../../scripts/workflow-state-postgres-integration.sql", import.meta.url), "utf8");
  assert.ok(integration.includes("project viewer was allowed to approve workflow"));
  assert.ok(integration.includes("project editor approval was not accepted"));
  assert.ok(integration.includes("same approval request did not replay"));
  assert.ok(integration.includes("approval did not invalidate the previous worker lease"));
  assert.ok(integration.includes("approval node did not record the approval receipt"));
  assert.ok(integration.includes("workflow approval idempotency conflict was not rejected"));
  assert.ok(integration.includes("personal workflow owner approval was not accepted"));
});
