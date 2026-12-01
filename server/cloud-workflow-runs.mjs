import { resolveSupabaseServerKey } from "./supabase-server-credentials.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const fail = (message, code, status = 400) => Object.assign(new Error(message), { code, status });

export function createCloudWorkflowRunRepository({
  url = process.env.SUPABASE_URL,
  serviceRoleKey = resolveSupabaseServerKey(process.env),
  fetchImpl = globalThis.fetch,
  authorize,
  timeoutMs = 15000
} = {}) {
  if (!url || !serviceRoleKey || typeof fetchImpl !== "function" || typeof authorize !== "function") {
    throw new Error("Cloud workflow runs require Supabase credentials, fetch and a project authorization callback.");
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000) throw new Error("Cloud workflow run timeout is invalid.");
  let base;
  try {
    const parsed = new URL(url);
    const local = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsed.hostname.toLowerCase());
    if ((parsed.protocol !== "https:" && !(local && parsed.protocol === "http:")) || parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error();
    base = parsed.origin;
  } catch {
    throw new Error("Cloud workflow run URL must use HTTPS without embedded credentials.");
  }

  async function rpc(args, functionName = "create_workflow_run_v1") {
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
      const response = await fetchImpl(base + "/rest/v1/rpc/" + functionName, {
        method: "POST", headers, body: JSON.stringify(args), signal: controller.signal
      });
      const raw = await response.text();
      let data = null;
      if (raw) {
        try { data = JSON.parse(raw); }
        catch { throw fail("Workflow run RPC returned invalid JSON.", "CLOUD_WORKFLOW_RUN_INVALID_RESPONSE", 502); }
      }
      if (!response.ok) {
        const code = String(data?.message || "").match(/WORKFLOW_RUN_[A-Z_]+/)?.[0] || "CLOUD_WORKFLOW_RUN_DATABASE_ERROR";
        const status = response.status === 409 || response.status === 400 ? response.status : 502;
        throw fail("Workflow run could not be persisted (" + code + ").", code, status);
      }
      return data;
    } catch (error) {
      if (error?.name === "AbortError") throw fail("Workflow run persistence timed out.", "CLOUD_WORKFLOW_RUN_TIMEOUT", 504);
      throw error;
    } finally {
      clearTimeout(timer);
    }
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
      if (Buffer.byteLength(raw, "utf8") > 4 * 1024 * 1024) {
        throw fail("Workflow run query exceeded the 4 MiB response limit.", "CLOUD_WORKFLOW_RUN_RESPONSE_TOO_LARGE", 502);
      }
      let data = null;
      if (raw) {
        try { data = JSON.parse(raw); }
        catch { throw fail("Workflow run query returned invalid JSON.", "CLOUD_WORKFLOW_RUN_INVALID_RESPONSE", 502); }
      }
      if (!response.ok) {
        throw fail("Workflow run query failed (HTTP " + response.status + ").", "CLOUD_WORKFLOW_RUN_DATABASE_ERROR", response.status === 404 ? 404 : 502);
      }
      if (!Array.isArray(data)) throw fail("Workflow run query returned an invalid row collection.", "CLOUD_WORKFLOW_RUN_INVALID_RESPONSE", 502);
      return data;
    } catch (error) {
      if (error?.name === "AbortError") throw fail("Workflow run query timed out.", "CLOUD_WORKFLOW_RUN_TIMEOUT", 504);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  function mapRun(row) {
    const statuses = ["queued", "running", "awaiting_approval", "blocked", "completed", "partial", "failed", "cancelled"];
    if (!object(row) || !UUID.test(row.id || "") || !UUID.test(row.workflow_id || "")
      || !UUID.test(row.owner_id || "") || !UUID.test(row.job_id || "")
      || (row.project_id !== null && row.project_id !== undefined && !UUID.test(row.project_id))
      || !Number.isSafeInteger(row.workflow_revision) || row.workflow_revision < 1
      || typeof row.snapshot_hash !== "string" || !/^[a-f0-9]{64}$/.test(row.snapshot_hash)
      || !object(row.snapshot) || !statuses.includes(row.status)
      || (row.error !== null && row.error !== undefined && !object(row.error))
      || typeof row.created_at !== "string" || typeof row.updated_at !== "string") {
      throw fail("Workflow run query returned an invalid run record.", "CLOUD_WORKFLOW_RUN_INVALID_RESPONSE", 502);
    }
    return {
      id: row.id,
      workflowId: row.workflow_id,
      ownerId: row.owner_id,
      projectId: row.project_id ?? null,
      jobId: row.job_id,
      workflowRevision: row.workflow_revision,
      snapshotHash: row.snapshot_hash,
      snapshot: row.snapshot,
      status: row.status,
      error: row.error ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      completedAt: row.completed_at ?? null
    };
  }

  function mapNode(row) {
    const statuses = ["pending", "running", "completed", "failed", "blocked", "awaiting_approval", "skipped"];
    if (!object(row) || typeof row.node_id !== "string" || !row.node_id.trim() || row.node_id.length > 256
      || !statuses.includes(row.status) || !Number.isSafeInteger(row.attempt) || row.attempt < 0 || row.attempt > 1000
      || (row.input !== null && row.input !== undefined && !object(row.input))
      || (row.output !== null && row.output !== undefined && !object(row.output))
      || (row.error !== null && row.error !== undefined && !object(row.error))) {
      throw fail("Workflow run query returned an invalid node record.", "CLOUD_WORKFLOW_RUN_INVALID_RESPONSE", 502);
    }
    return {
      nodeId: row.node_id,
      status: row.status,
      attempt: row.attempt,
      input: row.input ?? {},
      output: row.output ?? null,
      error: row.error ?? null,
      startedAt: row.started_at ?? null,
      completedAt: row.completed_at ?? null
    };
  }

  function assertReadScope({ ownerId, projectId = null }) {
    if (typeof ownerId !== "string" || !UUID.test(ownerId)) throw fail("Owner ID must be a UUID.", "CLOUD_WORKFLOW_RUN_INVALID_ID");
    if (projectId !== null && (typeof projectId !== "string" || !UUID.test(projectId))) throw fail("Project ID must be a UUID or null.", "CLOUD_WORKFLOW_RUN_INVALID_ID");
  }

  return Object.freeze({
    async create({
      runId, jobId, workflowId, ownerId, projectId = null,
      workflowRevision, snapshot, snapshotHash, nodes
    } = {}) {
      for (const [value, label] of [[runId, "Run ID"], [jobId, "Job ID"], [workflowId, "Workflow ID"], [ownerId, "Owner ID"]]) {
        if (typeof value !== "string" || !UUID.test(value)) throw fail(label + " must be a UUID.", "CLOUD_WORKFLOW_RUN_INVALID_ID");
      }
      if (projectId !== null && (typeof projectId !== "string" || !UUID.test(projectId))) throw fail("Project ID must be a UUID or null.", "CLOUD_WORKFLOW_RUN_INVALID_ID");
      if (!Number.isSafeInteger(workflowRevision) || workflowRevision < 1) throw fail("Workflow revision must be a positive integer.", "CLOUD_WORKFLOW_RUN_INVALID_REVISION");
      if (!object(snapshot) || typeof snapshotHash !== "string" || !/^[a-f0-9]{64}$/.test(snapshotHash)) throw fail("Workflow snapshot and SHA-256 hash are required.", "CLOUD_WORKFLOW_RUN_INVALID_SNAPSHOT");
      if (!Array.isArray(nodes) || nodes.length < 1 || nodes.length > 5000) throw fail("Workflow run requires 1–5000 node states.", "CLOUD_WORKFLOW_RUN_INVALID_NODES");
      const ids = new Set();
      for (const node of nodes) {
        if (!object(node) || typeof node.nodeId !== "string" || !node.nodeId.trim() || ids.has(node.nodeId)) throw fail("Workflow node IDs must be unique and non-empty.", "CLOUD_WORKFLOW_RUN_INVALID_NODES");
        ids.add(node.nodeId);
        if (!["pending", "skipped"].includes(node.status)) throw fail("Initial workflow node state must be pending or skipped.", "CLOUD_WORKFLOW_RUN_INVALID_NODES");
        if (node.status === "pending" && node.output !== undefined && node.output !== null) throw fail("Pending workflow nodes cannot have output.", "CLOUD_WORKFLOW_RUN_INVALID_NODES");
        if (node.status === "skipped" && !object(node.output)) throw fail("Skipped workflow nodes require a JSON object output.", "CLOUD_WORKFLOW_RUN_INVALID_NODES");
        if (node.output !== undefined && node.output !== null && !object(node.output)) throw fail("Workflow node output must be a JSON object or null.", "CLOUD_WORKFLOW_RUN_INVALID_NODES");
      }
      if (projectId !== null && await authorize({ ownerId, projectId, action: "write" }) !== true) {
        throw fail("Workflow execution access denied.", "CLOUD_WORKFLOW_RUN_ACCESS_DENIED", 403);
      }
      const rows = await rpc({
        p_run_id: runId,
        p_job_id: jobId,
        p_workflow_id: workflowId,
        p_owner_id: ownerId,
        p_project_id: projectId,
        p_workflow_revision: workflowRevision,
        p_snapshot_hash: snapshotHash,
        p_snapshot: snapshot,
        p_nodes: nodes.map(node => ({ nodeId: node.nodeId, status: node.status, output: node.output ?? null }))
      });
      const row = Array.isArray(rows) ? rows[0] : rows;
      if (!row || row.run_id !== runId || row.job_id !== jobId || typeof row.status !== "string" || typeof row.replayed !== "boolean") {
        throw fail("Workflow run RPC returned an invalid persistence receipt.", "CLOUD_WORKFLOW_RUN_INVALID_RECEIPT", 502);
      }
      return { runId: row.run_id, jobId: row.job_id, status: row.status, replayed: row.replayed };
    },
    async list({ workflowId, ownerId, projectId = null, limit = 50 } = {}) {
      assertReadScope({ ownerId, projectId });
      if (typeof workflowId !== "string" || !UUID.test(workflowId)) throw fail("Workflow ID must be a UUID.", "CLOUD_WORKFLOW_RUN_INVALID_ID");
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw fail("Workflow run list limit must be between 1 and 100.", "CLOUD_WORKFLOW_RUN_INVALID_LIMIT");
      if (projectId !== null && await authorize({ ownerId, projectId, action: "read" }) !== true) {
        throw fail("Workflow run access denied.", "CLOUD_WORKFLOW_RUN_ACCESS_DENIED", 403);
      }
      const query = new URLSearchParams({
        select: "id,workflow_id,owner_id,project_id,job_id,workflow_revision,snapshot_hash,snapshot,status,error,created_at,updated_at,completed_at",
        workflow_id: "eq." + workflowId,
        order: "created_at.desc",
        limit: String(limit)
      });
      if (projectId === null) query.set("owner_id", "eq." + ownerId);
      else query.set("project_id", "eq." + projectId);
      const rows = await selectRows("workflow_runs?" + query.toString());
      if (rows.some(row => row.workflow_id !== workflowId || (projectId === null ? row.owner_id !== ownerId || row.project_id !== null : row.owner_id !== ownerId || row.project_id !== projectId))) {
        throw fail("Workflow run query returned a row outside the requested access scope.", "CLOUD_WORKFLOW_RUN_SCOPE_VIOLATION", 502);
      }
      return rows.map(mapRun);
    },

    async get({ runId, ownerId, projectId = null, includeNodes = true } = {}) {
      assertReadScope({ ownerId, projectId });
      if (typeof runId !== "string" || !UUID.test(runId)) throw fail("Run ID must be a UUID.", "CLOUD_WORKFLOW_RUN_INVALID_ID");
      if (typeof includeNodes !== "boolean") throw fail("includeNodes must be boolean.", "CLOUD_WORKFLOW_RUN_INVALID_INPUT");
      if (projectId !== null && await authorize({ ownerId, projectId, action: "read" }) !== true) {
        throw fail("Workflow run access denied.", "CLOUD_WORKFLOW_RUN_ACCESS_DENIED", 403);
      }
      const query = new URLSearchParams({
        select: "id,workflow_id,owner_id,project_id,job_id,workflow_revision,snapshot_hash,snapshot,status,error,created_at,updated_at,completed_at",
        id: "eq." + runId,
        limit: "1"
      });
      if (projectId === null) query.set("owner_id", "eq." + ownerId);
      else query.set("project_id", "eq." + projectId);
      const rows = await selectRows("workflow_runs?" + query.toString());
      if (rows.length === 0) return null;
      if (rows.length !== 1 || rows[0].id !== runId || (projectId === null ? rows[0].owner_id !== ownerId || rows[0].project_id !== null : rows[0].owner_id !== ownerId || rows[0].project_id !== projectId)) {
        throw fail("Workflow run query returned a row outside the requested access scope.", "CLOUD_WORKFLOW_RUN_SCOPE_VIOLATION", 502);
      }
      const run = mapRun(rows[0]);
      if (!includeNodes) return { ...run, nodes: [] };
      const nodeQuery = new URLSearchParams({
        select: "node_id,status,attempt,input,output,error,started_at,completed_at",
        run_id: "eq." + runId,
        order: "node_id.asc"
      });
      const nodes = await selectRows("workflow_node_runs?" + nodeQuery.toString());
      return { ...run, nodes: nodes.map(mapNode) };
    },

    async checkReadiness() {
      const result = await rpc({}, "workflow_run_enqueue_readiness_v1");
      if (result !== true) throw fail("Atomic workflow enqueue RPC is not installed.", "CLOUD_WORKFLOW_RUN_NOT_READY", 503);
      return { backend: "supabase-postgres", ready: true, atomicRunAndQueue: true };
    }
  });
}
