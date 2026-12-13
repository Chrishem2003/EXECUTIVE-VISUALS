import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const migration=await readFile(new URL("../../database/neon/migrations/0037_workflow_asset_flac_support.sql",import.meta.url),"utf8");

test("FLAC support extends the canonical workflow asset registry and upload intent contract",()=>{
 assert.match(migration,/ALTER TABLE executive_visuals\.workflow_assets/);
 assert.match(migration,/ALTER TABLE executive_visuals\.workflow_asset_upload_intents/);
 assert.match(migration,/audio\/flac/);
 assert.match(migration,/CREATE OR REPLACE FUNCTION executive_visuals\.register_workflow_asset_v1/);
 assert.match(migration,/CREATE OR REPLACE FUNCTION executive_visuals\.reserve_workflow_asset_upload_v1/);
 assert.match(migration,/p_expected_byte_size bigint/);
 assert.match(migration,/p_expected_byte_size NOT BETWEEN 1 AND 262144000/);
 assert.doesNotMatch(migration,/CREATE TABLE executive_visuals\.workflow_asset_upload_reservations/);
 assert.doesNotMatch(migration,/CREATE OR REPLACE FUNCTION executive_visuals\.reserve_workflow_asset_upload_v1\([\s\S]*p_byte_size bigint/);
});
