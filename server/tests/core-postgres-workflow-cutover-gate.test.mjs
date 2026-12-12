import test from "node:test";
import assert from "node:assert/strict";
import { getLegacyQueueExcludedJobTypes, shouldBlockLegacyWorkflowLifecycle, shouldBlockLegacyTimelineLifecycle } from "../core-postgres-workflow-cutover-gate.mjs";

test("legacy workflow lifecycle routes are blocked only when the PostgreSQL runtime is enabled",()=>{
 for(const path of ["/api/workflows","/api/workflows/wf-1","/api/workflows/wf-1/run","/api/workflows/wf-1/runs","/api/workflow-runs/run-1","/api/workflow-runs/run-1/approve","/api/workflow-runs/run-1/cancel"]){
  assert.equal(shouldBlockLegacyWorkflowLifecycle(path),false);
  assert.equal(shouldBlockLegacyWorkflowLifecycle(path,{corePostgresProjectsEnabled:true}),true);
 }
});

test("canonical durable workflow API routes bypass only the legacy HTTP cutover gate",()=>{
 for(const path of ["/api/workflows","/api/workflows/wf-1","/api/workflows/wf-1/run","/api/workflows/wf-1/runs","/api/workflow-runs/run-1","/api/workflow-runs/run-1/approve","/api/workflow-runs/run-1/cancel"]){
  assert.equal(shouldBlockLegacyWorkflowLifecycle(path,{
   corePostgresProjectsEnabled:true,
   durableWorkflowApiEnabled:true
  }),false,"canonical durable handler must own "+path);
  assert.equal(shouldBlockLegacyWorkflowLifecycle(path,{
   corePostgresProjectsEnabled:true,
   durableWorkflowApiEnabled:false
  }),true,"legacy SQLite route must remain blocked when canonical API is disabled");
 }
});

test("core PostgreSQL routes and unrelated endpoints are never treated as legacy workflow routes",()=>{
 for(const path of ["/api/core-postgres/projects/p-1/workflows","/api/workflows/wf-1/other","/api/projects","/api/workflow-runs","/api/jobs"]){
  assert.equal(shouldBlockLegacyWorkflowLifecycle(path,{corePostgresProjectsEnabled:true}),false);
 }
});

test("legacy SQLite worker excludes workflow jobs only in core PostgreSQL mode",()=>{
 assert.deepEqual(getLegacyQueueExcludedJobTypes(),[]);
 assert.deepEqual(getLegacyQueueExcludedJobTypes({corePostgresProjectsEnabled:false}),[]);
 assert.deepEqual(getLegacyQueueExcludedJobTypes({corePostgresProjectsEnabled:true}),["workflow.execute"]);
});

test("legacy SQLite timeline lifecycle routes fail closed in core PostgreSQL mode",()=>{
 for(const path of ["/api/timelines","/api/timelines/123e4567-e89b-42d3-a456-426614174000","/api/timelines/123e4567-e89b-42d3-a456-426614174000/otio"]){
  assert.equal(shouldBlockLegacyTimelineLifecycle(path),false);
  assert.equal(shouldBlockLegacyTimelineLifecycle(path,{corePostgresProjectsEnabled:false}),false);
  assert.equal(shouldBlockLegacyTimelineLifecycle(path,{corePostgresProjectsEnabled:true}),true);
 }
});
test("timeline cutover gate ignores unrelated and malformed routes",()=>{
 for(const path of ["/api/timelines/not-valid!","/api/timelines/123/unknown","/api/core-postgres/projects/p1/timelines","/api/workflows","/api/projects"]){
  assert.equal(shouldBlockLegacyTimelineLifecycle(path,{corePostgresProjectsEnabled:true}),false);
 }
});
