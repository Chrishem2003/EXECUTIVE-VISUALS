import { createHash, randomUUID } from "node:crypto";
import { resolveSupabaseServerKey } from "./supabase-server-credentials.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const fail = (message, code, status = 400) => Object.assign(new Error(message), { code, status });
const jsonBytes = value => Buffer.byteLength(JSON.stringify(value), "utf8");

function endpoint(value) {
  let parsed;
  try { parsed = new URL(value); } catch { throw new Error("Application metadata URL must be absolute."); }
  const local = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsed.hostname.toLowerCase());
  if ((parsed.protocol !== "https:" && !(local && parsed.protocol === "http:")) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("Application metadata URL must use HTTPS without embedded credentials.");
  }
  return parsed.origin;
}

function createRestClient({ url, serviceRoleKey, fetchImpl, timeoutMs }) {
  const base = endpoint(url);
  async function request(path, { method = "GET", body = null, prefer = "return=representation" } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = {
        apikey: serviceRoleKey,
        "accept-profile": "executive_visuals",
        "content-profile": "executive_visuals",
        accept: "application/json",
        prefer
      };
      if (!String(serviceRoleKey).startsWith("sb_secret_")) headers.authorization = "Bearer " + serviceRoleKey;
      if (body !== null) headers["content-type"] = "application/json";
      const response = await fetchImpl(base + "/rest/v1/" + path, {
        method, headers, ...(body === null ? {} : { body: JSON.stringify(body) }), signal: controller.signal
      });
      const raw = await response.text();
      let data = null;
      if (raw) {
        try { data = JSON.parse(raw); }
        catch { throw new Error("Application metadata database returned invalid JSON."); }
      }
      if (!response.ok) {
        const error = fail("Application metadata database request failed (HTTP " + response.status + ").", "CLOUD_METADATA_HTTP_" + response.status, response.status);
        throw error;
      }
      return data;
    } catch (error) {
      if (error?.name === "AbortError") throw fail("Application metadata request timed out.", "CLOUD_METADATA_TIMEOUT", 504);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  return request;
}

function validateCommon({ url, serviceRoleKey, fetchImpl, authorize, timeoutMs }) {
  if (!url || !serviceRoleKey || typeof fetchImpl !== "function" || typeof authorize !== "function") {
    throw new Error("Cloud application metadata requires Supabase credentials, fetch and an authorization callback.");
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000) throw new Error("Cloud application metadata timeout is invalid.");
  return createRestClient({ url, serviceRoleKey, fetchImpl, timeoutMs });
}

function validUuid(value, label) {
  if (typeof value !== "string" || !UUID.test(value)) throw fail(label + " must be a UUID.", "CLOUD_METADATA_INVALID_ID");
  return value;
}

async function assertProjectAccess(request, authorize, ownerId, projectId, action) {
  validUuid(ownerId, "Owner ID");
  validUuid(projectId, "Project ID");
  const rows = await request("projects?select=id,owner_id,archived_at&id=eq." + encodeURIComponent(projectId) + "&limit=1");
  const project = Array.isArray(rows) ? rows[0] : null;
  if (!project || project.archived_at) throw fail("Project not found.", "CLOUD_METADATA_PROJECT_NOT_FOUND", 404);
  if (await authorize({ ownerId, projectId, action }) !== true) throw fail("Project access denied.", "CLOUD_METADATA_ACCESS_DENIED", 403);
  return project;
}

export function createCloudWorkspaceDocumentRepository({
  url = process.env.SUPABASE_URL,
  serviceRoleKey = resolveSupabaseServerKey(process.env),
  fetchImpl = globalThis.fetch,
  authorize,
  timeoutMs = 12000,
  maxDocumentBytes = 3 * 1024 * 1024
} = {}) {
  const request = validateCommon({ url, serviceRoleKey, fetchImpl, authorize, timeoutMs });
  if (!Number.isInteger(maxDocumentBytes) || maxDocumentBytes < 1024 || maxDocumentBytes > 10 * 1024 * 1024) throw new Error("Workspace document size limit is invalid.");

  async function get({ ownerId, projectId } = {}) {
    await assertProjectAccess(request, authorize, ownerId, projectId, "read");
    const rows = await request("project_workspace_documents?select=project_id,revision,document,updated_at&project_id=eq." + encodeURIComponent(projectId) + "&limit=1");
    const row = Array.isArray(rows) ? rows[0] : null;
    return row ? {
      projectId: row.project_id,
      revision: Number(row.revision),
      document: object(row.document) ? row.document : {},
      updatedAt: row.updated_at || null
    } : { projectId, revision: 0, document: {}, updatedAt: null };
  }

  return Object.freeze({
    get,
    async save({ ownerId, projectId, expectedRevision, document } = {}) {
      await assertProjectAccess(request, authorize, ownerId, projectId, "write");
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw fail("Expected workspace revision must be a non-negative integer.", "CLOUD_WORKSPACE_REVISION_INVALID");
      if (!object(document)) throw fail("Workspace document must be a JSON object.", "CLOUD_WORKSPACE_DOCUMENT_INVALID");
      if (jsonBytes(document) > maxDocumentBytes) throw fail("Workspace document exceeds the configured size limit.", "CLOUD_WORKSPACE_DOCUMENT_TOO_LARGE", 413);
      const nextRevision = expectedRevision + 1;
      const payload = { project_id: projectId, revision: nextRevision, document, updated_at: new Date().toISOString() };
      let rows;
      if (expectedRevision === 0) {
        try {
          rows = await request("project_workspace_documents?select=project_id,revision,document,updated_at", { method: "POST", body: payload });
        } catch (error) {
          if (error?.status === 409) throw fail("Workspace revision changed. Refresh and retry.", "CLOUD_WORKSPACE_REVISION_CONFLICT", 409);
          throw error;
        }
      } else {
        rows = await request(
          "project_workspace_documents?project_id=eq." + encodeURIComponent(projectId) + "&revision=eq." + expectedRevision + "&select=project_id,revision,document,updated_at",
          { method: "PATCH", body: { revision: nextRevision, document, updated_at: payload.updated_at } }
        );
      }
      if (!Array.isArray(rows) || rows.length !== 1 || Number(rows[0].revision) !== nextRevision) {
        throw fail("Workspace revision changed. Refresh and retry.", "CLOUD_WORKSPACE_REVISION_CONFLICT", 409);
      }
      return { projectId, revision: nextRevision, document: rows[0].document, updatedAt: rows[0].updated_at };
    },
    async checkReadiness() {
      const rows = await request("project_workspace_documents?select=project_id&limit=0");
      if (!Array.isArray(rows)) throw fail("Workspace document readiness returned an invalid response.", "CLOUD_WORKSPACE_READINESS_INVALID", 503);
      return { backend: "supabase-postgres", ready: true, durableAcrossDeploys: true };
    }
  });
}

export function createCloudWorkflowRepository({
  url = process.env.SUPABASE_URL,
  serviceRoleKey = resolveSupabaseServerKey(process.env),
  fetchImpl = globalThis.fetch,
  authorize,
  timeoutMs = 12000,
  maxGraphBytes = 1024 * 1024
} = {}) {
  const request = validateCommon({ url, serviceRoleKey, fetchImpl, authorize, timeoutMs });
  if (!Number.isInteger(maxGraphBytes) || maxGraphBytes < 1024 || maxGraphBytes > 5 * 1024 * 1024) throw new Error("Workflow graph size limit is invalid.");

  function normalizeGraph(graph) {
    if (!object(graph) || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) throw fail("Workflow graph must contain nodes and edges arrays.", "CLOUD_WORKFLOW_GRAPH_INVALID");
    if (jsonBytes(graph) > maxGraphBytes) throw fail("Workflow graph exceeds the configured size limit.", "CLOUD_WORKFLOW_GRAPH_TOO_LARGE", 413);
    const graphJson = JSON.stringify(graph);
    return { graph, graphHash: createHash("sha256").update(graphJson).digest("hex") };
  }

  async function authorizeScope(ownerId, projectId, action) {
    validUuid(ownerId, "Owner ID");
    if (projectId === null || projectId === undefined) return;
    await assertProjectAccess(request, authorize, ownerId, projectId, action);
  }

  function map(row) {
    return {
      id: row.id, ownerId: row.owner_id, projectId: row.project_id || null,
      name: row.name, revision: Number(row.revision), graph: row.graph,
      graphHash: row.graph_hash, createdAt: row.created_at, updatedAt: row.updated_at
    };
  }

  async function get({ ownerId, workflowId } = {}) {
    validUuid(ownerId, "Owner ID");
    validUuid(workflowId, "Workflow ID");
    const rows = await request("workflows?select=id,owner_id,project_id,name,revision,graph,graph_hash,created_at,updated_at&id=eq." + encodeURIComponent(workflowId) + "&limit=1");
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) return null;
    if (row.project_id) await authorizeScope(ownerId, row.project_id, "read");
    else if (row.owner_id !== ownerId) throw fail("Workflow access denied.", "CLOUD_WORKFLOW_ACCESS_DENIED", 403);
    return map(row);
  }

  return Object.freeze({
    get,
    async list({ ownerId, projectId = null, limit = 100, offset = 0 } = {}) {
      validUuid(ownerId, "Owner ID");
      limit = Math.max(1, Math.min(200, Number.isInteger(limit) ? limit : 100));
      offset = Math.max(0, Math.min(100000, Number.isInteger(offset) ? offset : 0));
      let filter;
      if (projectId !== null) {
        await authorizeScope(ownerId, projectId, "read");
        filter = "project_id=eq." + encodeURIComponent(projectId);
      } else {
        const [ownedProjects, memberships] = await Promise.all([
          request("projects?select=id&owner_id=eq." + encodeURIComponent(ownerId) + "&archived_at=is.null"),
          request("project_members?select=project_id&member_id=eq." + encodeURIComponent(ownerId))
        ]);
        if (!Array.isArray(ownedProjects) || !Array.isArray(memberships)) throw fail("Accessible project lookup returned an invalid response.", "CLOUD_WORKFLOW_PROJECT_LOOKUP_INVALID", 502);
        const candidateIds = [...new Set([
          ...ownedProjects.map(row => row.id),
          ...memberships.map(row => row.project_id)
        ].filter(id => typeof id === "string" && UUID.test(id)))];
        const accessibleIds = [];
        for (const candidateId of candidateIds) {
          try {
            await authorizeScope(ownerId, candidateId, "read");
            accessibleIds.push(candidateId);
          } catch (error) {
            if (!["CLOUD_METADATA_ACCESS_DENIED", "CLOUD_METADATA_PROJECT_NOT_FOUND"].includes(error?.code)) throw error;
          }
        }
        filter = accessibleIds.length
          ? "or=(owner_id.eq." + ownerId + ",project_id.in.(" + accessibleIds.join(",") + "))"
          : "owner_id=eq." + encodeURIComponent(ownerId) + "&project_id=is.null";
      }
      const rows = await request("workflows?select=id,owner_id,project_id,name,revision,graph,graph_hash,created_at,updated_at&" + filter + "&order=updated_at.desc&limit=" + limit + "&offset=" + offset);
      if (!Array.isArray(rows)) throw fail("Workflow list returned an invalid response.", "CLOUD_WORKFLOW_INVALID_RESPONSE", 502);
      return rows.filter(row => row.owner_id === ownerId || row.project_id !== null).map(map);
    },
    async create({ ownerId, projectId = null, name = "Untitled workflow", graph } = {}) {
      validUuid(ownerId, "Owner ID");
      if (projectId !== null) await authorizeScope(ownerId, projectId, "write");
      if (typeof name !== "string" || !name.trim() || name.trim().length > 160) throw fail("Workflow name must contain 1–160 characters.", "CLOUD_WORKFLOW_NAME_INVALID");
      const normalized = normalizeGraph(graph);
      const id = randomUUID();
      const persistedGraph = { ...normalized.graph, id, projectId: projectId || "" };
      const graphJson = JSON.stringify(persistedGraph);
      const graphHash = createHash("sha256").update(graphJson).digest("hex");
      const rows = await request("workflows?select=id,owner_id,project_id,name,revision,graph,graph_hash,created_at,updated_at", {
        method: "POST",
        body: { id, owner_id: ownerId, project_id: projectId, name: name.trim(), revision: 1, graph: persistedGraph, graph_hash: graphHash }
      });
      if (!Array.isArray(rows) || rows.length !== 1 || rows[0].id !== id || rows[0].owner_id !== ownerId) {
        throw fail("Workflow creation returned an invalid receipt.", "CLOUD_WORKFLOW_CREATE_INVALID", 502);
      }
      return map(rows[0]);
    },
    async update({ ownerId, workflowId, expectedRevision, name, graph } = {}) {
      const current = await get({ ownerId, workflowId });
      if (!current) throw fail("Workflow not found.", "CLOUD_WORKFLOW_NOT_FOUND", 404);
      if (!Number.isInteger(expectedRevision) || expectedRevision !== current.revision) throw fail("Workflow revision changed. Refresh and retry.", "CLOUD_WORKFLOW_REVISION_CONFLICT", 409);
      if (current.projectId) await authorizeScope(ownerId, current.projectId, "write");
      if (name !== undefined && (typeof name !== "string" || !name.trim() || name.trim().length > 160)) throw fail("Workflow name must contain 1–160 characters.", "CLOUD_WORKFLOW_NAME_INVALID");
      const normalized = normalizeGraph(graph);
      const persistedGraph = { ...normalized.graph, id: current.id, projectId: current.projectId || "" };
      const graphHash = createHash("sha256").update(JSON.stringify(persistedGraph)).digest("hex");
      const nextRevision = current.revision + 1;
      const rows = await request(
        "workflows?id=eq." + encodeURIComponent(workflowId) + "&revision=eq." + expectedRevision + "&select=id,owner_id,project_id,name,revision,graph,graph_hash,created_at,updated_at",
        { method: "PATCH", body: { name: name === undefined ? current.name : name.trim(), revision: nextRevision, graph: persistedGraph, graph_hash: graphHash, updated_at: new Date().toISOString() } }
      );
      if (!Array.isArray(rows) || rows.length !== 1) throw fail("Workflow revision changed. Refresh and retry.", "CLOUD_WORKFLOW_REVISION_CONFLICT", 409);
      return map(rows[0]);
    },
    async checkReadiness() {
      const rows = await request("workflows?select=id&limit=0");
      if (!Array.isArray(rows)) throw fail("Workflow readiness returned an invalid response.", "CLOUD_WORKFLOW_READINESS_INVALID", 503);
      return { backend: "supabase-postgres", ready: true, durableAcrossDeploys: true };
    }
  });
}
