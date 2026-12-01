import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createCloudWorkflowCancellationRepository } from "../cloud-workflow-cancellation.mjs";

const ids = {
  runId: "11111111-1111-4111-8111-111111111111",
  actorId: "22222222-2222-4222-8222-222222222222",
  requestId: "33333333-3333-4333-8333-333333333333"
};
const config = { url: "https://staging.example.test", serviceRoleKey: "server-only-test-secret" };
function response(value, status = 200) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(value) };
}

test("workflow cancellation calls the atomic private-schema RPC with an idempotency request ID", async () => {
  let request;
  const repository = createCloudWorkflowCancellationRepository({
    ...config,
    fetchImpl: async (url, options) => {
      request = { url, options, body: JSON.parse(options.body) };
      return response(true);
    }
  });
  assert.equal(await repository.cancel({ ...ids, reason: { message: "Owner requested cancellation" } }), true);
  assert.equal(request.url, "https://staging.example.test/rest/v1/rpc/cancel_workflow_run_v1");
  assert.equal(request.options.method, "POST");
  assert.equal(request.options.redirect, "error");
  assert.equal(request.options.headers["content-profile"], "executive_visuals");
  assert.equal(request.options.headers["accept-profile"], "executive_visuals");
  assert.equal(request.body.p_run_id, ids.runId);
  assert.equal(request.body.p_actor_id, ids.actorId);
  assert.equal(request.body.p_request_id, ids.requestId);
  assert.deepEqual(request.body.p_reason, { message: "Owner requested cancellation" });
  assert.equal(request.options.headers.authorization, "Bearer " + config.serviceRoleKey);
});

test("workflow cancellation supports modern Supabase secret keys without Bearer authorization", async () => {
  let headers;
  const repository = createCloudWorkflowCancellationRepository({
    url: config.url,
    serviceRoleKey: "sb_secret_modern",
    fetchImpl: async (_url, options) => { headers = options.headers; return response(false); }
  });
  assert.equal(await repository.cancel(ids), false);
  assert.equal(headers.apikey, "sb_secret_modern");
  assert.equal("authorization" in headers, false);
});

test("workflow cancellation validates IDs and reason size before network access", async () => {
  let calls = 0;
  const repository = createCloudWorkflowCancellationRepository({
    ...config,
    fetchImpl: async () => { calls++; return response(true); }
  });
  await assert.rejects(repository.cancel({ ...ids, runId: "bad" }), error => error.code === "CLOUD_WORKFLOW_CANCEL_INVALID_ID");
  await assert.rejects(repository.cancel({ ...ids, reason: [] }), error => error.code === "CLOUD_WORKFLOW_CANCEL_INVALID_REASON");
  await assert.rejects(repository.cancel({ ...ids, reason: { message: "x".repeat(1001) } }), error => error.code === "CLOUD_WORKFLOW_CANCEL_INVALID_REASON");
  assert.equal(calls, 0);
});

test("workflow cancellation maps authorization, idempotency and database errors without leaking secrets", async () => {
  for (const [payload, status, code] of [
    [{ message: "WORKFLOW_CANCEL_ACCESS_DENIED " + config.serviceRoleKey }, 403, "WORKFLOW_CANCEL_ACCESS_DENIED"],
    [{ message: "WORKFLOW_CANCEL_IDEMPOTENCY_CONFLICT" }, 409, "WORKFLOW_CANCEL_IDEMPOTENCY_CONFLICT"],
    [{ message: "permission denied " + config.serviceRoleKey }, 500, "CLOUD_WORKFLOW_CANCEL_DATABASE_ERROR"]
  ]) {
    const repository = createCloudWorkflowCancellationRepository({
      ...config, fetchImpl: async () => response(payload, status)
    });
    await assert.rejects(repository.cancel(ids), error =>
      error.code === code && !error.message.includes(config.serviceRoleKey)
    );
  }
});

test("workflow cancellation rejects malformed, oversized and timed-out RPC responses", async () => {
  const malformed = createCloudWorkflowCancellationRepository({
    ...config, fetchImpl: async () => ({ ok: true, status: 200, text: async () => "not-json" })
  });
  await assert.rejects(malformed.cancel(ids), error => error.code === "CLOUD_WORKFLOW_CANCEL_INVALID_RESPONSE");
  const oversized = createCloudWorkflowCancellationRepository({
    ...config, fetchImpl: async () => ({ ok: true, status: 200, text: async () => "x".repeat(64 * 1024 + 1) })
  });
  await assert.rejects(oversized.cancel(ids), error => error.code === "CLOUD_WORKFLOW_CANCEL_INVALID_RESPONSE");
  const timedOut = createCloudWorkflowCancellationRepository({
    ...config,
    fetchImpl: async () => { const error = new Error("aborted"); error.name = "AbortError"; throw error; }
  });
  await assert.rejects(timedOut.cancel(ids), error => error.code === "CLOUD_WORKFLOW_CANCEL_TIMEOUT" && error.status === 504);
});

test("workflow cancellation migration locks and terminalizes the run, queue job and active nodes atomically", async () => {
  const sql = await readFile(new URL("../../supabase/migrations/20261201140000_atomic_workflow_run_cancellation.sql", import.meta.url), "utf8");
  assert.ok(sql.includes("CREATE OR REPLACE FUNCTION executive_visuals.cancel_workflow_run_v1"));
  assert.ok(sql.includes("pg_advisory_xact_lock"));
  assert.ok(sql.includes("FOR UPDATE"));
  assert.ok(sql.includes("WORKFLOW_CANCEL_IDEMPOTENCY_CONFLICT"));
  assert.ok(sql.includes("pm.role = 'editor'"));
  assert.ok(sql.includes("SET status = 'skipped'"));
  assert.ok(sql.includes("SET status = 'cancelled'"));
  assert.ok(sql.includes("lease_token = NULL"));
  assert.ok(sql.includes("'workflow.run.cancelled'"));
  assert.ok(sql.includes("'job.cancelled'"));
  assert.ok(sql.includes("REVOKE ALL ON FUNCTION executive_visuals.cancel_workflow_run_v1"));
  assert.ok(sql.includes("TO service_role"));
});


test("PostgreSQL cancellation integration fixtures cover personal and project authorization, replay and stale workers", async () => {
  const integration = await readFile(new URL("../../scripts/workflow-state-postgres-integration.sql", import.meta.url), "utf8");
  const bootstrap = await readFile(new URL("../../scripts/workflow-state-postgres-bootstrap.sql", import.meta.url), "utf8");
  assert.ok(bootstrap.includes("CREATE TABLE executive_visuals.projects"));
  assert.ok(bootstrap.includes("CREATE TABLE executive_visuals.project_members"));
  assert.ok(bootstrap.includes("project_id uuid REFERENCES executive_visuals.projects(id)"));
  assert.ok(integration.includes("personal workflow cancellation was not accepted"));
  assert.ok(integration.includes("non-owner was allowed to cancel a personal workflow"));
  assert.ok(integration.includes("same cancellation request did not replay"));
  assert.ok(integration.includes("stale worker lease wrote after cancellation"));
  assert.ok(integration.includes("project viewer was allowed to cancel workflow"));
  assert.ok(integration.includes("project editor cancellation replay was not accepted"));
  assert.ok(integration.includes("n.status <> 'skipped'"));
});
