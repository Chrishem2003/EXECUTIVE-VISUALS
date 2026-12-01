import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const migration=await readFile(new URL("../../database/neon/migrations/0030_operator_evidence_cleanup_outbox.sql",import.meta.url),"utf8");

test("creates a durable bounded cleanup outbox and append-only attempt journal",()=>{
 assert.match(migration,/video_transformation_operator_evidence_cleanup/);
 assert.match(migration,/video_transformation_operator_evidence_cleanup_events/);
 assert.match(migration,/state in \('pending','leased','succeeded','dead_letter'\)/);
 assert.match(migration,/max_attempts integer not null default 8/);
 assert.match(migration,/event_type text not null check/);
 assert.match(migration,/on delete restrict/);
});

test("enqueues only actor-scoped operator evidence object paths through the API role",()=>{
 assert.match(migration,/enqueue_video_transform_operator_evidence_cleanup_v1/);
 assert.match(migration,/p_object_path !~/);
 assert.match(migration,/to executive_visuals_api_login/);
 assert.match(migration,/revoke all on table[\s\S]*from public,executive_visuals_api_login,executive_visuals_worker_login/);
});

test("claims with skip-locked leases and completes only under an unexpired matching fencing token",()=>{
 assert.match(migration,/for update skip locked/);
 assert.match(migration,/lease_token=gen_random_uuid\(\)/);
 assert.match(migration,/q\.lease_owner=p_worker_id/);
 assert.match(migration,/q\.lease_token=p_lease_token/);
 assert.match(migration,/q\.lease_expires_at>clock_timestamp\(\)/);
 assert.match(migration,/to executive_visuals_worker_login/);
});

test("bounds retries, dead-letters exhausted work and recovers expired leases",()=>{
 assert.match(migration,/attempts>=q\.max_attempts/);
 assert.match(migration,/dead_letter/);
 assert.match(migration,/recover_video_transform_operator_evidence_cleanup_v1/);
 assert.match(migration,/CLEANUP_LEASE_EXPIRED/);
 assert.match(migration,/retry_scheduled/);
});

test("pins every cleanup RPC search path and revokes PUBLIC execution",()=>{
 const functions=[
  "enqueue_video_transform_operator_evidence_cleanup_v1",
  "claim_video_transform_operator_evidence_cleanup_v1",
  "complete_video_transform_operator_evidence_cleanup_v1",
  "fail_video_transform_operator_evidence_cleanup_v1",
  "recover_video_transform_operator_evidence_cleanup_v1"
 ];
 for(const name of functions){
  const start=migration.indexOf("create or replace function executive_visuals."+name);
  assert.notEqual(start,-1,name+" must exist");
  const end=migration.indexOf("$function$;",start);
  const body=migration.slice(start,end);
  assert.match(body,/security definer set search_path=pg_catalog,executive_visuals,pg_temp/,name+" must pin search_path");
 }
 assert.match(migration,/from public,executive_visuals_api_login,executive_visuals_worker_login/);
});

test("anchors the cleanup object-key regex and closes its SQL literal",()=>{
 assert.match(migration,/p_object_path !~ \('\^'\|\|p_actor_id::text\|\|'.*\|json\)\$'\)/);
 assert.doesNotMatch(migration,/\|json\)\s*or p_reason/);
});

test("records the real attempts column when journaling expired lease recovery",()=>{
 const recovery=migration.slice(migration.indexOf("create or replace function executive_visuals.recover_video_transform_operator_evidence_cleanup_v1"));
 assert.match(recovery,/returning q\.id,q\.attempts,q\.state/);
 assert.match(recovery,/select changed\.id,changed\.attempts,'lease_recovered'/);
 assert.doesNotMatch(recovery,/changed\.attempt\b/);
});
