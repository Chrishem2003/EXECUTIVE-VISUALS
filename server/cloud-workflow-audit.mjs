import { resolveSupabaseServerKey } from "./supabase-server-credentials.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const fail = (message, code, status = 400) => Object.assign(new Error(message), { code, status });

export function createCloudWorkflowAuditRepository({
  url = process.env.SUPABASE_URL,
  serviceRoleKey = resolveSupabaseServerKey(process.env),
  fetchImpl = globalThis.fetch,
  authorize,
  timeoutMs = 15000
} = {}) {
  if (!url || !serviceRoleKey || typeof fetchImpl !== "function" || typeof authorize !== "function") {
    throw new Error("Cloud workflow audit requires Supabase credentials, fetch and a project authorization callback.");
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000) {
    throw new Error("Cloud workflow audit timeout is invalid.");
  }

  let base;
  try {
    const parsed = new URL(url);
    const local = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsed.hostname.toLowerCase());
    if ((parsed.protocol !== "https:" && !(local && parsed.protocol === "http:"))
      || parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error();
    base = parsed.origin;
  } catch {
    throw new Error("Cloud workflow audit URL must use HTTPS without embedded credentials.");
  }

  async function selectRows(path) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(base + "/rest/v1/" + path, {
        method: "GET",
        headers: {
          apikey: serviceRoleKey,
          ...(String(serviceRoleKey).startsWith("sb_secret_") ? {} : { authorization: "Bearer " + serviceRoleKey }),
          "accept-profile": "executive_visuals",
          accept: "application/json"
        },
        signal: controller.signal,
        redirect: "error"
      });
      const raw = await response.text();
      if (Buffer.byteLength(raw, "utf8") > 2 * 1024 * 1024) {
        throw fail("Workflow audit query exceeded the 2 MiB response limit.", "CLOUD_WORKFLOW_AUDIT_RESPONSE_TOO_LARGE", 502);
      }
      let data = null;
      if (raw) {
        try { data = JSON.parse(raw); }
        catch { throw fail("Workflow audit query returned invalid JSON.", "CLOUD_WORKFLOW_AUDIT_INVALID_RESPONSE", 502); }
      }
      if (!response.ok) {
        throw fail("Workflow audit query failed (HTTP " + response.status + ").", "CLOUD_WORKFLOW_AUDIT_DATABASE_ERROR", response.status === 404 ? 404 : 502);
      }
      if (!Array.isArray(data)) throw fail("Workflow audit query returned an invalid row collection.", "CLOUD_WORKFLOW_AUDIT_INVALID_RESPONSE", 502);
      return data;
    } catch (error) {
      if (error?.name === "AbortError") throw fail("Workflow audit query timed out.", "CLOUD_WORKFLOW_AUDIT_TIMEOUT", 504);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  function assertScope({ ownerId, projectId = null, runId }) {
    if (typeof ownerId !== "string" || !UUID.test(ownerId)
      || typeof runId !== "string" || !UUID.test(runId)
      || (projectId !== null && (typeof projectId !== "string" || !UUID.test(projectId)))) {
      throw fail("Workflow audit owner, run and project identifiers must be valid UUIDs.", "CLOUD_WORKFLOW_AUDIT_INVALID_ID");
    }
  }

  function mapEvent(row, expected) {
    const validId = (typeof row?.id === "number" && Number.isSafeInteger(row.id) && row.id > 0)
      || (typeof row?.id === "string" && /^[1-9][0-9]{0,18}$/.test(row.id));
    if (!object(row) || !validId || row.job_id !== expected.jobId || row.owner_id !== expected.ownerId
      || typeof row.event_type !== "string" || !/^[a-z][a-z0-9._-]{1,127}$/.test(row.event_type)
      || !object(row.event_data) || typeof row.created_at !== "string"
      || !Number.isFinite(Date.parse(row.created_at))) {
      throw fail("Workflow audit query returned an invalid event record.", "CLOUD_WORKFLOW_AUDIT_INVALID_RESPONSE", 502);
    }
    return {
      id: String(row.id),
      jobId: row.job_id,
      ownerId: row.owner_id,
      type: row.event_type,
      data: row.event_data,
      createdAt: row.created_at
    };
  }

  return Object.freeze({
    async listRunEvents({ runId, ownerId, projectId = null, limit = 50 } = {}) {
      assertScope({ runId, ownerId, projectId });
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
        throw fail("Workflow audit event limit must be between 1 and 100.", "CLOUD_WORKFLOW_AUDIT_INVALID_LIMIT");
      }
      if (projectId !== null && await authorize({ ownerId, projectId, action: "read" }) !== true) {
        throw fail("Workflow audit access denied.", "CLOUD_WORKFLOW_AUDIT_ACCESS_DENIED", 403);
      }

      const runQuery = new URLSearchParams({
        select: "id,job_id,owner_id,project_id",
        id: "eq." + runId,
        limit: "1"
      });
      if (projectId === null) runQuery.set("owner_id", "eq." + ownerId);
      else runQuery.set("project_id", "eq." + projectId);
      const runs = await selectRows("workflow_runs?" + runQuery.toString());
      if (runs.length === 0) return [];
      if (runs.length !== 1 || runs[0].id !== runId || runs[0].owner_id !== ownerId
        || (projectId === null ? runs[0].project_id !== null : runs[0].project_id !== projectId)
        || !UUID.test(runs[0].job_id || "")) {
        throw fail("Workflow audit parent run escaped the requested tenant scope.", "CLOUD_WORKFLOW_AUDIT_SCOPE_VIOLATION", 502);
      }

      const eventQuery = new URLSearchParams({
        select: "id,job_id,owner_id,event_type,event_data,created_at",
        job_id: "eq." + runs[0].job_id,
        owner_id: "eq." + ownerId,
        order: "created_at.desc,id.desc",
        limit: String(limit)
      });
      const rows = await selectRows("job_events?" + eventQuery.toString());
      return rows.map(row => mapEvent(row, { jobId: runs[0].job_id, ownerId }));
    }
  });
}
