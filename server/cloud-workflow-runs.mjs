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

  async function readRows(path) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = {
        apikey: serviceRoleKey,
        "accept-profile": "executive_visuals",
        "content-profile": "executive_visuals",
        accept: "application/json"
      };
      if (!String(serviceRoleKey).startsWith("sb_secret_")) headers.authorization = "Bearer " + serviceRoleKey;
      const response = await fetchImpl(base + "/rest/v1/" + path, {
        method: "GET", headers, signal: controller.signal
      });
      const raw = await response.text();
      let data = null;
      if (raw) {
        try { data = JSON.parse(raw); }
        catch { throw fail("Workflow run query returned invalid JSON.", "CLOUD_WORKFLOW_RUN_INVALID_RESPONSE", 502); }
      }
      if (!response.ok) throw fail("Workflow run query could not be completed.", "CLOUD_WORKFLOW_RUN_READ_FAILED", 502);
      if (!Array.isArray(data)) throw fail("Workflow run query returned an invalid collection.", "CLOUD_WORKFLOW_RUN_INVALID_RESPONSE", 502);
      return data;
    } catch (error) {
      if (error?.name === "AbortError") throw fail("Workflow run query timed out.", "CLOUD_WORKFLOW_RUN_TIMEOUT", 504);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  function mapRun(row) {
    return {
      runId: row.id,
      jobId: row.job_id,
      workflowId: row.workflow_id,
      ownerId: row.owner_id,
      projectId: row.project_id || null,
      workflowRevision: Number(row.workflow_revision),
      snapshotHash: row.snapshot_hash,
      snapshot: row.snapshot,
      status: row.status,
      error: row.error || null,
      createdAt: row.created_at || null,
      updatedAt: row.updated_at || null,
      completedAt: row.completed_at || null
    };
  }

  return Object.freeze({
    async getRun({ ownerId, runId } = {}) {
      for (const [value, label] of [[ownerId, "Owner ID"], [runId, "Run ID"]]) {
        if (typeof value !== "string" || !UUID.test(value)) throw fail(label + " must be a UUID.", "CLOUD_WORKFLOW_RUN_INVALID_ID");
      }
      const query = new URLSearchParams({
        select: "id,job_id,workflow_id,owner_id,project_id,workflow_revision,snapshot_hash,snapshot,status,error,created_at,updated_at,completed_at",
        id: "eq." + runId,
        limit: "1"
      });
      const rows = await readRows("workflow_runs?" + query.toString());
      const row = rows[0];
      if (!row) return null;
      if (row.project_id) {
        if (await authorize({ ownerId, projectId: row.project_id, action: "read" }) !== true) {
          throw fail("Workflow execution access denied.", "CLOUD_WORKFLOW_RUN_ACCESS_DENIED", 403);
        }
      } else if (row.owner_id !== ownerId) {
        throw fail("Workflow execution access denied.", "CLOUD_WORKFLOW_RUN_ACCESS_DENIED", 403);
      }
      const nodeQuery = new URLSearchParams({
        select: "node_id,status,attempt,input,output,error,started_at,completed_at",
        run_id: "eq." + runId,
        order: "node_id.asc"
      });
      const nodeRows = await readRows("workflow_node_runs?" + nodeQuery.toString());
      return {
        ...mapRun(row),
        nodes: nodeRows.map(node => ({
          nodeId: node.node_id,
          status: node.status,
          attempt: Number(node.attempt || 0),
          input: node.input || {},
          output: node.output || null,
          error: node.error || null,
          startedAt: node.started_at || null,
          completedAt: node.completed_at || null
        }))
      };
    },
    async listRuns({ ownerId, projectId = null, limit = 50, offset = 0 } = {}) {
      if (typeof ownerId !== "string" || !UUID.test(ownerId)) throw fail("Owner ID must be a UUID.", "CLOUD_WORKFLOW_RUN_INVALID_ID");
      if (projectId !== null && (typeof projectId !== "string" || !UUID.test(projectId))) {
        throw fail("Project ID must be a UUID or null.", "CLOUD_WORKFLOW_RUN_INVALID_ID");
      }
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw fail("Workflow run page size must be between 1 and 100.", "CLOUD_WORKFLOW_RUN_INVALID_PAGE");
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) throw fail("Workflow run offset is invalid.", "CLOUD_WORKFLOW_RUN_INVALID_PAGE");
      if (projectId !== null && await authorize({ ownerId, projectId, action: "read" }) !== true) {
        throw fail("Workflow execution access denied.", "CLOUD_WORKFLOW_RUN_ACCESS_DENIED", 403);
      }
      const query = new URLSearchParams({
        select: "id,job_id,workflow_id,owner_id,project_id,workflow_revision,snapshot_hash,snapshot,status,error,created_at,updated_at,completed_at",
        order: "created_at.desc,id.asc",
        limit: String(limit),
        offset: String(offset)
      });
      if (projectId !== null) query.set("project_id", "eq." + projectId);
      else {
        query.set("owner_id", "eq." + ownerId);
        query.set("project_id", "is.null");
      }
      const rows = await readRows("workflow_runs?" + query.toString());
      return rows.map(mapRun);
    },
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
    async checkReadiness() {
      const result = await rpc({}, "workflow_run_enqueue_readiness_v1");
      if (result !== true) throw fail("Atomic workflow enqueue RPC is not installed.", "CLOUD_WORKFLOW_RUN_NOT_READY", 503);
      return { backend: "supabase-postgres", ready: true, atomicRunAndQueue: true };
    }
  });
}
