import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migrationUrl=new URL("../../database/neon/migrations/0020_transformation_keyframes_api_lifecycle.sql",import.meta.url);

test("keyframe lifecycle migration is a single complete transaction with four unique RPC definitions",async()=>{
 const sql=await readFile(migrationUrl,"utf8");
 assert.equal((sql.match(/^begin;$/gm)||[]).length,1);
 assert.equal((sql.match(/^commit;$/gm)||[]).length,1);
 assert.equal((sql.match(/create or replace function/g)||[]).length,4);
 assert.equal((sql.match(/\$function\$/g)||[]).length,8);
 assert.equal((sql.match(/\$migration\$/g)||[]).length,2);
 assert.doesNotMatch(sql,/as \$\s*declare/);
 assert.doesNotMatch(sql,/\^\[A-Z\]\{3\}\(/);
});

test("keyframe plan creation validates tenant-owned source/reference assets and monotonic timestamps",async()=>{
 const sql=await readFile(migrationUrl,"utf8");
 assert.match(sql,/a\.owner_id=p_owner_id and a\.project_id=p_project_id and a\.state='ready' and a\.media_type like 'video\/%'/);
 assert.match(sql,/a\.owner_id=p_owner_id and a\.project_id=p_project_id and a\.state='ready' and a\.media_type like 'image\/%'/);
 assert.match(sql,/frame_at<0 or frame_at>1 or frame_at<=previous_at/);
 assert.match(sql,/VIDEO_TRANSFORMATION_KEYFRAME_DUPLICATE/);
 assert.match(sql,/VIDEO_TRANSFORMATION_IDEMPOTENCY_CONFLICT/);
});

test("keyframe and plan approval RPCs remain API-scoped with pinned search paths",async()=>{
 const sql=await readFile(migrationUrl,"utf8");
 assert.match(sql,/create_video_transformation_plan_v2[\s\S]*security definer set search_path=pg_catalog,executive_visuals/);
 assert.match(sql,/approve_video_transformation_plan_v1[\s\S]*security definer set search_path=pg_catalog,executive_visuals/);
 assert.match(sql,/grant execute on function executive_visuals\.create_video_transformation_plan_v2[\s\S]*to executive_visuals_api_login/);
 assert.match(sql,/grant execute on function executive_visuals\.approve_video_transformation_plan_v1[\s\S]*to executive_visuals_api_login/);
});
