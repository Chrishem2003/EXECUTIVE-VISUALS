import test from "node:test";
import assert from "node:assert/strict";
import { assertNeonStagingStorageCompatibility } from "../neon-staging-storage-compatibility.mjs";

test("requires Neon storage when Neon execution and cloud timeline API are both enabled",()=>{
 assert.throws(()=>assertNeonStagingStorageCompatibility({
  NEON_STAGING_RUNTIME_ENABLED:"true",
  NEON_STAGING_APPLICATION_DISPATCH_ENABLED:"true",
  CLOUD_TIMELINE_API_ENABLED:"true"
 }),/CLOUD_MEDIA_STORAGE_PROVIDER=neon/);
 assert.deepEqual(assertNeonStagingStorageCompatibility({
  NEON_STAGING_RUNTIME_ENABLED:"true",
  NEON_STAGING_WORKER_PROCESS_ENABLED:"true",
  CLOUD_TIMELINE_API_ENABLED:"true",
  CLOUD_MEDIA_STORAGE_PROVIDER:"neon"
 }),{compatible:true,requiredProvider:"neon",storageProvider:"neon"});
});

test("does not constrain unrelated Supabase-only media paths",()=>{
 assert.deepEqual(assertNeonStagingStorageCompatibility({
  CLOUD_TIMELINE_API_ENABLED:"true",
  CLOUD_MEDIA_STORAGE_PROVIDER:"supabase"
 }),{compatible:true,requiredProvider:null,storageProvider:"supabase"});
});
