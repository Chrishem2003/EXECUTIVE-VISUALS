import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const sql=await readFile(new URL("../../database/neon/migrations/0021_workflow_asset_upload_intents.sql",import.meta.url),"utf8");

test("migration adds bounded tenant-scoped expiring upload intents without mutating existing assets",()=>{
 for(const fragment of [
  "CREATE TABLE executive_visuals.workflow_asset_upload_intents",
  "expected_byte_size bigint NOT NULL CHECK (expected_byte_size BETWEEN 1 AND 262144000)",
  "expires_at timestamptz NOT NULL",
  "p_object_path !~ '^[0-9a-fA-F-]{36}/",
  "OR p_media_type NOT IN (",
  "object_path LIKE owner_id::text || '/' || project_id::text || '/' || asset_id::text",
  "state IN ('pending','completed','cancelled','expired')"
 ])assert.ok(sql.includes(fragment),"migration is missing "+fragment);
 assert.doesNotMatch(sql,/DROP TABLE|TRUNCATE|DELETE FROM executive_visuals\.workflow_assets/i);
});

test("migration grants only narrow upload-intent RPCs to the API login role",()=>{
 for(const name of ["reserve_workflow_asset_upload_v1","complete_workflow_asset_upload_v1","cancel_workflow_asset_upload_v1"]){
  assert.ok(sql.includes("REVOKE ALL ON FUNCTION executive_visuals."+name));
  assert.ok(sql.includes("GRANT EXECUTE ON FUNCTION executive_visuals."+name));
  assert.ok(sql.includes("TO executive_visuals_api_login"));
 }
 assert.ok(sql.includes("SECURITY DEFINER"));
 assert.ok(sql.includes("SET search_path=pg_catalog,executive_visuals,pg_temp"));
});

test("completion is idempotent and requires an unexpired matching reservation",()=>{
 for(const fragment of ["v_intent.state='completed'","v_intent.expected_sha256<>p_sha256","v_intent.expires_at<=clock_timestamp()","register_workflow_asset_v1(","WORKFLOW_ASSET_UPLOAD_RESERVATION_MISMATCH"])
  assert.ok(sql.includes(fragment),"completion guard is missing "+fragment);
});

test("cancellation only transitions pending intents and preserves the object path for cleanup",()=>{
 for(const fragment of ["IF v_intent.state='pending' THEN","SET state='cancelled'","RETURN QUERY SELECT v_intent.object_path,true,'cancelled'"])
  assert.ok(sql.includes(fragment),"cancellation guard is missing "+fragment);
});
