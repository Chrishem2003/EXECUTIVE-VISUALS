import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const migration=await readFile(new URL("../../database/neon/migrations/0026_approved_provider_absence_release.sql",import.meta.url),"utf8");

test("absence resolution requires a distinct two-person approved provider-absence review",()=>{
 assert.match(migration,/review_row\.status<>'approved'/);
 assert.match(migration,/review_row\.decision<>'provider_absence_confirmed'/);
 assert.match(migration,/review_row\.reviewed_by=review_row\.opened_by/);
 assert.match(migration,/job_row\\.lease_owner=p_worker_id\\s+and job_row\\.lease_token=p_lease_token\\s+and job_row\\.lease_expires_at>clock_timestamp\\(\\)/);
});

test("only an unknown receipt and submission_unknown task with no provider identity can be resolved",()=>{
 assert.match(migration,/r\.state<>'unknown'/);
 assert.match(migration,/r\.provider_task_id is not null/);
 assert.match(migration,/t\.state<>'submission_unknown'/);
 assert.match(migration,/t\.provider_task_id is not null/);
 assert.match(migration,/VIDEO_TRANSFORMATION_OPERATOR_ABSENCE_FINANCIAL_OR_IDENTITY_CONFLICT/);
 assert.match(migration,/video_transformation_submission_conflicts/);
 assert.match(migration,/video_transformation_cost_ledger/);
 assert.match(migration,/video_transformation_settlement_receipts/);
});

test("absence resolution closes the original receipt and fails the original task under its lease",()=>{
 assert.match(migration,/operator_absence_resolution/);
 assert.match(migration,/set state='rejected',provider_task_id=null,provider_accepted_at=null/);
 assert.match(migration,/transition_video_transformation_task_v1/);
 assert.match(migration,/'submission_unknown','failed'/);
 assert.match(migration,/PROVIDER_TASK_ABSENCE_CONFIRMED/);
});

test("idempotent replay is keyed to the approved review, not the original worker lease",()=>{
 assert.match(migration,/event_row\.review_id=review_row\.id and event_row\.event_type='absence_resolved'[\s\S]*?order by event_row\.created_at desc limit 1/);
 assert.doesNotMatch(migration,/event_row\.worker_id=p_worker_id/);
});

test("credit release reuses the existing verified no-submission financial release ledger",()=>{
 assert.match(migration,/release_unsubmitted_video_transformation_credits_v1/);
 assert.match(migration,/'evidenceType','verified_no_submission'/);
 assert.match(migration,/'evidenceId',review_row\.evidence_sha256/);
 assert.match(migration,/'approvedBy',review_row\.reviewed_by/);
 assert.match(migration,/'approvalEvidenceSha256',review_row\.review_evidence_sha256/);
 assert.match(migration,/event_type='absence_resolved'/);
 assert.match(migration,/worker_id/);
});

test("security-definer functions pin trusted schemas and put pg_temp last",()=>{
 assert.match(migration,/security definer set search_path=pg_catalog,executive_visuals,pg_temp/);
 assert.match(migration,/revoke all on function executive_visuals\.resolve_approved_video_transformation_provider_absence_v1[\s\S]*?from public,executive_visuals_api_login,executive_visuals_worker_login/);
 assert.match(migration,/revoke all on function executive_visuals\.get_video_transformation_operator_absence_readiness_v1\(\)[\s\S]*?from public,executive_visuals_api_login,executive_visuals_worker_login/);
});

test("absence resolution is worker-only and has a readiness probe",()=>{
 assert.match(migration,/grant execute on function executive_visuals\.resolve_approved_video_transformation_provider_absence_v1[\s\S]*?to executive_visuals_worker_login/);
 assert.match(migration,/from public,executive_visuals_api_login,executive_visuals_worker_login/);
 assert.match(migration,/get_video_transformation_operator_absence_readiness_v1/);
 assert.match(migration,/absence_event_type_ready/);
 assert.doesNotMatch(migration,/begin_video_transformation_submission_v1/);
});


test("validates credit reservation ownership and model budget policy before releasing",()=>{
 assert.match(migration,/credit_row\.owner_id=p_owner_id/);
 assert.match(migration,/credit_row\.reserved_credits=financial_row\.reserved_credits/);
 assert.match(migration,/policy_row\.owner_id=p_owner_id/);
 assert.match(migration,/policy_row\.provider=r\.provider and policy_row\.model=r\.model/);
 assert.match(migration,/policy_row\.currency=financial_row\.currency/);
});

test("rejects inconsistent pre-existing financial or customer-credit reservations",()=>{
 assert.match(migration,/VIDEO_TRANSFORMATION_OPERATOR_ABSENCE_FINANCIAL_RESERVATION_INVALID/);
 assert.match(migration,/VIDEO_TRANSFORMATION_OPERATOR_ABSENCE_CREDIT_RESERVATION_INVALID/);
 assert.match(migration,/VIDEO_TRANSFORMATION_OPERATOR_ABSENCE_CREDIT_RESERVATION_ORPHANED/);
});


test("idempotent absence replay survives a worker lease handoff",()=>{
 assert.match(migration,/event_row\.review_id=review_row\.id and event_row\.event_type='absence_resolved'[\s\S]*?order by event_row\.created_at desc limit 1/);
 assert.doesNotMatch(migration,/event_row\.event_type='absence_resolved'[\s\S]{0,120}event_row\.worker_id=p_worker_id/);
});


test("pins pg_temp last for every privileged absence-resolution function",()=>{
 assert.match(migration,/set search_path=pg_catalog,executive_visuals,pg_temp/);
});
