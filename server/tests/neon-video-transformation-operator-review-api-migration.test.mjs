import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const migration=await readFile(new URL("../../database/neon/migrations/0027_operator_review_api_search_path_hardening.sql",import.meta.url),"utf8");

test("pins all security-definer operator review RPCs with pg_temp last",()=>{
 assert.match(migration,/open_video_transformation_submission_operator_review_v1[\s\S]*?set search_path=pg_catalog,executive_visuals,pg_temp/);
 assert.match(migration,/decide_video_transformation_submission_operator_review_v1[\s\S]*?set search_path=pg_catalog,executive_visuals,pg_temp/);
 assert.match(migration,/list_video_transformation_submission_operator_reviews_v1[\s\S]*?set search_path=pg_catalog,executive_visuals,pg_temp/);
});

test("does not broaden operator review grants",()=>{
 assert.doesNotMatch(migration,/grant execute/i);
 assert.doesNotMatch(migration,/grant all/i);
});
