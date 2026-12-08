import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const migration=await readFile(new URL("../../database/neon/migrations/0026_workflow_provider_operation_journal.sql",import.meta.url),"utf8");
const rateCardMigration=await readFile(new URL("../../database/neon/migrations/0028_workflow_provider_operation_rate_card_snapshot.sql",import.meta.url),"utf8");
const snapshotMigration=rateCardMigration;
const reconciliation=await readFile(new URL("../../database/neon/migrations/0029_workflow_provider_operation_reconciliation.sql",import.meta.url),"utf8");
const internalCompute=await readFile(new URL("../../database/neon/migrations/0030_workflow_internal_ffmpeg_compute_settlement.sql",import.meta.url),"utf8");
const workflow=await readFile(new URL("../../.github/workflows/neon-workflow-execution.yml",import.meta.url),"utf8");
const integration=await readFile(new URL("../../scripts/neon-workflow-provider-operation-postgres-integration.sql",import.meta.url),"utf8");

test("provider operation migration creates tenant-scoped idempotency and settlement journal",()=>{
 assert.match(migration,/CREATE TABLE executive_visuals\.workflow_provider_operations/);
 assert.match(migration,/UNIQUE \(run_id,node_id,provider,operation\)/);
 assert.match(migration,/UNIQUE \(owner_id,idempotency_key\)/);
 assert.match(migration,/state IN \('new','submitting','submitted','completed','reconciliation_required'\)/);
 assert.match(migration,/request_hash text NOT NULL CHECK \(request_hash ~ '\^\[a-f0-9\]\{64\}\$'\)/);
 assert.match(migration,/maximum_usd numeric\(14,6\) NOT NULL CHECK \(maximum_usd > 0\)/);
});

test("provider operation RPCs enforce an existing workflow reservation and request-bound approval",()=>{
 assert.match(migration,/workflow_provider_budget_reservations b/);
 assert.match(migration,/workflow_provider_budget_approvals a ON a\.id=b\.approval_id/);
 assert.match(migration,/a\.request_hash=p_request_hash/);
 assert.match(migration,/a\.expires_at>clock_timestamp\(\)/);
 assert.match(migration,/b\.state='reserved'/);
});

test("provider operation transitions are lease-independent, explicit and fail closed on ambiguity",()=>{
 assert.match(migration,/mark_workflow_provider_operation_submitting_v1/);
 assert.match(migration,/record_workflow_provider_operation_submission_v1/);
 assert.match(migration,/complete_workflow_provider_operation_v1/);
 assert.match(migration,/state='submitting'/);
 assert.match(migration,/state='submitted'/);
 assert.match(migration,/state='completed'/);
 assert.match(migration,/jsonb_each_text\(p_usage\)/);
 assert.match(migration,/item\.value::numeric<=0/);
 assert.match(migration,/WHEN v_row\.state='completed' THEN 'completed'[\s\S]*ELSE 'reconciliation_required'/);
});

test("provider operation tables are private and worker RPC grants exclude API callers",()=>{
 assert.match(migration,/REVOKE ALL ON TABLE executive_visuals\.workflow_provider_operations[\s\S]*FROM PUBLIC, executive_visuals_api_login, executive_visuals_worker_login/);
 assert.match(migration,/SECURITY DEFINER[\s\S]*SET search_path=pg_catalog,executive_visuals,pg_temp/);
 assert.match(migration,/GRANT EXECUTE ON FUNCTION executive_visuals\.begin_workflow_provider_operation_v1[\s\S]*TO executive_visuals_worker_login/);
 assert.match(migration,/GRANT EXECUTE ON FUNCTION executive_visuals\.get_workflow_provider_operation_v1[\s\S]*TO executive_visuals_worker_login/);
});


test("provider operations preserve the original source-fingerprinted USD rate-card snapshot",()=>{
 assert.match(snapshotMigration,/ADD COLUMN rate_card_snapshot jsonb/);
 assert.match(snapshotMigration,/p_rate_card_snapshot jsonb/);
 assert.match(snapshotMigration,/p_rate_card_snapshot->>'provider' IS DISTINCT FROM p_provider/);
 assert.match(snapshotMigration,/p_rate_card_snapshot->>'model' IS DISTINCT FROM p_model/);
 assert.match(snapshotMigration,/p_rate_card_snapshot->>'currency' IS DISTINCT FROM 'USD'/);
 assert.match(snapshotMigration,/sourceFingerprint/);
 assert.match(snapshotMigration,/rate_card_snapshot IS DISTINCT FROM p_rate_card_snapshot/);
 assert.match(snapshotMigration,/'rateCardSnapshot',o\.rate_card_snapshot/);
 assert.match(snapshotMigration,/begin_workflow_provider_operation_v1\(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric,jsonb\)/);
 assert.match(snapshotMigration,/GRANT EXECUTE ON FUNCTION executive_visuals\.begin_workflow_provider_operation_v1[\s\S]*TO executive_visuals_worker_login/);
});

test("provider operation rate-card migration preserves the original approved snapshot across worker restarts",()=>{
 assert.match(rateCardMigration,/ADD COLUMN rate_card_snapshot jsonb/);
 assert.match(rateCardMigration,/ADD CONSTRAINT ev_workflow_provider_operation_rate_card_snapshot_check/);
 assert.match(rateCardMigration,/p_rate_card_snapshot jsonb/);
 assert.match(rateCardMigration,/p_rate_card_snapshot->>'sourceFingerprint'/);
 assert.match(rateCardMigration,/jsonb_each_text\(p_rate_card_snapshot->'rates'\)/);
 assert.match(rateCardMigration,/rate_card_snapshot IS DISTINCT FROM p_rate_card_snapshot/);
 assert.match(rateCardMigration,/'rateCardSnapshot',o\.rate_card_snapshot/);
 assert.match(rateCardMigration,/GRANT EXECUTE ON FUNCTION executive_visuals\.begin_workflow_provider_operation_v1\(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric,jsonb\)/);
});

test("Batch 459 adds a narrowly scoped FFmpeg timeline operation and positive render-second rate contract",()=>{
 assert.match(internalCompute,/operation IN \('speech','sound_effect','dubbing','timeline_render'\)/);
 assert.match(internalCompute,/p_operation NOT IN \('speech','sound_effect','dubbing','timeline_render'\)/);
 assert.match(internalCompute,/p_operation='timeline_render' AND \(p_provider<>'ffmpeg' OR p_model<>'cloud-timeline-renderer'/);
 assert.match(internalCompute,/billingUnit'='render_second'/);
 assert.match(internalCompute,/renderSecondMinor.*\^\[1-9\]/);
 assert.match(internalCompute,/sourceType'='admin_verified'/);
 assert.match(internalCompute,/verificationStatus'<>\'admin_attested\'/);
 assert.match(internalCompute,/CREATE OR REPLACE FUNCTION executive_visuals\.begin_workflow_provider_operation_v1/);
});

test("ambiguous provider submissions have an explicit idempotent reconciliation transition",()=>{
 assert.match(reconciliation,/mark_workflow_provider_operation_reconciliation_required_v1/);
 assert.match(reconciliation,/state IN \('submitting','submitted','reconciliation_required'\)/);
 assert.match(reconciliation,/state='reconciliation_required'/);
 assert.match(reconciliation,/last_error_code=COALESCE\(last_error_code,p_error_code\)/);
 assert.match(reconciliation,/p_error_code !~ '\^\[A-Z0-9_\]\{1,100\}\$'/);
 assert.match(reconciliation,/REVOKE ALL ON FUNCTION[\s\S]*FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login/);
 assert.match(reconciliation,/GRANT EXECUTE ON FUNCTION[\s\S]*TO executive_visuals_worker_login/);
});

test("disposable PostgreSQL integration verifies the FFmpeg operation and rate-card constraints",()=>{
 assert.match(integration,/WORKFLOW_INTERNAL_FFMPEG_COMPUTE_SCHEMA_NOT_APPLIED/);
 assert.match(integration,/timeline_render/);
 assert.match(integration,/render_second/);
 assert.match(integration,/\$q\$p_provider<>\x27ffmpeg\x27\$q\$/);
 assert.match(integration,/\$q\$p_model<>\x27cloud-timeline-renderer\x27\$q\$/);
});

test("Batch 459 PostgreSQL CI applies internal FFmpeg compute settlement after provider-operation reconciliation",()=>{
 const positions=[
  workflow.indexOf("0027_workflow_dubbing_financial_evidence.sql"),
  workflow.indexOf("0028_workflow_provider_operation_rate_card_snapshot.sql"),
  workflow.indexOf("0029_workflow_provider_operation_reconciliation.sql"),
  workflow.indexOf("0030_workflow_internal_ffmpeg_compute_settlement.sql")
 ];
 assert.ok(positions.every(position=>position>=0),"all Batch 459 migrations must be applied by PostgreSQL CI");
 assert.ok(positions.every((position,index)=>index===0||positions[index-1]<position),"Batch 459 migrations must run in dependency order");
});
