import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const sql=await readFile(new URL("../../database/neon/migrations/0021_workflow_asset_upload_intents.sql",import.meta.url),"utf8");

test("migration adds bounded, tenant-scoped and expiring upload intents without changing existing asset rows",()=>{
 assert.match(sql,/CREATE TABLE executive_visuals\.workflow_asset_upload_intents/);
 assert.match(sql,/PRIMARY KEY/);
 assert.match(sql,/UNIQUE/);
 assert.match(sql,/expected_byte_size bigint NOT NULL CHECK \(expected_byte_size BETWEEN 1 AND 262144000\)/);
 assert.match(sql,/expires_at timestamptz NOT NULL/);
 assert.ok(sql.includes("p_object_path !~ '^[0-9a-fA-F-]{36}/[0-9a-fA-F-]{36}/[0-9a-fA-F-]{36}/[A-Za-z0-9._-]{1,180}
 assert.match(sql,/object_path LIKE owner_id::text \|\| '\/' \|\| project_id::text \|\| '\/' \|\| asset_id::text/);
 assert.match(sql,/state IN \('pending','completed','cancelled','expired'\)/);
 assert.doesNotMatch(sql,/DROP TABLE|TRUNCATE|DELETE FROM executive_visuals\.workflow_assets/i);
});

test("migration exposes only the three narrow upload-intent RPCs to the API login role",()=>{
 for(const name of ["reserve_workflow_asset_upload_v1","complete_workflow_asset_upload_v1","cancel_workflow_asset_upload_v1"]){
  assert.match(sql,new RegExp("REVOKE ALL ON FUNCTION executive_visuals\\."+name));
  assert.match(sql,new RegExp("GRANT EXECUTE ON FUNCTION executive_visuals\\."+name+"[^;]+ TO executive_visuals_api_login"));
 }
 assert.match(sql,/SECURITY DEFINER/);
 assert.match(sql,/SET search_path=pg_catalog,executive_visuals,pg_temp/);
});

test("completion is idempotent and cannot publish without an unexpired matching reservation",()=>{
 assert.match(sql,/v_intent\.state='completed'/);
 assert.match(sql,/v_intent\.expected_sha256<>p_sha256/);
 assert.match(sql,/v_intent\.expires_at<=clock_timestamp\(\)/);
 assert.match(sql,/register_workflow_asset_v1\(/);
 assert.match(sql,/WORKFLOW_ASSET_UPLOAD_RESERVATION_MISMATCH/);
});

test("cancellation only transitions pending intents and preserves their object path for cleanup",()=>{
 assert.match(sql,/IF v_intent\.state='pending' THEN/);
 assert.match(sql,/SET state='cancelled'/);
 assert.match(sql,/RETURN QUERY SELECT v_intent\.object_path,true,'cancelled'/);
});
"));
 assert.match(sql,/object_path LIKE owner_id::text \|\| '\/' \|\| project_id::text \|\| '\/' \|\| asset_id::text/);
 assert.match(sql,/state IN \('pending','completed','cancelled','expired'\)/);
 assert.doesNotMatch(sql,/DROP TABLE|TRUNCATE|DELETE FROM executive_visuals\.workflow_assets/i);
});

test("migration exposes only the three narrow upload-intent RPCs to the API login role",()=>{
 for(const name of ["reserve_workflow_asset_upload_v1","complete_workflow_asset_upload_v1","cancel_workflow_asset_upload_v1"]){
  assert.match(sql,new RegExp("REVOKE ALL ON FUNCTION executive_visuals\\."+name));
  assert.match(sql,new RegExp("GRANT EXECUTE ON FUNCTION executive_visuals\\."+name+"[^;]+ TO executive_visuals_api_login"));
 }
 assert.match(sql,/SECURITY DEFINER/);
 assert.match(sql,/SET search_path=pg_catalog,executive_visuals,pg_temp/);
});

test("completion is idempotent and cannot publish without an unexpired matching reservation",()=>{
 assert.match(sql,/v_intent\.state='completed'/);
 assert.match(sql,/v_intent\.expected_sha256<>p_sha256/);
 assert.match(sql,/v_intent\.expires_at<=clock_timestamp\(\)/);
 assert.match(sql,/register_workflow_asset_v1\(/);
 assert.match(sql,/WORKFLOW_ASSET_UPLOAD_RESERVATION_MISMATCH/);
});

test("cancellation only transitions pending intents and preserves their object path for cleanup",()=>{
 assert.match(sql,/IF v_intent\.state='pending' THEN/);
 assert.match(sql,/SET state='cancelled'/);
 assert.match(sql,/RETURN QUERY SELECT v_intent\.object_path,true,'cancelled'/);
});
