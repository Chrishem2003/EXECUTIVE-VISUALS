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

test("membership API lists, adds, updates and removes existing project members", async () => {
  const repo = repository({
    async listProjectMembers(actor, projectId) { this.calls.push(["members", actor, projectId]); return [{ projectId, memberId: "member-1", role: "viewer" }]; },
    async addProjectMember(actor, projectId, memberId, role) { this.calls.push(["member-add", actor, projectId, memberId, role]); return { projectId, memberId, role }; },
    async updateProjectMember(actor, projectId, memberId, role) { this.calls.push(["member-update", actor, projectId, memberId, role]); return { projectId, memberId, role }; },
    async removeProjectMember(actor, projectId, memberId) { this.calls.push(["member-remove", actor, projectId, memberId]); return true; }
  });
  const api = createCorePostgresProjectApi({ repository: repo });
  const collection = "/api/core-postgres/projects/p1/members";
  const listed = await api.handle({ method: "GET", path: collection, user, readJson: async () => ({}) });
  assert.equal(listed.status, 200);
  assert.equal(listed.body.members[0].role, "viewer");

  const added = await api.handle({ method: "POST", path: collection, user, readJson: async () => ({ memberId: "member-2", role: "editor" }) });
  assert.equal(added.status, 201);
  assert.deepEqual(repo.calls.find(call => call[0] === "member-add"), ["member-add", user.id, "p1", "member-2", "editor"]);

  const updated = await api.handle({ method: "PATCH", path: collection + "/member-2", user, readJson: async () => ({ role: "reviewer" }) });
  assert.equal(updated.status, 200);
  assert.deepEqual(repo.calls.find(call => call[0] === "member-update"), ["member-update", user.id, "p1", "member-2", "reviewer"]);

  const removed = await api.handle({ method: "DELETE", path: collection + "/member-2", user, readJson: async () => ({}) });
  assert.equal(removed.status, 200);
  assert.equal(removed.body.removed, true);
});

test("membership API rejects invalid roles and maps duplicate or unknown accounts", async () => {
  const invalid = await createCorePostgresProjectApi({ repository: repository() }).handle({
    method: "POST", path: "/api/core-postgres/projects/p1/members", user,
    readJson: async () => ({ memberId: "member-2", role: "owner" })
  });
  assert.equal(invalid.status, 400);

  const duplicateRepo = repository({ async addProjectMember() { throw Object.assign(new Error("duplicate"), { code: "23505" }); } });
  const duplicate = await createCorePostgresProjectApi({ repository: duplicateRepo }).handle({
    method: "POST", path: "/api/core-postgres/projects/p1/members", user,
    readJson: async () => ({ memberId: "member-2", role: "viewer" })
  });
  assert.equal(duplicate.status, 409);

  const missingRepo = repository({ async addProjectMember() { throw Object.assign(new Error("missing account"), { code: "23503" }); } });
  const missing = await createCorePostgresProjectApi({ repository: missingRepo }).handle({
    method: "POST", path: "/api/core-postgres/projects/p1/members", user,
    readJson: async () => ({ memberId: "unknown", role: "viewer" })
  });
  assert.equal(missing.status, 404);

  const duplicateProjectRepo = repository({ async createProject() { throw Object.assign(new Error("duplicate project"), { code: "23505" }); } });
  const duplicateProject = await createCorePostgresProjectApi({ repository: duplicateProjectRepo }).handle({
    method: "POST", path: "/api/core-postgres/projects", user, readJson: async () => ({ name: "Existing" })
  });
  assert.equal(duplicateProject.status, 409);
  assert.equal(duplicateProject.body.error.code, "PROJECT_ALREADY_EXISTS");
});

test("membership API enforces authenticated project visibility and role failures", async () => {
  const inaccessibleRepo = repository({ async getProject() { return null; } });
  const inaccessible = await createCorePostgresProjectApi({ repository: inaccessibleRepo }).handle({
    method: "GET", path: "/api/core-postgres/projects/private/members", user, readJson: async () => ({})
  });
  assert.equal(inaccessible.status, 404);

  const deniedRepo = repository({ async addProjectMember() { throw new CorePostgresPermissionError(); } });
  const denied = await createCorePostgresProjectApi({ repository: deniedRepo }).handle({
    method: "POST", path: "/api/core-postgres/projects/p1/members", user,
    readJson: async () => ({ memberId: "member-2", role: "viewer" })
  });
  assert.equal(denied.status, 403);
});
