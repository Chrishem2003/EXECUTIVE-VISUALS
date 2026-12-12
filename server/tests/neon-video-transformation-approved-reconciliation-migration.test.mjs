import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const migration=await readFile(new URL("../../database/neon/migrations/0025_approved_provider_task_reconciliation.sql",import.meta.url),"utf8");

test("reconciliation requires an approved provider-task-found review and the exact active worker lease",()=>{
 assert.match(migration,/review\.status<>'approved'/);
 assert.match(migration,/review\.decision<>'provider_task_found'/);
 assert.match(migration,/lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp\(\)/);
 assert.match(migration,/owner_id=p_owner_id and project_id=p_project_id/);
 assert.match(migration,/job_type='video\.transform' and status='processing'/);
});

test("reconciliation serializes and rejects provider task ID collisions",()=>{
 assert.match(migration,/pg_advisory_xact_lock/);
 assert.match(migration,/VIDEO_TRANSFORMATION_OPERATOR_PROVIDER_TASK_CONFLICT/);
 assert.match(migration,/receipt_row\.provider=r\.provider and receipt_row\.provider_task_id=review\.observed_provider_task_id/);
 assert.match(migration,/receipt_row\.provider=r\.provider and receipt_row\.provider_task_id=review\.observed_provider_task_id[\s\S]*?receipt_row\.task_id<>p_task_id/);
});

test("reconciliation attaches the existing provider task to the original receipt and task",()=>{
 assert.match(migration,/set state='submitted',provider_task_id=review\.observed_provider_task_id/);
 assert.match(migration,/transition_video_transformation_task_v1/);
 assert.match(migration,/review\.observed_provider_task_id,r\.provider,r\.model/);
 assert.match(migration,/event_type,evidence_reference,evidence_sha256,rationale,worker_id/);
 assert.match(migration,/event_type in \('opened','approved','rejected','reconciled'\)/);
});

test("reconciliation is worker-only and has no resubmission or customer-credit side effects",()=>{
 assert.match(migration,/grant execute on function executive_visuals\.reconcile_approved_video_transformation_submission_v1[\s\S]*?to executive_visuals_worker_login/);
 assert.match(migration,/revoke all on function executive_visuals\.reconcile_approved_video_transformation_submission_v1[\s\S]*?from public,executive_visuals_api_login,executive_visuals_worker_login/);
 assert.doesNotMatch(migration,/release_zero_cost_failed_video_transformation_credits/);
 assert.doesNotMatch(migration,/billing_credit_ledger/);
 assert.doesNotMatch(migration,/http|fetch\(/i);
});

test("migration readiness checks worker-only reconciliation and append-only audit event guard",()=>{
 assert.match(migration,/get_video_transformation_operator_reconciliation_readiness_v1/);
 assert.match(migration,/has_function_privilege\('executive_visuals_worker_login'/);
 assert.match(migration,/ev_transform_operator_review_event_guard/);
});


test("unknown submission receipts can only advance through the scoped reconciliation transaction flag",()=>{
 assert.match(migration,/current_setting/);
 assert.match(migration,/executive_visuals\.operator_reconciliation/);
 assert.match(migration,/set_config/);
 assert.match(migration,/old\.state='unknown' and new\.state='submitted'/);
 assert.match(migration,/VIDEO_TRANSFORMATION_SUBMISSION_TERMINAL/);
});


test("fails closed when the privileged reconciliation transaction flag is absent",()=>{
 assert.match(migration,/coalesce\(current_setting\('executive_visuals\.operator_reconciliation',true\),'off'\)='on'/);
});


test("qualifies receipt and task columns to avoid PL/pgSQL output-variable ambiguity",()=>{
 assert.match(migration,/review_row\.receipt_id=r\.id/);
 assert.match(migration,/receipt_row\.provider_task_id=review\.observed_provider_task_id/);
 assert.match(migration,/task_row\.provider_task_id=review\.observed_provider_task_id/);
});


test("drops PostgreSQL's truncated legacy event-type constraint before adding reconciled",()=>{
 assert.match(migration,/drop constraint if exists video_transformation_submission_operator_revie_event_type_check/);
 assert.match(migration,/add constraint ev_transform_operator_review_event_type_check[\s\S]*?reconciled/);
});


test("approved absence reviews do not authorize provider-task attachment or resubmission",()=>{
 assert.match(migration,/review\.decision<>'provider_task_found'/);
 assert.match(migration,/return query select false,null::uuid,null::text,null::text,null::text,false/);
 assert.doesNotMatch(migration,/begin_video_transformation_submission_v1/);
});
