import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const migrationUrl=new URL("../../database/neon/migrations/0023_transformation_submission_identity.sql",import.meta.url);

test("submission identity migration persists one immutable provider attempt per transformation task and job",async()=>{
 const sql=await readFile(migrationUrl,"utf8");
 assert.equal((sql.match(/^begin;$/gm)||[]).length,1);
 assert.equal((sql.match(/^commit;$/gm)||[]).length,1);
 assert.match(sql,/video_transformation_submission_receipts/);
 assert.match(sql,/task_id uuid not null unique/);
 assert.match(sql,/job_id uuid not null unique/);
 assert.match(sql,/usage_tag text not null unique/);
 assert.match(sql,/idempotency_key text not null unique/);
 assert.match(sql,/ev_transform_submission_provider_task_uq/);
 assert.match(sql,/video_transformation_submission_conflicts/);
 assert.match(sql,/reject_video_transformation_submission_identity_mutation_v1/);
});

test("submission intent is created under a live lease and cannot be replayed as a new dispatch",async()=>{
 const sql=await readFile(migrationUrl,"utf8");
 const begin=sql.slice(sql.indexOf("create or replace function executive_visuals.begin_video_transformation_submission_v1"),
  sql.indexOf("create or replace function executive_visuals.record_video_transformation_provider_receipt_v1"));
 assert.match(begin,/lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp\(\)/);
 assert.match(begin,/t\.state<>'submitting'/);
 assert.match(begin,/tag_value:='evjob:'\|\|p_job_id::text/);
 assert.match(begin,/if prior\.id is not null/);
 assert.match(begin,/return query select prior\.id,prior\.usage_tag,prior\.state,true/);
 assert.match(begin,/'dispatching'/);
});

test("provider task receipt is one-to-one, immutable and cannot be rebound",async()=>{
 const sql=await readFile(migrationUrl,"utf8");
 const receipt=sql.slice(sql.indexOf("create or replace function executive_visuals.record_video_transformation_provider_receipt_v1"),
  sql.indexOf("create or replace function executive_visuals.mark_video_transformation_submission_unknown_v1"));
 assert.match(receipt,/video_transformation_submission_conflicts/);
 assert.match(receipt,/insert into executive_visuals.video_transformation_submission_conflicts/);
 assert.match(receipt,/conflicting_task_id/);
 assert.match(receipt,/where provider=p_provider and provider_task_id=p_provider_task_id and task_id<>p_task_id/);
 const lockAt=receipt.indexOf("pg_advisory_xact_lock(hashtextextended(p_provider || ':' || p_provider_task_id,0))");
 const collisionLookupAt=receipt.indexOf("select * into conflicting from executive_visuals.video_transformation_submission_receipts");
 assert.ok(lockAt>=0&&lockAt<collisionLookupAt,"provider/task ID lock must precede collision lookup to serialize concurrent receipts");
 assert.match(receipt,/return query select r\.id,r\.usage_tag,true,true/);
 assert.match(receipt,/r\.state='submitted'/);
 assert.match(receipt,/provider_task_id=p_provider_task_id/);
 assert.match(sql,/old\.state='submitted'/);
 assert.match(sql,/new\.provider_task_id is distinct from old\.provider_task_id/);
});

test("ambiguous and definitively rejected outcomes are distinct durable terminal states",async()=>{
 const sql=await readFile(migrationUrl,"utf8");
 assert.match(sql,/state in \('dispatching','submitted','unknown','rejected'\)/);
 assert.match(sql,/mark_video_transformation_submission_unknown_v1/);
 assert.match(sql,/reject_video_transformation_submission_v1/);
 assert.match(sql,/VIDEO_TRANSFORMATION_SUBMISSION_NOT_AMBIGUOUS/);
 assert.match(sql,/VIDEO_TRANSFORMATION_SUBMISSION_NOT_REJECTABLE/);
});

test("submission RPCs are worker-only, search paths are pinned and readiness is explicit",async()=>{
 const sql=await readFile(migrationUrl,"utf8");
 for(const fn of ["begin_video_transformation_submission_v1","record_video_transformation_provider_receipt_v1",
  "mark_video_transformation_submission_unknown_v1","reject_video_transformation_submission_v1",
  "get_video_transformation_submission_readiness_v1","get_video_transformation_submission_receipt_v1"]){
  assert.match(sql,new RegExp("revoke all on function executive_visuals\\."+fn));
  assert.match(sql,new RegExp("grant execute on function executive_visuals\\."+fn+"[\\s\\S]*to executive_visuals_worker_login"));
 }
 assert.match(sql,/set search_path=pg_catalog,executive_visuals/);
 assert.match(sql,/unique_provider_task_ready/);
 assert.match(sql,/get_video_transformation_submission_receipt_v1/);
});


test("restart reconciliation returns exact provider receipt and conflict count under a live lease",async()=>{
 const sql=await readFile(migrationUrl,"utf8");
 const fn=sql.slice(sql.indexOf("create or replace function executive_visuals.get_video_transformation_submission_receipt_v1"),
  sql.indexOf("create or replace function executive_visuals.get_video_transformation_submission_readiness_v1"));
 assert.match(fn,/lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp\(\)/);
 assert.match(fn,/count\(c\.id\)::bigint/);
 assert.match(fn,/provider_task_id/);
});
