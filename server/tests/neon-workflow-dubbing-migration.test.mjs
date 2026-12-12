import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

test("workflow dubbing migration creates tenant-scoped tasks and a durable webhook inbox",async()=>{
 const sql=await readFile(new URL("../../database/neon/migrations/0022_workflow_elevenlabs_dubbing_tasks.sql",import.meta.url),"utf8");
 assert.match(sql,/CREATE TABLE executive_visuals\.workflow_dubbing_tasks/);
 assert.match(sql,/CREATE TABLE executive_visuals\.workflow_dubbing_webhook_inbox/);
 assert.match(sql,/UNIQUE\(provider,provider_project_id,provider_language_id\)/);
 assert.match(sql,/UNIQUE\(provider,event_hash,provider_language_id\)/);
 assert.match(sql,/REFERENCES executive_visuals\.workflow_provider_budget_reservations/);
 assert.match(sql,/REFERENCES executive_visuals\.workflow_assets/);
 assert.match(sql,/completion_claim_token uuid/);
 assert.match(sql,/completion_lease_expires_at timestamptz/);
});

test("task registration binds immutable run, job, node, tenant, source asset and reserved ElevenLabs budget",async()=>{
 const sql=await readFile(new URL("../../database/neon/migrations/0022_workflow_elevenlabs_dubbing_tasks.sql",import.meta.url),"utf8");
 const register=sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION executive_visuals.register_workflow_dubbing_task_v1"),sql.indexOf("CREATE OR REPLACE FUNCTION executive_visuals.get_workflow_dubbing_task_v1"));
 assert.match(register,/workflow_runs r/);
 assert.match(register,/jobs j/);
 assert.match(register,/workflow_provider_budget_reservations b/);
 assert.match(register,/b\.provider='elevenlabs'/);
 assert.match(register,/b\.model='dubbing_v2'/);
 assert.match(register,/b\.state='reserved'/);
 assert.match(register,/workflow_assets a/);
 assert.match(register,/a\.owner_id=p_owner_id AND a\.project_id=p_project_id/);
 assert.match(register,/WORKFLOW_DUBBING_TASK_IDEMPOTENCY_CONFLICT/);
});

test("completion RPCs fence claims, checkpoints, renewals and terminal state by worker token",async()=>{
 const sql=await readFile(new URL("../../database/neon/migrations/0022_workflow_elevenlabs_dubbing_tasks.sql",import.meta.url),"utf8");
 assert.match(sql,/claim_workflow_dubbing_completion_v1/);
 assert.match(sql,/FOR UPDATE SKIP LOCKED/);
 assert.match(sql,/renew_workflow_dubbing_completion_v1/);
 assert.match(sql,/completion_claim_worker=p_worker AND completion_claim_token=p_claim_token/);
 assert.match(sql,/checkpoint_workflow_dubbing_output_v1/);
 assert.match(sql,/media_type='text\/vtt'/);
 assert.match(sql,/finish_workflow_dubbing_completion_v1/);
 assert.match(sql,/completion_checkpoint=CASE WHEN p_state='completed' THEN 'settled'/);
});

test("webhook inbox fans project events out to registered language tasks and deduplicates provider events",async()=>{
 const sql=await readFile(new URL("../../database/neon/migrations/0022_workflow_elevenlabs_dubbing_tasks.sql",import.meta.url),"utf8");
 const ingest=sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION executive_visuals.ingest_workflow_elevenlabs_dubbing_webhook_v1"),sql.indexOf("CREATE OR REPLACE FUNCTION executive_visuals.claim_workflow_elevenlabs_dubbing_webhook_v1"));
 assert.match(ingest,/FROM executive_visuals\.workflow_dubbing_tasks t/);
 assert.match(ingest,/p_provider_language_id IS NULL OR t\.provider_language_id=p_provider_language_id/);
 assert.match(ingest,/ON CONFLICT\(provider,event_hash,provider_language_id\) DO NOTHING/);
 assert.match(sql,/claim_workflow_elevenlabs_dubbing_webhook_v1/);
 assert.match(sql,/finish_workflow_elevenlabs_dubbing_webhook_v1/);
});

test("workflow dubbing tables deny direct role access and expose only narrow RPC grants",async()=>{
 const sql=await readFile(new URL("../../database/neon/migrations/0022_workflow_elevenlabs_dubbing_tasks.sql",import.meta.url),"utf8");
 assert.match(sql,/REVOKE ALL ON executive_visuals\.workflow_dubbing_tasks,executive_visuals\.workflow_dubbing_webhook_inbox FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login/);
 assert.match(sql,/GRANT EXECUTE ON FUNCTION executive_visuals\.ingest_workflow_elevenlabs_dubbing_webhook_v1[\s\S]*TO executive_visuals_api_login/);
 assert.match(sql,/GRANT EXECUTE ON FUNCTION executive_visuals\.claim_workflow_elevenlabs_dubbing_webhook_v1[\s\S]*TO executive_visuals_worker_login/);
 assert.doesNotMatch(sql,/GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE executive_visuals\.workflow_dubbing/);
});
