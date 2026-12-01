const API_ORIGIN = "https://api.dev.runwayml.com";
const API_VERSION = "2024-11-06";
const fail = (message, code) => Object.assign(new Error(message), { code });

function timestamp(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function validateWindow(from, to) {
  const start = timestamp(from);
  const end = timestamp(to);
  if (!start || !end || start >= end || start.toISOString() !== new Date(from).toISOString() ||
      end.toISOString() !== new Date(to).toISOString()) {
    throw fail("Runway workspace usage requires a valid ISO-8601 from/to window with from before to.", "RUNWAY_WORKSPACE_USAGE_WINDOW_INVALID");
  }
}

function normalizeRow(row) {
  if (!row || typeof row !== "object" || Array.isArray(row) ||
      typeof row.transactionId !== "string" || !row.transactionId.trim() || row.transactionId.length > 256 ||
      !(row.taskId === null || typeof row.taskId === "string" && row.taskId.length <= 256) ||
      !(row.status === null || typeof row.status === "string") ||
      !(row.outputType === null || typeof row.outputType === "string") ||
      !(row.outputCount === null || Number.isSafeInteger(row.outputCount) && row.outputCount >= 0) ||
      !timestamp(row.timestamp) ||
      !Number.isSafeInteger(row.userId) || row.userId < 0 ||
      !Number.isSafeInteger(row.workspaceId) || row.workspaceId < 0 ||
      typeof row.workspaceName !== "string" ||
      !(row.projectId === null || typeof row.projectId === "string") ||
      !(row.projectName === null || typeof row.projectName === "string") ||
      typeof row.tool !== "string" || !row.tool.trim() ||
      !Number.isSafeInteger(row.credits) ||
      row.unit !== "credits" || !["charge", "refund"].includes(row.type) ||
      (row.type === "charge" && row.credits < 0) ||
      (row.type === "refund" && row.credits > 0)) {
    throw fail("Runway workspace usage returned a malformed generation transaction row.", "RUNWAY_WORKSPACE_USAGE_ROW_INVALID");
  }
  // Email is intentionally discarded: workspace reports can contain member PII.
  return Object.freeze({
    transactionId: row.transactionId,
    taskId: row.taskId,
    status: row.status,
    outputType: row.outputType,
    outputCount: row.outputCount,
    timestamp: new Date(row.timestamp).toISOString(),
    userId: row.userId,
    workspaceId: row.workspaceId,
    workspaceName: row.workspaceName,
    projectId: row.projectId,
    projectName: row.projectName,
    tool: row.tool,
    credits: row.credits,
    unit: row.unit,
    type: row.type
  });
}

function retryDelay(response) {
  const raw = response.headers?.get?.("retry-after");
  const seconds = raw === null || raw === undefined ? 1 : Number(raw);
  return Number.isFinite(seconds) ? Math.max(250, Math.min(30000, seconds * 1000)) : 1000;
}

/**
 * Read-only client for Runway's Enterprise linked web-app workspace ledger.
 * This is not the API-project usage ledger and must not settle API-submitted jobs.
 * No network calls occur until listUsage is invoked.
 */
export function createRunwayEnterpriseWorkspaceUsageClient({
  apiKey = process.env.RUNWAY_API_KEY || process.env.RUNWAYML_API_SECRET,
  enabled = process.env.RUNWAY_WORKSPACE_USAGE_ENABLED === "true",
  fetchImpl = globalThis.fetch,
  timeoutMs = 15000,
  maxPages = 500,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
} = {}) {
  const key = String(apiKey || "").trim();
  if (enabled !== true) throw fail("Runway Enterprise workspace reporting is disabled.", "RUNWAY_WORKSPACE_USAGE_DISABLED");
  if (!key) throw fail("Runway Enterprise workspace reporting requires a server-side API key.", "RUNWAY_WORKSPACE_USAGE_KEY_REQUIRED");
  if (typeof fetchImpl !== "function" || typeof sleep !== "function" ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000 ||
      !Number.isInteger(maxPages) || maxPages < 1 || maxPages > 5000) {
    throw fail("Runway Enterprise workspace reporting client configuration is invalid.", "RUNWAY_WORKSPACE_USAGE_CONFIG_INVALID");
  }

  async function requestPage(url) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let response;
      try {
        response = await fetchImpl(url, {
          method: "GET",
          headers: {
            authorization: "Bearer " + key,
            "X-Runway-Version": API_VERSION,
            accept: "application/json"
          },
          signal: controller.signal,
          redirect: "error"
        });
      } catch (error) {
        throw fail(error?.name === "AbortError" ? "Runway workspace usage request timed out." : "Runway workspace usage is unavailable.", "RUNWAY_WORKSPACE_USAGE_UNAVAILABLE");
      } finally {
        clearTimeout(timer);
      }
      if (response.status === 429 && attempt < 3) {
        await sleep(retryDelay(response));
        continue;
      }
      if (response.status === 401 || response.status === 403) {
        throw fail("Runway workspace reporting requires an Enterprise plan and an authorized linked workspace.", "RUNWAY_WORKSPACE_USAGE_ACCESS_DENIED");
      }
      if (response.status === 400) {
        throw fail("Runway rejected the workspace usage filters or the linked workspace scope.", "RUNWAY_WORKSPACE_USAGE_QUERY_INVALID");
      }
      if (response.status === 429 || response.status >= 500) {
        throw fail("Runway workspace usage is temporarily unavailable; retry the same closed reporting window.", "RUNWAY_WORKSPACE_USAGE_UNAVAILABLE");
      }
      if (!response.ok) throw fail("Runway workspace usage request failed (HTTP " + response.status + ").", "RUNWAY_WORKSPACE_USAGE_QUERY_FAILED");
      const raw = await response.text();
      if (Buffer.byteLength(raw) > 2 * 1024 * 1024) throw fail("Runway workspace usage page exceeded 2 MiB.", "RUNWAY_WORKSPACE_USAGE_RESPONSE_INVALID");
      let page;
      try { page = JSON.parse(raw); } catch { throw fail("Runway workspace usage returned invalid JSON.", "RUNWAY_WORKSPACE_USAGE_RESPONSE_INVALID"); }
      if (!page || typeof page !== "object" || !Array.isArray(page.data) || page.data.length > 100 ||
          typeof page.hasMore !== "boolean" ||
          !(page.nextCursor === null || typeof page.nextCursor === "string") ||
          (page.hasMore && (!page.nextCursor || page.nextCursor.length > 1000)) ||
          (!page.hasMore && page.nextCursor !== null)) {
        throw fail("Runway workspace usage page has an invalid pagination envelope.", "RUNWAY_WORKSPACE_USAGE_RESPONSE_INVALID");
      }
      return page;
    }
    throw fail("Runway workspace usage retry limit was exceeded.", "RUNWAY_WORKSPACE_USAGE_UNAVAILABLE");
  }

  async function listUsage({ from, to, organizationId, workspaceIds, limit = 100 } = {}) {
    validateWindow(from, to);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 ||
        (organizationId !== undefined && (typeof organizationId !== "string" || !/^[0-9a-f-]{36}$/i.test(organizationId))) ||
        (workspaceIds !== undefined && (!Array.isArray(workspaceIds) || workspaceIds.length < 1 || workspaceIds.length > 50 ||
          workspaceIds.some(id => !Number.isSafeInteger(id) || id < 0)))) {
      throw fail("Runway workspace usage filters are invalid.", "RUNWAY_WORKSPACE_USAGE_QUERY_INVALID");
    }
    const transactions = new Map();
    let cursor = null;
    let pages = 0;
    while (true) {
      if (++pages > maxPages) throw fail("Runway workspace usage pagination exceeded its safety limit.", "RUNWAY_WORKSPACE_USAGE_PAGINATION_LIMIT");
      const url = new URL(API_ORIGIN + "/v1/organization/webapp/usage");
      url.searchParams.set("from", from);
      url.searchParams.set("to", to);
      url.searchParams.set("limit", String(limit));
      if (organizationId) url.searchParams.set("organizationId", organizationId);
      if (workspaceIds) url.searchParams.set("workspaceIds", workspaceIds.join(","));
      if (cursor) url.searchParams.set("cursor", cursor);
      const page = await requestPage(url);
      for (const raw of page.data) {
        const row = normalizeRow(raw);
        const prior = transactions.get(row.transactionId);
        if (prior && JSON.stringify(prior) !== JSON.stringify(row)) {
          throw fail("Runway repeated a transaction ID with conflicting row data.", "RUNWAY_WORKSPACE_USAGE_DUPLICATE_CONFLICT");
        }
        if (!prior) transactions.set(row.transactionId, row);
      }
      if (!page.hasMore) break;
      if (page.nextCursor === cursor) throw fail("Runway workspace usage repeated a pagination cursor.", "RUNWAY_WORKSPACE_USAGE_RESPONSE_INVALID");
      cursor = page.nextCursor;
      await sleep(1050); // Runway documents 10 requests per 10 seconds per API project.
    }
    return Object.freeze([...transactions.values()]);
  }

  return Object.freeze({ listUsage });
}

/** Net signed credits for one linked web-app generation; null task IDs never match. */
export function summarizeRunwayWorkspaceTaskUsage(rows, taskId) {
  if (!Array.isArray(rows) || typeof taskId !== "string" || !taskId.trim()) {
    throw fail("Workspace task usage summary requires rows and an exact task ID.", "RUNWAY_WORKSPACE_USAGE_INPUT_INVALID");
  }
  const matching = rows.filter(row => row?.taskId === taskId);
  const transactionIds = new Set();
  let chargedCredits = 0;
  let refundedCredits = 0;
  for (const row of matching) {
    if (!row || typeof row.transactionId !== "string" || transactionIds.has(row.transactionId) ||
        !Number.isSafeInteger(row.credits) || row.unit !== "credits" ||
        !["charge", "refund"].includes(row.type) ||
        (row.type === "charge" && row.credits < 0) ||
        (row.type === "refund" && row.credits > 0)) {
      throw fail("Workspace task usage summary contains invalid or duplicate transactions.", "RUNWAY_WORKSPACE_USAGE_ROW_INVALID");
    }
    transactionIds.add(row.transactionId);
    if (row.type === "charge") chargedCredits += row.credits;
    else refundedCredits += Math.abs(row.credits);
  }
  if (!matching.length || chargedCredits < 1 || !Number.isSafeInteger(chargedCredits) ||
      !Number.isSafeInteger(refundedCredits) || refundedCredits > chargedCredits) {
    throw fail("Workspace task usage has no consistent settled charge/refund ledger.", "RUNWAY_WORKSPACE_USAGE_NOT_SETTLED");
  }
  return Object.freeze({
    taskId,
    transactionCount: matching.length,
    chargedCredits,
    refundedCredits,
    netCredits: chargedCredits - refundedCredits,
    amountUsd: Number(((chargedCredits - refundedCredits) * 0.01).toFixed(2)),
    transactionIds: Object.freeze([...transactionIds].sort())
  });
}
