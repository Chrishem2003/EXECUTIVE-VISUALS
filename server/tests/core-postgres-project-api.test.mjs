import test from "node:test";
import assert from "node:assert/strict";
import { createCorePostgresProjectApi } from "../core-postgres-project-api.mjs";
import { CorePostgresPermissionError, WorkspaceRevisionConflictError } from "../core-postgres-project-repository.mjs";

const user = { id: "verified-user", email: "creator@example.com" };
function repository(overrides = {}) {
  const calls = [];
  return {
    calls,
    async ensureActorIdentity(...args) { calls.push(["identity", ...args]); },
    async listProjects(actor) { calls.push(["list", actor]); return [{ id: "p1" }]; },
    async createProject(actor, input) { calls.push(["create", actor, input]); return input; },
    async getProject(actor, id) { calls.push(["get", actor, id]); return { id }; },
    async readWorkspaceDocument(actor, id) { calls.push(["read", actor, id]); return { projectId: id, revision: 1, document: {} }; },
    async saveWorkspaceDocument(actor, id, document, revision) { calls.push(["save", actor, id, document, revision]); return { projectId: id, revision: 2, document }; },
    ...overrides
  };
}

test("project API lists and creates using only the authenticated actor", async () => {
  const repo = repository();
  const api = createCorePostgresProjectApi({ repository: repo, idFactory: () => "project-uuid" });
  const list = await api.handle({ method: "GET", path: "/api/core-postgres/projects", user, readJson: async () => ({}) });
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.projects, [{ id: "p1" }]);
  const created = await api.handle({ method: "POST", path: "/api/core-postgres/projects", user, readJson: async () => ({ name: "  Campaign  ", description: "Brief", settings: { brand: "A" } }) });
  assert.equal(created.status, 201);
  assert.deepEqual(repo.calls.find(call => call[0] === "create")[2], { id: "project-uuid", name: "Campaign", description: "Brief", settings: { brand: "A" } });
  assert.equal(repo.calls.filter(call => call[0] === "identity").length, 2);
  assert.equal(repo.calls[0][2].authSource, "supabase");
});

test("workspace API reads and saves with optimistic revision", async () => {
  const repo = repository();
  const api = createCorePostgresProjectApi({ repository: repo });
  const path = "/api/core-postgres/projects/p1/workspace";
  const read = await api.handle({ method: "GET", path, user, readJson: async () => ({}) });
  assert.equal(read.status, 200);
  const saved = await api.handle({ method: "PUT", path, user, readJson: async () => ({ document: { title: "Launch" }, expectedRevision: 1 }) });
  assert.equal(saved.status, 200);
  assert.deepEqual(repo.calls.find(call => call[0] === "save"), ["save", user.id, "p1", { title: "Launch" }, 1]);
});

test("API does not reveal inaccessible projects and validates request bodies", async () => {
  const repo = repository({ async getProject() { return null; } });
  const api = createCorePostgresProjectApi({ repository: repo });
  const missing = await api.handle({ method: "GET", path: "/api/core-postgres/projects/private/workspace", user, readJson: async () => ({}) });
  assert.equal(missing.status, 404);
  const bad = await api.handle({ method: "POST", path: "/api/core-postgres/projects", user, readJson: async () => null });
  assert.equal(bad.status, 400);
  const noDocument = await api.handle({ method: "PUT", path: "/api/core-postgres/projects/p1/workspace", user, readJson: async () => ({ expectedRevision: 0 }) });
  assert.equal(noDocument.status, 404);
});

test("API preserves revision conflicts and maps permission errors", async () => {
  const conflictRepo = repository({ async saveWorkspaceDocument() { throw new WorkspaceRevisionConflictError(2, 3); } });
  const api = createCorePostgresProjectApi({ repository: conflictRepo });
  const conflict = await api.handle({ method: "PUT", path: "/api/core-postgres/projects/p1/workspace", user, readJson: async () => ({ document: {}, expectedRevision: 2 }) });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error.currentRevision, 3);
  const deniedRepo = repository({ async listProjects() { throw new CorePostgresPermissionError(); } });
  const denied = await createCorePostgresProjectApi({ repository: deniedRepo }).handle({ method: "GET", path: "/api/core-postgres/projects", user, readJson: async () => ({}) });
  assert.equal(denied.status, 403);
});

test("API rejects unauthenticated callers and ignores unrelated paths", async () => {
  const api = createCorePostgresProjectApi({ repository: repository() });
  assert.equal(await api.handle({ method: "GET", path: "/api/other", user, readJson: async () => ({}) }), null);
  const denied = await api.handle({ method: "GET", path: "/api/core-postgres/projects", user: null, readJson: async () => ({}) });
  assert.equal(denied.status, 401);
});
