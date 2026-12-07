import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const path="../../database/neon/migrations/0025_workflow_heygen_video_translation_tasks.sql";

test("HeyGen translation migration creates per-language tenant-scoped durable tasks",async()=>{
 const sql=await readFile(new URL(path,import.meta.url),"utf8");
 assert.match(sql,/CREATE TABLE executive_visuals\.workflow_video_translation_tasks/);
 assert.match(sql,/UNIQUE\(run_id,node_id,target_language\)/);
 assert.match(sql,/UNIQUE\(provider,provider_translation_id\)/);
 assert.match(sql,/REFERENCES executive_visuals\.workflow_provider_budget_reservations/);
 assert.match(sql,/REFERENCES executive_visuals\.workflow_assets/);
 assert.match(sql,/b\.provider='heygen'/);
 assert.match(sql,/b\.model='video-translation'/);
 assert.match(sql,/b\.state='reserved'/);
 assert.match(sql,/a\.owner_id=p_owner_id AND a\.project_id=p_project_id/);
});

test("HeyGen translation completion claims use skip-locked leases and fenced output checkpoints",async()=>{
 const sql=await readFile(new URL(path,import.meta.url),"utf8");
 assert.match(sql,/claim_next_workflow_video_translation_completion_v1/);
 assert.match(sql,/FOR UPDATE SKIP LOCKED/);
 assert.match(sql,/renew_workflow_video_translation_completion_v1/);
 assert.match(sql,/completion_claim_worker=p_worker AND completion_claim_token=p_claim_token/);
 assert.match(sql,/checkpoint_workflow_video_translation_output_v1/);
 assert.match(sql,/finish_workflow_video_translation_completion_v1/);
 assert.match(sql,/finish_workflow_video_translation_node_settlement_v1/);
 assert.match(sql,/pg_advisory_xact_lock/);
 assert.match(sql,/p_actual_amount<=maximum_usd/);
 assert.match(sql,/node_settlement_id=p_settlement_id/);
 assert.doesNotMatch(sql,/\\\\nREVOKE|\\\\nGRANT/);
});

test("HeyGen translation task tables deny direct role access and expose only narrow worker RPCs",async()=>{
 const sql=await readFile(new URL(path,import.meta.url),"utf8");
 assert.match(sql,/REVOKE ALL ON executive_visuals\.workflow_video_translation_tasks FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login/);
 assert.match(sql,/GRANT EXECUTE ON FUNCTION executive_visuals\.claim_next_workflow_video_translation_completion_v1[\s\S]*TO executive_visuals_worker_login/);
 assert.doesNotMatch(sql,/GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE executive_visuals\.workflow_video_translation_tasks/);
});
