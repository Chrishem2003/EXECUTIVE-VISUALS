import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration=await readFile(new URL("../../database/neon/migrations/0014_runtime_role_rpc_grants.sql",import.meta.url),"utf8");
const approvalWorkerRead=await readFile(new URL("../../database/neon/migrations/0028_video_approval_worker_snapshot_read.sql",import.meta.url),"utf8");

test("Neon API login receives only readiness and safe cancellation RPCs",()=>{
 const apiSection=migration.split("-- Both server roles")[0];
 assert.match(apiSection,/get_video_financial_readiness_v1\(\)[\s\S]*?to executive_visuals_api_login/i);
 assert.match(apiSection,/cancel_queued_video_generation_job_v1\(uuid,uuid\)[\s\S]*?to executive_visuals_api_login/i);
 assert.doesNotMatch(apiSection,/claim_next_job_v2/i);
});

test("Neon worker login receives fenced queue, submission and settlement RPCs",()=>{
 for(const fn of [
  "claim_next_job_v2","renew_job_lease_v2","assert_job_lease_v2","defer_job_v1",
  "quarantine_job_v1","recover_expired_jobs","finish_job_v2",
  "prepare_video_generation_submission_v2","begin_video_generation_submission_v2",
  "record_video_generation_submission_v2","mark_video_generation_submission_unknown_v2",
  "retry_video_generation_submission_v1","settle_video_generation_customer_credits_v1",
  "finish_video_generation_job_v1"
 ]){
  assert.match(migration,new RegExp("grant execute on function executive_visuals\\."+fn+"\\([^)]*\\)\\s+to executive_visuals_worker_login","i"),fn+" must be granted to worker");
 }
});

test("Neon worker can read approved shot snapshots only through the owner/project-scoped RPC",()=>{
 assert.match(approvalWorkerRead,/grant execute on function executive_visuals\\.get_video_generation_approval_v1\\(uuid,uuid,uuid\\)\\s+to executive_visuals_worker_login/i);
 assert.match(approvalWorkerRead,/revoke all on function executive_visuals\\.get_video_generation_approval_v1\\(uuid,uuid,uuid\\) from public/i);
 assert.doesNotMatch(approvalWorkerRead,/grant\\s+(?:select|insert|update|delete|all)\\s+on\\s+executive_visuals\\.(?:video_generation_approvals|video_generation_approval_shots)/i);
});
test("runtime RPC grants do not grant direct queue or financial table access",()=>{
 assert.doesNotMatch(migration,/grant\s+(?:select|insert|update|delete|all)\s+on\s+executive_visuals\.(?:jobs|job_events|billing_credit_ledger|billing_credit_reservations|video_generation_cost_ledger)/i);
 assert.doesNotMatch(migration,/to public/i);
});
