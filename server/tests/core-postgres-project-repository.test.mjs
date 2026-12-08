import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import {
  CorePostgresPermissionError,
  WorkspaceRevisionConflictError,
  createCorePostgresProjectRepository,
  withCorePostgresActorTransaction
} from "../core-postgres-project-repository.mjs";

test("actor transaction sets identity locally, commits and releases", async () => {
  const calls = [];
  const client = {
    async query(sql, values) { calls.push({ sql, values }); return { rows: [] }; },
    release() { calls.push({ sql: "RELEASE" }); }
  };
  const pool = { async connect() { calls.push({ sql: "CONNECT" }); return client; } };
  const result = await withCorePostgresActorTransaction(pool, "actor-123", async tx => {
    calls.push({ sql: "WORK" });
    assert.equal(tx, client);
    return "ok";
  });
  assert.equal(result, "ok");
  assert.deepEqual(calls.map(item => item.sql), [
    "CONNECT", "BEGIN", "SELECT set_config('app.current_user_id', $1, true)", "WORK", "COMMIT", "RELEASE"
  ]);
  assert.deepEqual(calls[2].values, ["actor-123"]);
});

test("actor transaction rolls back and releases after operation failure", async () => {
  const calls = [];
  const client = {
    async query(sql) { calls.push(sql); return { rows: [] }; },
    release() { calls.push("RELEASE"); }
  };
  const pool = { async connect() { return client; } };
  await assert.rejects(
    withCorePostgresActorTransaction(pool, "actor-123", async () => { throw new Error("write failed"); }),
    /write failed/
  );
  assert.deepEqual(calls, ["BEGIN", "SELECT set_config('app.current_user_id', $1, true)", "ROLLBACK", "RELEASE"]);
});

test("invalid actor identity is rejected before a connection is acquired", async () => {
  let connected = false;
  const pool = { async connect() { connected = true; throw new Error("unexpected connection"); } };
  await assert.rejects(withCorePostgresActorTransaction(pool, "  ", async () => null), /actorId/);
  assert.equal(connected, false);
});

const connectionString = process.env.CORE_POSTGRES_TEST_URL;
test("project/workspace repository enforces RLS and survives a pool restart", { skip: !connectionString }, async () => {
  const pool = new Pool({ connectionString, max: 1, ssl: false });
  const repository = createCorePostgresProjectRepository(pool);
  const projectId = "batch322-" + randomUUID();
  let poolClosed = false;

  try {
    const actorContext = await withCorePostgresActorTransaction(pool, "rls-owner-a", async client => {
      const result = await client.query("SELECT current_setting('app.current_user_id', true) AS configured, executive_visuals_core.current_actor_id() AS actor");
      return result.rows[0];
    });
    assert.equal(actorContext.configured, "rls-owner-a");
    assert.equal(actorContext.actor, "rls-owner-a");
    const created = await repository.createProject("rls-owner-a", {
      id: projectId,
      name: "Repository integration project",
      description: "Disposable PostgreSQL 17 integration fixture",
      settings: { source: "batch-322" }
    });
    assert.equal(created.id, projectId);
    assert.equal(created.ownerId, "rls-owner-a");
    assert.deepEqual(created.settings, { source: "batch-322" });

    const ownerProjects = await repository.listProjects("rls-owner-a");
    assert.ok(ownerProjects.some(project => project.id === projectId));
    assert.equal(ownerProjects.some(project => project.id === "rls-project-b"), false);
    assert.equal(await repository.getProject("rls-other-b", "rls-project-a"), null);
    assert.equal(await repository.readWorkspaceDocument("rls-other-b", "rls-project-a"), null);

    const first = await repository.saveWorkspaceDocument("rls-owner-a", "rls-project-a", { version: 2 }, 1);
    assert.equal(first.revision, 2);
    const second = await repository.saveWorkspaceDocument("rls-editor-a", "rls-project-a", { version: 3 }, 2);
    assert.equal(second.revision, 3);
    assert.deepEqual(second.document, { version: 3 });

    await assert.rejects(
      repository.saveWorkspaceDocument("rls-owner-a", "rls-project-a", { stale: true }, 2),
      error => error instanceof WorkspaceRevisionConflictError
    );
    await assert.rejects(
      repository.saveWorkspaceDocument("rls-viewer-a", "rls-project-a", { denied: true }, 3),
      error => error instanceof CorePostgresPermissionError
    );
    await assert.rejects(
      repository.saveWorkspaceDocument("rls-other-b", "rls-project-a", { crossTenant: true }, null),
      error => error instanceof CorePostgresPermissionError
    );

    const leakedContext = await pool.query("SELECT current_setting('app.current_user_id', true) AS actor");
    assert.ok(leakedContext.rows[0].actor === null || leakedContext.rows[0].actor === "");

    await pool.end();
    poolClosed = true;
    const restartedPool = new Pool({ connectionString, max: 1, ssl: false });
    try {
      const restartedRepository = createCorePostgresProjectRepository(restartedPool);
      const persistedProject = await restartedRepository.getProject("rls-owner-a", projectId);
      const persistedDocument = await restartedRepository.readWorkspaceDocument("rls-owner-a", "rls-project-a");
      assert.equal(persistedProject?.id, projectId);
      assert.equal(persistedDocument?.revision, 3);
      assert.deepEqual(persistedDocument?.document, { version: 3 });
    } finally {
      await restartedPool.end();
    }
  } finally {
    if (!poolClosed) await pool.end();
  }
});

test("actor identity upsert is transaction-scoped and accepts only verified auth sources", async () => {
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes("INSERT INTO executive_visuals_core.users")) {
        return { rows: [{ id: values[0], email: values[1], auth_source: values[2] }] };
      }
      return { rows: [] };
    },
    release() { calls.push({ sql: "RELEASE" }); }
  };
  const repository = createCorePostgresProjectRepository({ async connect() { return client; } });
  const identity = await repository.ensureActorIdentity("verified-user-1", {
    email: "creator@example.com",
    authSource: "supabase"
  });
  assert.deepEqual(identity, { id: "verified-user-1", email: "creator@example.com", authSource: "supabase" });
  assert.match(calls[2].sql, /INSERT INTO executive_visuals_core\.users/);
  assert.deepEqual(calls[2].values, ["verified-user-1", "creator@example.com", "supabase"]);
  await assert.rejects(repository.ensureActorIdentity("verified-user-1", {
    email: "creator@example.com",
    authSource: "untrusted"
  }), /authSource/);
});


test("project access-role lookup is actor-scoped and normalizes unknown roles to no access", async () => {
  const calls = [];
  let role = "editor";
  const client = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes("SELECT CASE")) return { rows: role ? [{ access_role: role }] : [] };
      return { rows: [] };
    },
    release() { calls.push({ sql: "RELEASE" }); }
  };
  const repository = createCorePostgresProjectRepository({ async connect() { return client; } });
  assert.equal(await repository.getProjectAccessRole("actor-123", "project-456"), "editor");
  assert.match(calls[2].sql, /LEFT JOIN executive_visuals_core\.project_members/);
  assert.match(calls[2].sql, /p\.owner_id = \$1/);
  assert.deepEqual(calls[2].values, ["actor-123", "project-456"]);
  assert.equal(calls.at(-1).sql, "RELEASE");

  calls.length = 0;
  role = "owner";
  assert.equal(await repository.getProjectAccessRole("actor-123", "project-456"), "owner");
  calls.length = 0;
  role = "unexpected";
  assert.equal(await repository.getProjectAccessRole("actor-123", "project-456"), null);
  calls.length = 0;
  role = null;
  assert.equal(await repository.getProjectAccessRole("actor-123", "project-456"), null);
  await assert.rejects(repository.getProjectAccessRole(" ", "project-456"), /actorId/);
});
