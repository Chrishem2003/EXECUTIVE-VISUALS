import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createCloudWorkspaceDocumentRepository, createCloudWorkflowRepository } from "../cloud-application-metadata.mjs";

const ownerId = "11111111-1111-4111-8111-111111111111";
const projectId = "22222222-2222-4222-8222-222222222222";
const workflowId = "33333333-3333-4333-8333-333333333333";
const config = { url: "https://staging.example.test", serviceRoleKey: "test-service-role", authorize: async () => true };

function reply(data, status = 200) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(data) };
}

function requestDetails(url, options) {
  const parsed = new URL(url);
  return { path: parsed.pathname + parsed.search, method: options.method, body: options.body ? JSON.parse(options.body) : null, headers: options.headers };
}

test("workspace repository reads the existing JSONB document and revision", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    const call = requestDetails(url, options); calls.push(call);
    if (call.path.startsWith("/rest/v1/projects?")) return reply([{ id: projectId, owner_id: ownerId, archived_at: null }]);
    if (call.path.startsWith("/rest/v1/project_workspace_documents?")) return reply([{
      project_id: projectId, revision: 7, document: { scenes: [{ id: "scene-1" }] }, updated_at: "2026-11-30T00:00:00Z"
    }]);
    throw new Error("Unexpected request " + call.path);
  };
  const repository = createCloudWorkspaceDocumentRepository({ ...config, fetchImpl });
  const result = await repository.get({ ownerId, projectId });
  assert.equal(result.revision, 7);
  assert.equal(result.document.scenes[0].id, "scene-1");
  assert.equal(calls[1].headers["accept-profile"], "executive_visuals");
});

test("workspace repository saves with compare-and-swap revision and JSONB field mapping", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    const call = requestDetails(url, options); calls.push(call);
    if (call.path.startsWith("/rest/v1/projects?")) return reply([{ id: projectId, owner_id: ownerId, archived_at: null }]);
    if (call.method === "POST") return reply([{ ...call.body, updated_at: "2026-11-30T00:00:00Z" }], 201);
    if (call.method === "PATCH") return reply([{ project_id: projectId, revision: 3, document: call.body.document, updated_at: call.body.updated_at }]);
    throw new Error("Unexpected request " + call.path);
  };
  const repository = createCloudWorkspaceDocumentRepository({ ...config, fetchImpl });
  const first = await repository.save({ ownerId, projectId, expectedRevision: 0, document: { scenes: [] } });
  assert.equal(first.revision, 1);
  assert.equal(calls[1].body.document.scenes.length, 0);
  assert.equal(calls[1].body.revision, 1);
  const second = await repository.save({ ownerId, projectId, expectedRevision: 2, document: { scenes: [{ id: "s2" }] } });
  assert.equal(second.revision, 3);
  assert.match(calls[3].path, /revision=eq\.2/);
  assert.equal(calls[3].body.document.scenes[0].id, "s2");
});

test("workspace repository fails closed on unauthorized writes and stale revisions", async () => {
  const denied = createCloudWorkspaceDocumentRepository({
    ...config, authorize: async () => false,
    fetchImpl: async () => reply([{ id: projectId, owner_id: ownerId, archived_at: null }])
  });
  await assert.rejects(
    denied.save({ ownerId, projectId, expectedRevision: 0, document: {} }),
    error => error.code === "CLOUD_METADATA_ACCESS_DENIED"
  );

  const conflict = createCloudWorkspaceDocumentRepository({
    ...config,
    fetchImpl: async (url, options) => {
      const call = requestDetails(url, options);
      if (call.path.startsWith("/rest/v1/projects?")) return reply([{ id: projectId, owner_id: ownerId, archived_at: null }]);
      if (call.method === "PATCH") return reply([]);
      throw new Error("Unexpected request " + call.path);
    }
  });
  await assert.rejects(
    conflict.save({ ownerId, projectId, expectedRevision: 4, document: {} }),
    error => error.code === "CLOUD_WORKSPACE_REVISION_CONFLICT" && error.status === 409
  );
});

test("workflow repository creates immutable graph hash snapshots and performs revision-checked updates", async () => {
  const calls = [];
  let stored;
  const fetchImpl = async (url, options) => {
    const call = requestDetails(url, options); calls.push(call);
    if (call.path.startsWith("/rest/v1/projects?")) return reply([{ id: projectId, owner_id: ownerId, archived_at: null }]);
    if (call.method === "POST" && call.path.startsWith("/rest/v1/workflows?")) {
      stored = { ...call.body, created_at: "2026-11-30T00:00:00Z", updated_at: "2026-11-30T00:00:00Z" };
      return reply([stored], 201);
    }
    if (call.method === "GET" && call.path.startsWith("/rest/v1/workflows?")) return reply([stored]);
    if (call.method === "PATCH" && call.path.startsWith("/rest/v1/workflows?")) {
      stored = { ...stored, ...call.body };
      return reply([stored]);
    }
    throw new Error("Unexpected request " + call.path);
  };
  const repository = createCloudWorkflowRepository({ ...config, fetchImpl });
  const graph = { nodes: [{ id: "n1", type: "input" }], edges: [] };
  const created = await repository.create({ ownerId, projectId, name: "My workflow", graph });
  assert.equal(created.revision, 1);
  assert.equal(created.graph.id, created.id);
  assert.equal(created.graph.projectId, projectId);
  assert.equal(created.graphHash, createHash("sha256").update(JSON.stringify(created.graph)).digest("hex"));

  const nextGraph = { nodes: [{ id: "n1", type: "input" }, { id: "n2", type: "output" }], edges: [] };
  const updated = await repository.update({ ownerId, workflowId: created.id, expectedRevision: 1, name: "Updated workflow", graph: nextGraph });
  assert.equal(updated.revision, 2);
  assert.equal(updated.name, "Updated workflow");
  assert.equal(updated.graph.id, created.id);
  assert.equal(updated.graph.projectId, projectId);
  assert.equal(updated.graphHash, createHash("sha256").update(JSON.stringify(updated.graph)).digest("hex"));
  assert.equal(calls.some(call => call.method === "PATCH" && /revision=eq\.1/.test(call.path)), true);
});

test("workflow repository includes only owner and authorized project workflows", async () => {
  const accessibleProject = "44444444-4444-4444-8444-444444444444";
  const calls = [];
  const fetchImpl = async (url, options) => {
    const call = requestDetails(url, options); calls.push(call);
    if (call.path.startsWith("/rest/v1/projects?select=id&owner_id=")) return reply([{ id: projectId }]);
    if (call.path.startsWith("/rest/v1/project_members?")) return reply([{ project_id: accessibleProject }]);
    if (call.path.startsWith("/rest/v1/projects?select=id,owner_id")) return reply([{ id: call.path.includes(accessibleProject) ? accessibleProject : projectId, owner_id: ownerId, archived_at: null }]);
    if (call.path.startsWith("/rest/v1/workflows?")) return reply([
      { id: workflowId, owner_id: ownerId, project_id: null, name: "Personal", revision: 1, graph: { nodes: [], edges: [] }, graph_hash: "a".repeat(64) },
      { id: "55555555-5555-4555-8555-555555555555", owner_id: "66666666-6666-4666-8666-666666666666", project_id: projectId, name: "Project", revision: 1, graph: { nodes: [], edges: [] }, graph_hash: "b".repeat(64) }
    ]);
    throw new Error("Unexpected request " + call.path);
  };
  const repository = createCloudWorkflowRepository({ ...config, fetchImpl });
  const result = await repository.list({ ownerId });
  assert.equal(result.length, 2);
  assert.equal(calls.some(call => call.path.includes("project_id.in.(")), true);
});

test("workflow repository rejects stale revisions and unauthenticated ownership", async () => {
  const fetchImpl = async (url, options) => {
    const call = requestDetails(url, options);
    if (call.path.startsWith("/rest/v1/workflows?")) return reply([{
      id: workflowId, owner_id: ownerId, project_id: null, name: "Personal", revision: 3,
      graph: { nodes: [], edges: [] }, graph_hash: "a".repeat(64)
    }]);
    throw new Error("Unexpected request " + call.path);
  };
  const repository = createCloudWorkflowRepository({ ...config, fetchImpl });
  await assert.rejects(
    repository.update({ ownerId, workflowId, expectedRevision: 2, graph: { nodes: [], edges: [] } }),
    error => error.code === "CLOUD_WORKFLOW_REVISION_CONFLICT"
  );
  await assert.rejects(
    repository.get({ ownerId: "77777777-7777-4777-8777-777777777777", workflowId }),
    error => error.code === "CLOUD_WORKFLOW_ACCESS_DENIED"
  );
});
