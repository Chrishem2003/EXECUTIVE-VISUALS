import test from "node:test";
import assert from "node:assert/strict";
import { assertNeonStagingStorageCompatibility } from "../neon-staging-storage-compatibility.mjs";

const shared={
 NEON_STAGING_RUNTIME_ENABLED:"true",
 NEON_STAGING_APPLICATION_DISPATCH_ENABLED:"true",
 NEON_STORAGE_ENDPOINT:"https://br-rapid-cherry.storage.c-9.us-east-2.aws.neon.tech",
 NEON_STORAGE_REGION:"us-east-2",
 NEON_STORAGE_BUCKET:"executive-visuals-media"
};

test("requires Neon storage when Neon execution is enabled",()=>{
 assert.throws(()=>assertNeonStagingStorageCompatibility(shared),/CLOUD_MEDIA_STORAGE_PROVIDER=neon/);
 assert.deepEqual(assertNeonStagingStorageCompatibility({
  ...shared,
  NEON_STAGING_WORKER_PROCESS_ENABLED:"true",
  CLOUD_MEDIA_STORAGE_PROVIDER:"neon"
 }),{compatible:true,requiredProvider:"neon",storageProvider:"neon",bucket:"executive-visuals-media"});
});

test("rejects API and worker endpoint, bucket or region drift",()=>{
 assert.throws(()=>assertNeonStagingStorageCompatibility({
  ...shared,CLOUD_MEDIA_STORAGE_PROVIDER:"neon",
  NEON_WORKER_STORAGE_ENDPOINT:"https://other.storage.c-9.us-east-2.aws.neon.tech"
 }),/endpoint, bucket and region must match/);
 assert.throws(()=>assertNeonStagingStorageCompatibility({
  ...shared,CLOUD_MEDIA_STORAGE_PROVIDER:"neon",NEON_WORKER_STORAGE_BUCKET:"other-bucket"
 }),/endpoint, bucket and region must match/);
 assert.throws(()=>assertNeonStagingStorageCompatibility({
  ...shared,CLOUD_MEDIA_STORAGE_PROVIDER:"neon",NEON_WORKER_STORAGE_REGION:"us-west-2"
 }),/endpoint, bucket and region must match/);
});

test("does not constrain unrelated Supabase-only media paths",()=>{
 assert.deepEqual(assertNeonStagingStorageCompatibility({
  CLOUD_TIMELINE_API_ENABLED:"true",
  CLOUD_MEDIA_STORAGE_PROVIDER:"supabase"
 }),{compatible:true,requiredProvider:null,storageProvider:"supabase",bucket:null});
});
