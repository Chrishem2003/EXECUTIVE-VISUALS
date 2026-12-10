import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

test("workflow asset registry accepts lossless FLAC for dubbing outputs",async()=>{
 const registry=await readFile(new URL("../../database/neon/migrations/0023_workflow_asset_upload_reservations_and_flac.sql",import.meta.url),"utf8");
 const upload=await readFile(new URL("../neon-workflow-asset-upload-service.mjs",import.meta.url),"utf8");
 assert.match(registry,/workflow_assets_media_type_check/);
 assert.match(registry,/audio\/flac/);
 assert.match(registry,/register_workflow_asset_v1/);
 assert.match(upload,/audio\/flac/);
});

test("Neon private upload reservation, completion and cancellation RPCs match repository contract",async()=>{
 const sql=await readFile(new URL("../../database/neon/migrations/0023_workflow_asset_upload_reservations_and_flac.sql",import.meta.url),"utf8");
 assert.match(sql,/CREATE TABLE executive_visuals\.workflow_asset_upload_reservations/);
 assert.match(sql,/reserve_workflow_asset_upload_v1\(uuid,uuid,uuid,text,text,bigint,text,jsonb,integer\)/);
 assert.match(sql,/complete_workflow_asset_upload_v1\(uuid,uuid,uuid,text,text,bigint,text,text\)/);
 assert.match(sql,/cancel_workflow_asset_upload_v1\(uuid,uuid,uuid\)/);
 assert.match(sql,/state IN \('reserved','completed','cancelled'\)/);
 assert.match(sql,/ON CONFLICT\(asset_id\) DO NOTHING/);
 assert.match(sql,/WORKFLOW_ASSET_UPLOAD_IDEMPOTENCY_CONFLICT/);
});

test("private asset upload RPCs revoke direct table access and grant only the API role",async()=>{
 const sql=await readFile(new URL("../../database/neon/migrations/0023_workflow_asset_upload_reservations_and_flac.sql",import.meta.url),"utf8");
 assert.match(sql,/REVOKE ALL ON executive_visuals\.workflow_asset_upload_reservations FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login/);
 assert.match(sql,/GRANT EXECUTE ON FUNCTION executive_visuals\.reserve_workflow_asset_upload_v1[\s\S]*TO executive_visuals_api_login/);
 assert.match(sql,/GRANT EXECUTE ON FUNCTION executive_visuals\.complete_workflow_asset_upload_v1[\s\S]*TO executive_visuals_api_login/);
 assert.match(sql,/GRANT EXECUTE ON FUNCTION executive_visuals\.cancel_workflow_asset_upload_v1[\s\S]*TO executive_visuals_api_login/);
});
