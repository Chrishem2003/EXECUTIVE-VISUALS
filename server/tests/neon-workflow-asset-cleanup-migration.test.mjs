import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const sql=await readFile(new URL("../../database/neon/migrations/0022_workflow_asset_upload_cleanup_worker.sql",import.meta.url),"utf8");

test("cleanup migration adds bounded lease state without weakening upload intent identity",()=>{
 for(const fragment of [
  "ADD COLUMN cleanup_state text NOT NULL DEFAULT 'not_required'",
  "cleanup_lease_owner uuid",
  "cleanup_lease_token uuid",
  "cleanup_lease_expires_at timestamptz",
  "cleanup_attempts integer NOT NULL DEFAULT 0",
  "cleanup_completed_at timestamptz",
  "workflow_asset_upload_cleanup_lease_shape",
  "workflow_asset_upload_cleanup_completion_shape"
 ])assert.ok(sql.includes(fragment),"cleanup migration is missing "+fragment);
 assert.doesNotMatch(sql,/DROP TABLE|TRUNCATE|DELETE FROM/i);
});

test("cleanup claims are bounded, concurrent-safe, lease-fenced and skip registered assets",()=>{
 for(const fragment of [
  "claim_workflow_asset_upload_cleanup_v1",
  "FOR UPDATE SKIP LOCKED",
  "gen_random_uuid()",
  "cleanup_lease_expires_at<=clock_timestamp()",
  "i.state='cancelled'",
  "i.expires_at<=clock_timestamp()",
  "NOT EXISTS (",
  "cleanup_attempts=i.cleanup_attempts+1",
  "cleanup_state IN ('not_required','pending','leased','retry','completed','exhausted')",
  "cleanup_state=CASE WHEN i.cleanup_attempts>=100 THEN 'exhausted' ELSE 'retry' END",
  "i.cleanup_attempts<100"
 ])assert.ok(sql.includes(fragment),"cleanup claim contract is missing "+fragment);
});

test("cleanup completion and retry require the current worker and lease token",()=>{
 for(const fragment of [
  "complete_workflow_asset_upload_cleanup_v1",
  "retry_workflow_asset_upload_cleanup_v1",
  "i.cleanup_lease_owner=p_worker_id",
  "i.cleanup_lease_token=p_lease_token",
  "cleanup_state='completed'",
  "cleanup_state='retry'",
  "cleanup_lease_token=NULL"
 ])assert.ok(sql.includes(fragment),"cleanup fencing contract is missing "+fragment);
});

test("only the dedicated worker login receives destructive cleanup RPCs",()=>{
 assert.ok(sql.includes("FROM PUBLIC,executive_visuals_api_login"));
 assert.ok(sql.includes("TO executive_visuals_worker_login"));
 assert.ok(sql.includes("REVOKE ALL ON FUNCTION executive_visuals.claim_workflow_asset_upload_cleanup_v1"));
 assert.ok(sql.includes("REVOKE ALL ON FUNCTION executive_visuals.complete_workflow_asset_upload_cleanup_v1"));
 assert.ok(sql.includes("REVOKE ALL ON FUNCTION executive_visuals.retry_workflow_asset_upload_cleanup_v1"));
});
