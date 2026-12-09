import { resolveSupabaseServerKey } from "./supabase-server-credentials.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const fail = (message, code, status = 400) => Object.assign(new Error(message), { code, status });

export function createCloudWorkflowStateRepository({
  url = process.env.SUPABASE_URL,
  serviceRoleKey = resolveSupabaseServerKey(process.env),
  fetchImpl = globalThis.fetch,
  timeoutMs = 12000
} = {}) {
  if (!url || !serviceRoleKey || typeof fetchImpl !== "function") {
    throw new Error("Cloud workflow state requires Supabase credentials and fetch.");
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000) {
    throw new Error("Cloud workflow state timeout is invalid.");
  }

  let base;
  try {
    const parsed = new URL(url);
    const local = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsed.hostname.toLowerCase());
    if ((parsed.protocol !== "https:" && !(local && parsed.protocol === "http:"))
      || parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error();
    base = parsed.origin;
  } catch {
    throw new Error("Cloud workflow state URL must use HTTPS without embedded credentials.");
  }

  async function rpc(name, args) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = {
        apikey: serviceRoleKey,
        "accept-profile": "executive_visuals",
        "content-profile": "executive_visuals",
        "content-type": "application/json",
        accept: "application/json"
      };
      if (!String(serviceRoleKey).startsWith("sb_secret_")) headers.authorization = "Bearer " + serviceRoleKey;
      const response = await fetchImpl(base + "/rest/v1/rpc/" + name, {
        method: "POST", headers, body: JSON.stringify(args), signal: controller.signal
      });
      const raw = await response.text();
      let data = null;
      if (raw) {
        try { data = JSON.parse(raw); }
        catch { throw fail("Workflow state RPC returned invalid JSON.", "CLOUD_WORKFLOW_STATE_INVALID_RESPONSE", 502); }
      }
      if (!response.ok) {
        const message = String(data?.message || "");
        const code = message.match(/WORKFLOW_(?:NODE_)?STATE_[A-Z_]+/)?.[0] || "CLOUD_WORKFLOW_STATE_DATABASE_ERROR";
        throw fail("Workflow state could not be persisted (" + code + ").", code, response.status === 400 || response.status === 409 ? response.status : 502);
      }
      if (typeof data !== "boolean") throw fail("Workflow state RPC returned an invalid transition receipt.", "CLOUD_WORKFLOW_STATE_INVALID_RESPONSE", 502);
      return data;
    } catch (error) {
      if (error?.name === "AbortError") throw fail("Workflow state persistence timed out.", "CLOUD_WORKFLOW_STATE_TIMEOUT", 504);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  function assertLeaseIdentity({ jobId, workerId, leaseToken, runId }) {
    for (const [value, label] of [[jobId, "Job ID"], [runId, "Run ID"]]) {
      if (typeof value !== "string" || !UUID.test(value)) throw fail(label + " must be a UUID.", "CLOUD_WORKFLOW_STATE_INVALID_ID");
    }
    if (typeof workerId !== "string" || !workerId.trim() || workerId.length > 128) {
      throw fail("Worker ID must contain 1–128 characters.", "CLOUD_WORKFLOW_STATE_INVALID_WORKER");
    }
    if (typeof leaseToken !== "string" || !UUID.test(leaseToken)) {
      throw fail("A valid per-attempt lease token is required.", "CLOUD_WORKFLOW_STATE_INVALID_LEASE");
    }
  }

  return Object.freeze({
    async heartbeatLease({ jobId, workerId, leaseToken, runId, leaseSeconds = 120 } = {}) {
      assertLeaseIdentity({ jobId, workerId, leaseToken, runId });
      if (!Number.isSafeInteger(leaseSeconds) || leaseSeconds < 15 || leaseSeconds > 600) {
        throw fail("Workflow lease extension must be an integer from 15 to 600 seconds.", "CLOUD_WORKFLOW_STATE_INVALID_LEASE_DURATION");
      }
      return rpc("heartbeat_workflow_lease_v1", {
        p_job_id: jobId, p_worker_id: workerId, p_lease_token: leaseToken,
        p_run_id: runId, p_lease_seconds: leaseSeconds
      });
    },

    async setRunState({ jobId, workerId, leaseToken, runId, status, error = null } = {}) {
      assertLeaseIdentity({ jobId, workerId, leaseToken, runId });
      if (!["running", "awaiting_approval", "completed", "partial", "failed", "blocked", "cancelled"].includes(status)) {
        throw fail("Workflow run status is invalid.", "CLOUD_WORKFLOW_STATE_INVALID_STATUS");
      }
      if (error !== null && !object(error)) throw fail("Workflow run error must be an object or null.", "CLOUD_WORKFLOW_STATE_INVALID_ERROR");
      return rpc("set_workflow_run_state_v1", {
        p_job_id: jobId, p_worker_id: workerId, p_lease_token: leaseToken,
        p_run_id: runId, p_status: status, p_error: error
      });
    },

    async setNodeState({
      jobId, workerId, leaseToken, runId, nodeId, expectedStatus, status,
      attempt, input = null, output = null, error = null
    } = {}) {
      assertLeaseIdentity({ jobId, workerId, leaseToken, runId });
      if (typeof nodeId !== "string" || !nodeId.trim() || nodeId.length > 256) {
        throw fail("Workflow node ID must contain 1–256 characters.", "CLOUD_WORKFLOW_STATE_INVALID_NODE");
      }
      const states = ["pending", "running", "completed", "failed", "blocked", "awaiting_approval", "skipped"];
      if (!states.includes(expectedStatus) || !states.includes(status)) {
        throw fail("Workflow node status is invalid.", "CLOUD_WORKFLOW_STATE_INVALID_STATUS");
      }
      if (!Number.isSafeInteger(attempt) || attempt < 0 || attempt > 1000) {
        throw fail("Workflow node attempt must be an integer from 0 to 1000.", "CLOUD_WORKFLOW_STATE_INVALID_ATTEMPT");
      }
      for (const [label, value] of [["input", input], ["output", output], ["error", error]]) {
        if (value !== null && !object(value)) throw fail("Workflow node " + label + " must be an object or null.", "CLOUD_WORKFLOW_STATE_INVALID_" + label.toUpperCase());
      }
      return rpc("set_workflow_node_state_v1", {
        p_job_id: jobId, p_worker_id: workerId, p_lease_token: leaseToken,
        p_run_id: runId, p_node_id: nodeId, p_expected_status: expectedStatus,
        p_status: status, p_attempt: attempt, p_input: input, p_output: output, p_error: error
      });
    }
  });
}
