import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const migrationUrl=new URL("../../database/neon/migrations/0036_workflow_dubbing_regeneration_ledger.sql",import.meta.url);

test("regeneration migration adds billable usage and permits historical tasks per provider language",async()=>{
 const sql=await readFile(migrationUrl,"utf8");
 assert.match(sql,/ADD COLUMN IF NOT EXISTS billable_audio_seconds numeric/);
 assert.match(sql,/DROP CONSTRAINT IF EXISTS workflow_dubbing_tasks_provider_provider_project_id_provider_la/);
 assert.match(sql,/CREATE UNIQUE INDEX IF NOT EXISTS ev_workflow_dubbing_one_active_language_task/);
 assert.match(sql,/WHERE state IN \('submitted','processing','output_ingested','reconciliation_required'\)/);
 assert.match(sql,/register_workflow_dubbing_task_v1/);
 assert.doesNotMatch(sql,/DROP CONSTRAINT[^;]*run_id_node_id/i);
});

test("regeneration registration reuses canonical quote and source authorization with idempotent billable seconds",async()=>{
 const sql=await readFile(migrationUrl,"utf8");
 const register=sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION executive_visuals.register_workflow_dubbing_task_v2"),
  sql.indexOf("CREATE OR REPLACE FUNCTION executive_visuals.get_workflow_dubbing_task_v1"));
 assert.match(register,/register_workflow_dubbing_task_v1/);
 assert.match(register,/p_billable_audio_seconds NOT BETWEEN 0 AND 10800/);
 assert.match(register,/p_billable_audio_seconds>p_source_audio_seconds/);
 assert.match(register,/billable_audio_seconds IS NULL OR billable_audio_seconds=p_billable_audio_seconds/);
 assert.match(register,/WORKFLOW_DUBBING_BILLABLE_USAGE_IDEMPOTENCY_CONFLICT/);
});

test("task lookup and completion lease select the newest active regeneration task",async()=>{
 const sql=await readFile(migrationUrl,"utf8");
 const lookup=sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION executive_visuals.get_workflow_dubbing_task_v1"),
  sql.indexOf("CREATE OR REPLACE FUNCTION executive_visuals.get_workflow_dubbing_task_by_node_v1"));
 const claim=sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION executive_visuals.claim_workflow_dubbing_completion_v1"),
  sql.indexOf("CREATE OR REPLACE FUNCTION executive_visuals.ingest_workflow_elevenlabs_dubbing_webhook_v1"));
 assert.match(lookup,/billableAudioSeconds/);
 assert.match(lookup,/'actualAmount',t\.actual_amount/);
 assert.match(lookup,/'providerTaskId',t\.provider_task_id/);
 assert.match(lookup,/'sourceLanguage',t\.source_language/);
 assert.match(lookup,/ORDER BY CASE WHEN t\.state IN/);
 assert.match(claim,/ORDER BY created_at DESC,id DESC/);
 assert.match(claim,/LIMIT 1 FOR UPDATE SKIP LOCKED/);
});

test("webhook inbox routes only to the currently active language task",async()=>{
 const sql=await readFile(migrationUrl,"utf8");
 const ingest=sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION executive_visuals.ingest_workflow_elevenlabs_dubbing_webhook_v1"),
  sql.indexOf("REVOKE ALL ON FUNCTION"));
 assert.match(ingest,/t\.state IN \('submitted','processing','output_ingested','reconciliation_required'\)/);
 assert.match(ingest,/ON CONFLICT\(provider,event_hash,provider_language_id\) DO NOTHING/);
});

test("new registration RPC is executable only by the isolated workflow worker role",async()=>{
 const sql=await readFile(migrationUrl,"utf8");
 assert.match(sql,/REVOKE ALL ON FUNCTION executive_visuals\.register_workflow_dubbing_task_v2/);
 assert.match(sql,/GRANT EXECUTE ON FUNCTION executive_visuals\.register_workflow_dubbing_task_v2[\s\S]*TO executive_visuals_worker_login/);
});
