import { resolveSupabaseServerKey } from "./supabase-server-credentials.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const fail = (message, code, status = 400) => Object.assign(new Error(message), { code, status });

export function createCloudWorkflowCancellationRepository({
  url = process.env.SUPABASE_URL,
  serviceRoleKey = resolveSupabaseServerKey(process.env),
  fetchImpl = globalThis.fetch,
  timeoutMs = 12000
} = {}) {
  if (!url || !serviceRoleKey || typeof fetchImpl !== "function") {
    throw new Error("Cloud workflow cancellation requires Supabase credentials and fetch.");
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000) {
    throw new Error("Cloud workflow cancellation timeout is invalid.");
  }

  let base;
  try {
    const parsed = new URL(url);
    const local = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsed.hostname.toLowerCase());
    if ((parsed.protocol !== "https:" && !(local && parsed.protocol === "http:"))
      || parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error();
    base = parsed.origin;
  } catch {
    throw new Error("Cloud workflow cancellation URL must use HTTPS without embedded credentials.");
  }

  async function cancel({ runId, actorId, requestId, reason = {} } = {}) {
    for (const [value, label] of [[runId, "Run ID"], [actorId, "Actor ID"], [requestId, "Request ID"]]) {
      if (typeof value !== "string" || !UUID.test(value)) {
        throw fail(label + " must be a UUID.", "CLOUD_WORKFLOW_CANCEL_INVALID_ID");
      }
    }
    if (!object(reason)) throw fail("Cancellation reason must be a JSON object.", "CLOUD_WORKFLOW_CANCEL_INVALID_REASON");
    const message = typeof reason.message === "string" ? reason.message.trim() : "";
    if (message.length > 1000) throw fail("Cancellation reason cannot exceed 1000 characters.", "CLOUD_WORKFLOW_CANCEL_INVALID_REASON");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = {
        apikey: serviceRoleKey,
        "content-profile": "executive_visuals",
        "accept-profile": "executive_visuals",
        "content-type": "application/json",
        accept: "application/json"
      };
      if (!String(serviceRoleKey).startsWith("sb_secret_")) headers.authorization = "Bearer " + serviceRoleKey;
      const response = await fetchImpl(base + "/rest/v1/rpc/cancel_workflow_run_v1", {
        method: "POST",
        headers,
        body: JSON.stringify({
          p_run_id: runId,
          p_actor_id: actorId,
          p_request_id: requestId,
          p_reason: message ? { message } : {}
        }),
        signal: controller.signal,
        redirect: "error"
      });
      const raw = await response.text();
      if (Buffer.byteLength(raw, "utf8") > 64 * 1024) {
        throw fail("Workflow cancellation RPC response exceeded 64 KiB.", "CLOUD_WORKFLOW_CANCEL_INVALID_RESPONSE", 502);
      }
      let data = null;
      if (raw) {
        try { data = JSON.parse(raw); }
        catch { throw fail("Workflow cancellation RPC returned invalid JSON.", "CLOUD_WORKFLOW_CANCEL_INVALID_RESPONSE", 502); }
      }
      if (!response.ok) {
        const message = String(data?.message || "");
        const code = message.match(/WORKFLOW_CANCEL_[A-Z_]+/)?.[0] || "CLOUD_WORKFLOW_CANCEL_DATABASE_ERROR";
        const status = response.status === 403 ? 403 : response.status === 409 ? 409 : response.status === 400 ? 400 : 502;
        throw fail("Workflow cancellation could not be persisted (" + code + ").", code, status);
      }
      const value = Array.isArray(data) ? data[0] : data;
      if (typeof value !== "boolean") {
        throw fail("Workflow cancellation RPC returned an invalid transition receipt.", "CLOUD_WORKFLOW_CANCEL_INVALID_RESPONSE", 502);
      }
      return value;
    } catch (error) {
      if (error?.name === "AbortError") {
        throw fail("Workflow cancellation timed out.", "CLOUD_WORKFLOW_CANCEL_TIMEOUT", 504);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  return Object.freeze({ cancel });
}
