import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const migrationUrl=new URL("../../database/neon/migrations/0024_submission_operator_review.sql",import.meta.url);
const migration=await readFile(migrationUrl,"utf8");

test("operator review migration uses a durable two-person evidence workflow",()=>{
 assert.match(migration,/video_transformation_submission_operator_reviews/);
 assert.match(migration,/video_transformation_submission_operator_review_events/);
 assert.match(migration,/opened_by uuid not null/);
 assert.match(migration,/reviewed_by uuid/);
 assert.match(migration,/reviewed_by<>opened_by/);
 assert.match(migration,/VIDEO_TRANSFORMATION_OPERATOR_TWO_PERSON_APPROVAL_REQUIRED/);
 assert.match(migration,/provider_task_found/);
 assert.match(migration,/provider_absence_confirmed/);
});

test("operator evidence and review event history are immutable",()=>{
 assert.match(migration,/guard_video_transformation_operator_review_v1/);
 assert.match(migration,/VIDEO_TRANSFORMATION_OPERATOR_REVIEW_IDENTITY_IMMUTABLE/);
 assert.match(migration,/VIDEO_TRANSFORMATION_OPERATOR_REVIEW_EVENT_IMMUTABLE/);
 assert.match(migration,/before update or delete on executive_visuals\.video_transformation_submission_operator_review_events/);
});

test("operator review is not granted to worker or public database roles",()=>{
 assert.match(migration,/revoke all on function executive_visuals\.open_video_transformation_submission_operator_review_v1[\s\S]*?from public,executive_visuals_worker_login/);
 assert.match(migration,/revoke all on function executive_visuals\.decide_video_transformation_submission_operator_review_v1[\s\S]*?from public,executive_visuals_worker_login/);
 assert.match(migration,/grant execute on function executive_visuals\.open_video_transformation_submission_operator_review_v1[\s\S]*?to executive_visuals_api_login/);
 assert.match(migration,/grant execute on function executive_visuals\.decide_video_transformation_submission_operator_review_v1[\s\S]*?to executive_visuals_api_login/);
});

test("operator decisions do not mutate provider receipts or release customer credits",()=>{
 assert.doesNotMatch(migration,/update executive_visuals\.video_transformation_submission_receipts/);
 assert.doesNotMatch(migration,/release_zero_cost_failed_video_transformation_credits/);
 assert.doesNotMatch(migration,/billing_credit_ledger/);
});
