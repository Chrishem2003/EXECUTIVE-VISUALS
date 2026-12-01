import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migrationUrl=new URL("../../database/neon/migrations/0022_failed_transformation_cost_reconciliation.sql",import.meta.url);

test("failed-task reconciliation migration allows separate cost-recorded and released receipts",async()=>{
 const sql=await readFile(migrationUrl,"utf8");
 assert.equal((sql.match(/^begin;$/gm)||[]).length,1);
 assert.equal((sql.match(/^commit;$/gm)||[]).length,1);
 assert.equal((sql.match(/create or replace function/g)||[]).length,3);
 assert.match(sql,/state in \('reserved','cost_recorded','settled','released'\)/);
 assert.match(sql,/action in \('cost_recorded','settled','released'\)/);
 assert.match(sql,/ev_video_transform_receipt_job_action_uq/);
 assert.match(sql,/ev_video_transform_receipt_reservation_action_uq/);
});

test("terminal provider cost is lease-fenced, task-scoped and recorded even when it exceeds the reservation",async()=>{
 const sql=await readFile(migrationUrl,"utf8");
 assert.match(sql,/lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp\(\)/);
 assert.match(sql,/t\.provider_task_id is distinct from p_evidence->>'providerTaskId'/);
 assert.match(sql,/greatest\(p_actual_amount_micros-fr\.reserved_amount_micros,0\)/);
 assert.match(sql,/spent_amount=spent_amount\+\(p_actual_amount_micros::numeric\/1000000\)/);
 assert.match(sql,/state='cost_recorded'/);
 assert.ok(sql.includes("coalesce(p_evidence->>'evidenceType','')<>'provider_task_cost'"));
});

test("automatic refund requires a durable zero-cost provider receipt and terminal task",async()=>{
 const sql=await readFile(migrationUrl,"utf8");
 assert.match(sql,/t\.state not in \('failed','cancelled'\)/);
 assert.match(sql,/t\.actual_cost_micros is distinct from 0/);
 assert.match(sql,/ledger_row\.actual_amount_micros<>0/);
 assert.match(sql,/ledger_row\.provider_task_id<>t\.provider_task_id/);
 assert.match(sql,/cr\.reserved_credits is distinct from fr\.reserved_credits/);
 assert.match(sql,/verified_zero_provider_cost/);
 assert.match(sql,/action='released'/);
});

test("new financial RPCs remain worker-only and readiness is explicit",async()=>{
 const sql=await readFile(migrationUrl,"utf8");
 assert.match(sql,/revoke all on function executive_visuals\.record_video_transformation_terminal_cost_v1[\s\S]*from public/);
 assert.match(sql,/grant execute on function executive_visuals\.record_video_transformation_terminal_cost_v1[\s\S]*to executive_visuals_worker_login/);
 assert.match(sql,/grant execute on function executive_visuals\.release_zero_cost_failed_video_transformation_credits_v1[\s\S]*to executive_visuals_worker_login/);
 assert.match(sql,/get_video_transformation_failure_reconciliation_readiness_v1/);
});
