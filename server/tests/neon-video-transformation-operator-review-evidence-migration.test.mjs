import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const migration=await readFile(new URL("../../database/neon/migrations/0029_operator_review_verified_evidence.sql",import.meta.url),"utf8");

test("stores only bounded private evidence metadata and denies direct table access",()=>{
 assert.match(migration,/video_transformation_submission_operator_review_evidence/);
 assert.match(migration,/byte_size between 1 and 8388608/);
 assert.match(migration,/sha256 text not null check\(sha256 ~ '\^\[a-f0-9\]\{64\}\$'\)/);
 assert.match(migration,/revoke all on table[\s\S]*?from public,executive_visuals_api_login,executive_visuals_worker_login/);
});

test("registers evidence through an API-only security-definer RPC with a pinned search path",()=>{
 assert.match(migration,/register_video_transform_operator_evidence_v1/);
 assert.match(migration,/language plpgsql security definer set search_path=pg_catalog,executive_visuals,pg_temp/);
 assert.match(migration,/grant execute on function[\s\S]*?to executive_visuals_api_login/);
 assert.match(migration,/from public,executive_visuals_worker_login/);
 assert.match(migration,/p_object_path !~/);
 assert.match(migration,/expected_extension := case p_content_type/);
 assert.match(migration,/right\(lower\(p_object_path\),length\(expected_extension\)\) <> expected_extension/);
 assert.match(migration,/get_video_transform_operator_evidence_v1/);
 // SQL permits a line break and indentation before the grantee; match the
 // actual function signature and whitespace instead of over-escaping parens.
 assert.match(migration,/grant execute on function executive_visuals\.get_video_transform_operator_evidence_v1\(uuid\)[\s\S]*?\s+to executive_visuals_api_login/);
});

test("binds opening evidence to the first reviewer and decision evidence to a different operator",()=>{
 assert.match(migration,/purpose='opening'[\s\S]*?actor_id=new\.opened_by/);
 assert.match(migration,/purpose='decision'[\s\S]*?actor_id=new\.reviewed_by/);
 assert.match(migration,/VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_OPENING_REQUIRED/);
 assert.match(migration,/VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_DECISION_REQUIRED/);
});

test("consumes each evidence object once and keeps evidence metadata immutable",()=>{
 assert.match(migration,/consumed_at is null/);
 assert.match(migration,/old\.consumed_at is not null or new\.consumed_at is null/);
 assert.match(migration,/VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_IMMUTABLE/);
 assert.match(migration,/if tg_op='DELETE' then raise exception/);
});
