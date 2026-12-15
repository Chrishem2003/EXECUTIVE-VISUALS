import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createCorePostgresSeriesProductionApi } from "../core-postgres-series-production-api.mjs";
import { createCorePostgresTimelineApi } from "../core-postgres-timeline-api.mjs";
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
    const seriesApi=createCorePostgresSeriesProductionApi({repository});
    await repository.addProjectMember("rls-owner-a",projectId,"rls-viewer-a","viewer");
    assert.equal(await repository.getProjectAccessRole("rls-owner-a",projectId),"owner");
    assert.equal(await repository.getProjectAccessRole("rls-viewer-a",projectId),"viewer");
    assert.equal(await repository.getProjectAccessRole("rls-other-b",projectId),null);
    const seriesPlan={
      id:"series-postgres-"+randomUUID(),schemaVersion:1,title:"RLS-backed Series",
      premise:"A private series production plan",format:"documentary",genre:"Documentary",
      defaults:{episodeRuntimeSeconds:60},
      seasons:[{id:"season-1",number:1,title:"Season 1",episodes:[{
        id:"episode-1",number:1,title:"Episode 1",scenes:[{
          id:"scene-1",title:"Opening",shots:[{id:"shot-1",durationSeconds:60,prompt:"A maker at work",status:"planned"}]
        }]
      }]}],
      createdAt:"2026-12-06T10:00:00.000Z",updatedAt:"2026-12-06T10:00:00.000Z"
    };
    const seriesPath="/api/core-postgres/projects/"+projectId+"/series/"+seriesPlan.id;
    const savedSeries=await seriesApi.handle({
      method:"PUT",path:seriesPath,user:{id:"rls-owner-a",email:"owner@example.invalid"},
      readJson:async()=>({plan:seriesPlan,expectedRevision:0})
    });
    assert.equal(savedSeries.status,200);
    assert.equal(savedSeries.body.workspaceRevision,1);
    const viewerRead=await seriesApi.handle({
      method:"GET",path:seriesPath,user:{id:"rls-viewer-a",email:"viewer@example.invalid"},readJson:async()=>({})
    });
    assert.equal(viewerRead.status,200);
    assert.deepEqual(viewerRead.body.plan,seriesPlan);
    const viewerWrite=await seriesApi.handle({
      method:"PUT",path:seriesPath,user:{id:"rls-viewer-a",email:"viewer@example.invalid"},
      readJson:async()=>({plan:{...seriesPlan,title:"Unauthorized edit"},expectedRevision:1})
    });
    assert.equal(viewerWrite.status,403);
    const crossTenantRead=await seriesApi.handle({
      method:"GET",path:seriesPath,user:{id:"rls-other-b",email:"other@example.invalid"},readJson:async()=>({})
    });
    assert.equal(crossTenantRead.status,404);
    const timelineApi=createCorePostgresTimelineApi({repository});
    const timelineId="timeline-postgres-"+randomUUID();
    const timelinePath="/api/core-postgres/projects/"+projectId+"/timelines/"+timelineId;
    const timelineDocument={id:timelineId,projectId,name:"RLS-backed episode timeline",revision:1,
      frameRate:{numerator:24,denominator:1},width:1920,height:1080,pixelAspectRatio:1,
      tracks:[{id:"picture",name:"Picture",kind:"video",enabled:true,locked:false,clips:[]}],
      markers:[{id:"scene-1",name:"Opening",start:{value:0,rate:1},duration:{value:60,rate:1}}],
      createdAt:"2026-12-06T10:00:00.000Z",updatedAt:"2026-12-06T10:00:00.000Z"};
    const timelineSaved=await timelineApi.handle({
      method:"PUT",path:timelinePath,user:{id:"rls-owner-a",email:"owner@example.invalid"},
      readJson:async()=>({timeline:timelineDocument,expectedWorkspaceRevision:1})
    });
    assert.equal(timelineSaved.status,200);
    assert.equal(timelineSaved.body.timeline.revision,1);
    const timelineViewerRead=await timelineApi.handle({
      method:"GET",path:timelinePath,user:{id:"rls-viewer-a",email:"viewer@example.invalid"},readJson:async()=>({})
    });
    assert.equal(timelineViewerRead.status,200);
    assert.deepEqual(timelineViewerRead.body.timeline,timelineSaved.body.timeline);
    const timelineViewerWrite=await timelineApi.handle({
      method:"PUT",path:timelinePath,user:{id:"rls-viewer-a",email:"viewer@example.invalid"},
      readJson:async()=>({timeline:{...timelineDocument,name:"Unauthorized timeline edit"},expectedWorkspaceRevision:2})
    });
    assert.equal(timelineViewerWrite.status,403);
    const timelineCrossTenant=await timelineApi.handle({
      method:"GET",path:timelinePath,user:{id:"rls-other-b",email:"other@example.invalid"},readJson:async()=>({})
    });
    assert.equal(timelineCrossTenant.status,404);


    await repository.ensureActorIdentity("rls-new-member", {
      email: "rls-new-member@example.invalid",
      authSource: "supabase"
    });
    const initialMembers = await repository.listProjectMembers("rls-owner-a", "rls-project-a");
    assert.equal(initialMembers.length, 3);
    const addedMember = await repository.addProjectMember("rls-owner-a", "rls-project-a", "rls-new-member", "viewer");
    assert.equal(addedMember.role, "viewer");
    assert.equal((await repository.listProjectMembers("rls-new-member", "rls-project-a")).length, 4);
    const promotedMember = await repository.updateProjectMember("rls-owner-a", "rls-project-a", "rls-new-member", "editor");
    assert.equal(promotedMember.role, "editor");
    await assert.rejects(
      repository.addProjectMember("rls-editor-a", "rls-project-a", "rls-viewer-a", "reviewer"),
      error => error instanceof CorePostgresPermissionError
    );
    assert.equal(await repository.removeProjectMember("rls-owner-a", "rls-project-a", "rls-new-member"), true);
    const membershipAudit = await withCorePostgresActorTransaction(pool, "rls-owner-a", client =>
      client.query(
        `SELECT event_type, subject_id, details_json
         FROM executive_visuals_core.audit_events
         WHERE project_id = $1 AND subject_id = $2
         ORDER BY id ASC`,
        ["rls-project-a", "rls-new-member"]
      )
    );
    assert.deepEqual(membershipAudit.rows.map(row => row.event_type), [
      "project.member.added", "project.member.role_changed", "project.member.removed"
    ]);
    assert.equal(JSON.parse(membershipAudit.rows[0].details_json).role, "viewer");
    assert.equal(await repository.getProject("rls-new-member", "rls-project-a"), null);
    assert.equal(await repository.removeProjectMember("rls-owner-a", "rls-project-a", "rls-new-member"), false);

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
      const persistedSeriesWorkspace=await restartedRepository.readWorkspaceDocument("rls-owner-a",projectId);
      assert.equal(persistedSeriesWorkspace?.revision,2);
      assert.deepEqual(persistedSeriesWorkspace?.document.seriesProductionPlans[seriesPlan.id],seriesPlan);
      assert.deepEqual(persistedSeriesWorkspace?.document.timelineDocuments[timelineId],timelineSaved.body.timeline);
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
