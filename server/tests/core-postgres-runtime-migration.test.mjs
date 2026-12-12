import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("core PostgreSQL runtime migration adds bounded indexes and append-only usage RLS",async()=>{
 const sql=await readFile(new URL("../migrations/postgres/0003-core-runtime-persistence.sql",import.meta.url),"utf8");
 for(const name of ["assets_project_created_idx","workflows_project_updated_idx","jobs_queue_admission_idx","workflow_runs_job_id_idx","workflow_node_runs_run_idx","model_usage_events_owner_created_idx"])assert.match(sql,new RegExp(name));
 assert.match(sql,/ALTER TABLE executive_visuals_core\.assets ALTER COLUMN byte_size TYPE BIGINT/);
 assert.match(sql,/workflow_runs_job_id_fkey/);
 assert.match(sql,/CREATE POLICY model_usage_events_project_read[\s\S]*project_can_read/);
 assert.match(sql,/CREATE POLICY model_usage_events_project_insert[\s\S]*project_can_edit/);
 assert.match(sql,/DROP POLICY IF EXISTS model_usage_events_project_update/);
 assert.match(sql,/DROP POLICY IF EXISTS model_usage_events_project_delete/);
});
