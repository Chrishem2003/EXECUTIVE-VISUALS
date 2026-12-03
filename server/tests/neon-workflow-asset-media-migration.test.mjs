import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const media=await readFile(new URL("../../database/neon/migrations/0024_workflow_asset_media_jobs_and_publications.sql",import.meta.url),"utf8");
const cleanup=await readFile(new URL("../../database/neon/migrations/0025_workflow_asset_object_cleanup_outbox.sql",import.meta.url),"utf8");

test("media queue is bounded, tenant scoped, lease fenced and excludes provider-backed operations",()=>{
 for(const fragment of [
  "workflow_asset_media_jobs","workflow_asset_media_publications","derivative_of",
  "media.probe","media.thumbnail","media.audio_extract","media.proxy","media.transcode",
  "p_input::text)>8192","state IN ('pending','leased')",
  "FOR UPDATE SKIP LOCKED","lease_token=gen_random_uuid()",
  "renew_workflow_asset_media_job_lease_v1","assert_workflow_asset_media_job_lease_v1",
  "finish_workflow_asset_media_job_v1","recover_expired_workflow_asset_media_jobs_v1",
  "reserve_workflow_asset_media_publication_v1","finalize_workflow_asset_media_publication_v1",
  "WORKFLOW_ASSET_MEDIA_PUBLICATION_LEASE_LOST","WORKFLOW_ASSET_MEDIA_PUBLICATION_FENCE_REJECTED",
  "list_workflow_asset_media_jobs_v1","TO executive_visuals_api_login","TO executive_visuals_worker_login"
 ])assert.ok(media.includes(fragment),"media migration is missing "+fragment);
 assert.doesNotMatch(media,/media\.ai-upscale|media\.video-ai-upscale|media\.interpolate/);
 assert.doesNotMatch(media,/DROP TABLE|TRUNCATE|DELETE FROM/i);
});

test("derivative publication persists lineage and is idempotent across worker attempts",()=>{
 assert.ok(media.includes("derivative_of"));
 assert.ok(media.includes("ON CONFLICT(id) DO NOTHING"));
 assert.ok(media.includes("STALE_MEDIA_PUBLICATION_ATTEMPT"));
 assert.ok(media.includes("workflow_asset_object_cleanup"));
 assert.ok(media.includes("state='published'"));
});

test("orphan object cleanup outbox is worker-only, fenced, retryable and path constrained",()=>{
 for(const fragment of [
  "workflow_asset_object_cleanup","claim_workflow_asset_object_cleanup_v1",
  "complete_workflow_asset_object_cleanup_v1","retry_workflow_asset_object_cleanup_v1",
  "enqueue_workflow_asset_object_cleanup_v1","FOR UPDATE SKIP LOCKED",
  "lease_token=gen_random_uuid()","lease_expires_at>clock_timestamp()",
  "TO executive_visuals_worker_login","FROM PUBLIC,executive_visuals_api_login"
 ])assert.ok(cleanup.includes(fragment),"cleanup migration is missing "+fragment);
 assert.doesNotMatch(cleanup,/GRANT .*workflow_asset_object_cleanup.*executive_visuals_api_login/i);
 assert.doesNotMatch(cleanup,/DROP TABLE|TRUNCATE|DELETE FROM/i);
});
