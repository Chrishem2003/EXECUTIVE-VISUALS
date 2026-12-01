import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migrationUrl=new URL("../../database/neon/migrations/0021_video_transformation_financial_settlement.sql",import.meta.url);
const terminalMigrationUrl=new URL("../../database/neon/migrations/0022_terminal_transformation_cost_settlement.sql",import.meta.url);
const verificationUrl=new URL("../../scripts/verify-neon-video-transformations-postgres.sql",import.meta.url);

test("transformation financial migration uses fenced worker-only security-definer RPCs",async()=>{
 const sql=await readFile(migrationUrl,"utf8");
 for(const name of [
  "video_transformation_financial_reservations",
  "video_transformation_cost_ledger",
  "video_transformation_settlement_receipts",
  "reserve_video_transformation_customer_credits_v1",
  "settle_video_transformation_customer_credits_v1",
  "release_unsubmitted_video_transformation_credits_v1",
  "video_generation_budget_policies",
  "video_generation_usage_reservations"
 ])assert.match(sql,new RegExp(name));
 assert.match(sql,/lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp()/);
 assert.match(sql,/job_type='video\.transform'/);
 assert.match(sql,/grant execute on function executive_visuals\.reserve_video_transformation_customer_credits_v1[\s\S]*to executive_visuals_worker_login/i);
 assert.match(sql,/grant execute on function executive_visuals\.settle_video_transformation_customer_credits_v1[\s\S]*to executive_visuals_worker_login/i);
 assert.match(sql,/from public,executive_visuals_api_login,executive_visuals_worker_login/i);
 assert.match(sql,/reject_financial_ledger_mutation_v1/);
 assert.match(sql,/rolling_24h_request_limit/);
 assert.match(sql,/VIDEO_TRANSFORMATION_CUSTOMER_CREDIT_QUOTE_MISMATCH/);
 assert.match(sql,/VIDEO_TRANSFORMATION_CUSTOMER_CREDIT_SETTLEMENT_POLICY_MISMATCH/);
 assert.ok(sql.includes("coalesce(p_evidence->>'evidenceType','')<>'provider_task_cost'"));
 assert.match(sql,/reserved_amount\+policy_row\.spent_amount\+provider_amount>policy_row\.spend_limit_amount/);
 assert.match(sql,/spent_amount=spent_amount\+\(p_actual_amount_micros::numeric\/1000000\)/);
 assert.match(sql,/set search_path=pg_catalog,executive_visuals/);
});

test("terminal provider failures and cancellations settle from exact final-cost evidence",async()=>{
 const sql=await readFile(terminalMigrationUrl,"utf8");
 assert.equal((sql.match(/^begin;$/gm)||[]).length,1);
 assert.equal((sql.match(/^commit;$/gm)||[]).length,1);
 assert.match(sql,/record_video_transformation_terminal_cost_v1/);
 assert.match(sql,/state in/);assert.match(sql,/taskStatus/);
 assert.match(sql,/p.status not in/);assert.match(sql,/p.status=/);
 assert.match(sql,/grant execute on function executive_visuals\\.record_video_transformation_terminal_cost_v1[\\s\\S]*to executive_visuals_worker_login/i);
 assert.match(sql,/revoke all on function executive_visuals\\.record_video_transformation_terminal_cost_v1[\\s\\S]*from public/i);
});
test("no-submission release cannot refund an ambiguous or already submitted task",async()=>{
 const sql=await readFile(migrationUrl,"utf8");
 const release=sql.slice(sql.indexOf("create or replace function executive_visuals.release_unsubmitted_video_transformation_credits_v1"));
 assert.match(release,/t\.state<>'failed' or t\.provider_task_id is not null or fr\.state<>'reserved'/);
 assert.ok(release.includes("coalesce(p_evidence->>'evidenceType','')<>'verified_no_submission'"));
});

test("PostgreSQL verification checks direct-table denial and worker-only financial RPC grants",async()=>{
 const sql=await readFile(verificationUrl,"utf8");
 assert.match(sql,/BATCH_200_TRANSFORMATION_FINANCIAL_SCHEMA_MISSING/);
 assert.match(sql,/BATCH_200_FINANCIAL_TABLE_DIRECT_ACCESS_MUST_REMAIN_DENIED/);
 assert.match(sql,/BATCH_200_FINANCIAL_RPC_PRIVILEGE_BOUNDARY_INVALID/);
 assert.match(sql,/BATCH_200_FINANCIAL_FUNCTION_SEARCH_PATH_NOT_PINNED/);
 assert.match(sql,/record_video_transformation_terminal_cost_v1/);
});
