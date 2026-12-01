import test from "node:test";
import assert from "node:assert/strict";
import { createCloudWorkflowAuditRepository } from "../cloud-workflow-audit.mjs";

const ids = {
  runId: "11111111-1111-4111-8111-111111111111",
  jobId: "22222222-2222-4222-8222-222222222222",
  ownerId: "33333333-3333-4333-8333-333333333333",
  projectId: "44444444-4444-4444-8444-444444444444"
};
const config = {
  url: "https://staging.example.test",
  serviceRoleKey: "test-service-role",
  authorize: async () => true
};
function response(data, status = 200) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(data) };
}
const run = { id: ids.runId, job_id: ids.jobId, owner_id: ids.ownerId, project_id: null };
const event = {
  id: 18, job_id: ids.jobId, owner_id: ids.ownerId,
  event_type: "workflow.node.status",
  event_data: { runId: ids.runId, nodeId: "shot-1", toStatus: "completed" },
  created_at: "2026-12-01T10:00:00.000Z"
};

test("workflow audit reads run events through the private schema and binds them to the owner", async () => {
  const requests = [];
  const repository = createCloudWorkflowAuditRepository({
    ...config,
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return response(url.includes("/workflow_runs?") ? [run] : [event]);
    }
  });
  const events = await repository.listRunEvents({ runId: ids.runId, ownerId: ids.ownerId, limit: 25 });
  assert.deepEqual(events, [{
    id: "18", jobId: ids.jobId, ownerId: ids.ownerId,
    type: "workflow.node.status", data: event.event_data, createdAt: event.created_at
  }]);
  assert.equal(requests.length, 2);
  const parent = new URL(requests[0].url);
  assert.equal(parent.searchParams.get("id"), "eq." + ids.runId);
  assert.equal(parent.searchParams.get("owner_id"), "eq." + ids.ownerId);
  const history = new URL(requests[1].url);
  assert.equal(history.pathname, "/rest/v1/job_events");
  assert.equal(history.searchParams.get("job_id"), "eq." + ids.jobId);
  assert.equal(history.searchParams.get("owner_id"), "eq." + ids.ownerId);
  assert.equal(history.searchParams.get("limit"), "25");
  assert.equal(history.searchParams.get("order"), "created_at.desc,id.desc");
  assert.equal(requests[1].options.headers["accept-profile"], "executive_visuals");
  assert.equal(requests[1].options.redirect, "error");
});

test("workflow audit requires project read authorization before any database request", async () => {
  let calls = 0;
  const repository = createCloudWorkflowAuditRepository({
    ...config,
    authorize: async input => input.action === "read" && false,
    fetchImpl: async () => { calls++; return response([]); }
  });
  await assert.rejects(
    repository.listRunEvents({ runId: ids.runId, ownerId: ids.ownerId, projectId: ids.projectId }),
    error => error.code === "CLOUD_WORKFLOW_AUDIT_ACCESS_DENIED" && error.status === 403
  );
  assert.equal(calls, 0);
});

test("workflow audit returns no events for missing or cross-owner parent runs", async () => {
  let calls = 0;
  const repository = createCloudWorkflowAuditRepository({
    ...config,
    fetchImpl: async () => { calls++; return response([]); }
  });
  assert.deepEqual(await repository.listRunEvents({ runId: ids.runId, ownerId: ids.ownerId }), []);
  assert.equal(calls, 1);
});

test("workflow audit rejects rows whose parent run violates tenant scope", async () => {
  const repository = createCloudWorkflowAuditRepository({
    ...config,
    fetchImpl: async () => response([{ ...run, owner_id: ids.projectId }])
  });
  await assert.rejects(
    repository.listRunEvents({ runId: ids.runId, ownerId: ids.ownerId }),
    error => error.code === "CLOUD_WORKFLOW_AUDIT_SCOPE_VIOLATION"
  );
});

test("workflow audit rejects event rows that do not belong to the resolved job and owner", async () => {
  let calls = 0;
  const repository = createCloudWorkflowAuditRepository({
    ...config,
    fetchImpl: async () => {
      calls++;
      return response(calls === 1 ? [run] : [{ ...event, owner_id: ids.projectId }]);
    }
  });
  await assert.rejects(
    repository.listRunEvents({ runId: ids.runId, ownerId: ids.ownerId }),
    error => error.code === "CLOUD_WORKFLOW_AUDIT_INVALID_RESPONSE"
  );
});

test("workflow audit validates identifiers, limits and malformed event payloads before returning data", async () => {
  let calls = 0;
  const repository = createCloudWorkflowAuditRepository({
    ...config,
    fetchImpl: async () => { calls++; return response([run]); }
  });
  await assert.rejects(repository.listRunEvents({ runId: "bad", ownerId: ids.ownerId }), error => error.code === "CLOUD_WORKFLOW_AUDIT_INVALID_ID");
  await assert.rejects(repository.listRunEvents({ runId: ids.runId, ownerId: ids.ownerId, limit: 101 }), error => error.code === "CLOUD_WORKFLOW_AUDIT_INVALID_LIMIT");
  assert.equal(calls, 0);
  const invalid = createCloudWorkflowAuditRepository({
    ...config,
    fetchImpl: async url => response(url.includes("/workflow_runs?") ? [run] : [{ ...event, event_data: [] }])
  });
  await assert.rejects(
    invalid.listRunEvents({ runId: ids.runId, ownerId: ids.ownerId }),
    error => error.code === "CLOUD_WORKFLOW_AUDIT_INVALID_RESPONSE"
  );
});

test("workflow audit rejects oversized and invalid JSON responses and normalizes timeouts", async () => {
  const oversized = createCloudWorkflowAuditRepository({
    ...config,
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => "x".repeat(2 * 1024 * 1024 + 1) })
  });
  await assert.rejects(
    oversized.listRunEvents({ runId: ids.runId, ownerId: ids.ownerId }),
    error => error.code === "CLOUD_WORKFLOW_AUDIT_RESPONSE_TOO_LARGE"
  );
  const malformed = createCloudWorkflowAuditRepository({
    ...config,
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => "not-json" })
  });
  await assert.rejects(
    malformed.listRunEvents({ runId: ids.runId, ownerId: ids.ownerId }),
    error => error.code === "CLOUD_WORKFLOW_AUDIT_INVALID_RESPONSE"
  );
  const timedOut = createCloudWorkflowAuditRepository({
    ...config,
    fetchImpl: async () => { const error = new Error("aborted"); error.name = "AbortError"; throw error; }
  });
  await assert.rejects(
    timedOut.listRunEvents({ runId: ids.runId, ownerId: ids.ownerId }),
    error => error.code === "CLOUD_WORKFLOW_AUDIT_TIMEOUT" && error.status === 504
  );
});


test("workflow audit reads project history only after project authorization and uses the modern secret-key header contract", async () => {
  const projectRun = { ...run, project_id: ids.projectId };
  const requests = [];
  const repository = createCloudWorkflowAuditRepository({
    url: config.url,
    serviceRoleKey: "sb_secret_test_key",
    authorize: async input => input.ownerId === ids.ownerId && input.projectId === ids.projectId && input.action === "read",
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return response(url.includes("/workflow_runs?") ? [projectRun] : [event]);
    }
  });
  const rows = await repository.listRunEvents({
    runId: ids.runId, ownerId: ids.ownerId, projectId: ids.projectId
  });
  assert.equal(rows.length, 1);
  assert.equal(new URL(requests[0].url).searchParams.get("project_id"), "eq." + ids.projectId);
  assert.equal(requests[0].options.headers.apikey, "sb_secret_test_key");
  assert.equal("authorization" in requests[0].options.headers, false);
});

test("workflow audit validates database error responses without leaking credentials", async () => {
  const repository = createCloudWorkflowAuditRepository({
    ...config,
    fetchImpl: async () => response({ message: "permission denied " + config.serviceRoleKey }, 403)
  });
  await assert.rejects(
    repository.listRunEvents({ runId: ids.runId, ownerId: ids.ownerId }),
    error => error.code === "CLOUD_WORKFLOW_AUDIT_DATABASE_ERROR"
      && error.status === 502
      && !error.message.includes(config.serviceRoleKey)
  );
});
