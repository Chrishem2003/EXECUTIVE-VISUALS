import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const migration=await readFile(new URL("../../database/neon/migrations/0028_operator_review_candidate_discovery.sql",import.meta.url),"utf8");

test("discovers only ambiguous, unreviewed provider submissions in the durable worker queue",()=>{
 assert.match(migration,/receipt_row\.state in \('dispatching','unknown'\)/);
 assert.match(migration,/task_row\.state in \('submitting','submission_unknown'\)/);
 assert.match(migration,/review_row\.id is null/);
 assert.match(migration,/job_row\.job_type='video\.transform'/);
 assert.match(migration,/job_row\.status in \('processing','queued','quarantined'\)/);
});

test("absence review creation requires an unknown receipt and submission_unknown task",()=>{
 assert.match(migration,/p_decision='provider_absence_confirmed' and \(r\.state<>'unknown' or t\.state<>'submission_unknown'\)/);
 assert.match(migration,/VIDEO_TRANSFORMATION_OPERATOR_ABSENCE_NOT_READY/);
});

test("provider-task-found review checks receipt and task identity collisions",()=>{
 assert.match(migration,/pg_advisory_xact_lock/);
 assert.match(migration,/video_transformation_submission_receipts receipt_row/);
 assert.match(migration,/video_transformation_tasks task_row/);
 assert.match(migration,/VIDEO_TRANSFORMATION_OPERATOR_PROVIDER_TASK_CONFLICT/);
});

test("candidate discovery is API-only and search-path pinned",()=>{
 assert.match(migration,/set search_path=pg_catalog,executive_visuals,pg_temp/);
 assert.match(migration,/grant execute on function executive_visuals\.list_video_transformation_submission_operator_review_candidates_v1\(integer\)[\s\S]*?to executive_visuals_api_login/);
 assert.match(migration,/from public,executive_visuals_worker_login/);
});


test("opens reviews with the same job-task-receipt lock order as the worker",()=>{
 const jobLock=migration.indexOf("from executive_visuals.jobs job_row");
 const taskLock=migration.indexOf("from executive_visuals.video_transformation_tasks task_row");
 const receiptLock=migration.indexOf("where receipt_row.id=p_receipt_id and receipt_row.job_id=j.id");
 assert.ok(jobLock>0&&taskLock>jobLock&&receiptLock>taskLock);
 assert.match(migration,/task_row\.provider is distinct from r\.provider or task_row\.model is distinct from r\.model/);
});


test("candidate discovery requires provider and model identity to match the durable task",()=>{
 assert.match(migration,/task_row\.provider=receipt_row\.provider and task_row\.model=receipt_row\.model/);
});
