import test from "node:test";
import assert from "node:assert/strict";
import { getLegacyQueueExcludedJobTypes, shouldBlockLegacyWorkflowLifecycle } from "../core-postgres-workflow-cutover-gate.mjs";

test("legacy workflow lifecycle routes are blocked only when the PostgreSQL runtime is enabled",()=>{
 for(const path of ["/api/workflows","/api/workflows/wf-1","/api/workflows/wf-1/run","/api/workflows/wf-1/runs","/api/workflow-runs/run-1","/api/workflow-runs/run-1/approve"]){
  assert.equal(shouldBlockLegacyWorkflowLifecycle(path),false);
  assert.equal(shouldBlockLegacyWorkflowLifecycle(path,{corePostgresProjectsEnabled:true}),true);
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
