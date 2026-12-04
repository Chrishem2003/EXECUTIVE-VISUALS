import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowAssetRepository} from "../neon-workflow-asset-repository.mjs";

const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const assetId="323e4567-e89b-42d3-a456-426614174000";
const sha256="a".repeat(64);
const asset={id:assetId,ownerId,projectId,objectPath:ownerId+"/"+projectId+"/"+assetId+"/source.png",
 mediaType:"image/png",byteSize:12,sha256,originalName:"source.png",metadata:{},state:"ready"};

test("registers immutable owner/project-scoped asset metadata through the SQL RPC",async()=>{
 let call;
 let verified;
 const repository=createNeonWorkflowAssetRepository({storage:{async verifyObject(path,options){verified={path,options};}},
  pool:{async query(sql,values){call={sql,values};return{rows:[{asset_id:assetId,replayed:false}]};}}});
 const receipt=await repository.register({assetId,ownerId,projectId,objectPath:asset.objectPath,mediaType:asset.mediaType,
  byteSize:asset.byteSize,sha256,originalName:asset.originalName});
 assert.deepEqual(receipt,{assetId,replayed:false});
 assert.deepEqual(verified,{path:asset.objectPath,options:{expectedSize:12,expectedSha256:sha256,contentType:"image/png",expectedMetadata:{ownerId,projectId,assetId,expectedSize:12}}});
 assert.match(call.sql,/register_workflow_asset_v1/);
 assert.equal(call.values[0],assetId);
 assert.equal(call.values[1],ownerId);
 assert.equal(call.values[2],projectId);
});

test("rejects an invalid object identity before reaching PostgreSQL",async()=>{
 let called=false;
 const repository=createNeonWorkflowAssetRepository({storage:{async verifyObject(){throw new Error("must not be called");}},pool:{async query(){called=true;return{rows:[]};}}});
 await assert.rejects(()=>repository.register({assetId,ownerId,projectId,objectPath:"other-owner/"+projectId+"/"+assetId+"/source.png",
  mediaType:"image/png",byteSize:12,sha256,originalName:"source.png"}),/invalid|private object path|bounded/i);
 assert.equal(called,false);
});

test("persists an idempotent upload reservation before issuing a storage URL",async()=>{
 let call;
 const repository=createNeonWorkflowAssetRepository({pool:{async query(sql,values){
  call={sql,values};return{rows:[{asset_id:assetId,object_path:asset.objectPath,expires_at:"2026-12-03T22:00:00.000Z",replayed:false}]};
 }}});
 const result=await repository.reserveUpload({assetId,ownerId,projectId,objectPath:asset.objectPath,mediaType:"image/png",
  byteSize:12,originalName:"source.png",metadata:{source:"editor"},ttlSeconds:300});
 assert.deepEqual(result,{assetId,objectPath:asset.objectPath,expiresAt:"2026-12-03T22:00:00.000Z",replayed:false});
 assert.match(call.sql,/reserve_workflow_asset_upload_v1/);
 assert.deepEqual(call.values,[assetId,ownerId,projectId,asset.objectPath,"image/png",12,"source.png",'{"source":"editor"}',300]);
});

test("verifies signed tenant metadata and byte integrity before completing a durable upload intent",async()=>{
 let verified,call;
 const repository=createNeonWorkflowAssetRepository({
  storage:{async verifyObject(path,options){verified={path,options};}},
  pool:{async query(sql,values){call={sql,values};return{rows:[{asset_id:assetId,replayed:false}]};}}
 });
 const result=await repository.completeUpload({assetId,ownerId,projectId,objectPath:asset.objectPath,mediaType:"image/png",
  byteSize:12,sha256,originalName:"source.png"});
 assert.deepEqual(result,{assetId,replayed:false,state:"ready"});
 assert.deepEqual(verified,{path:asset.objectPath,options:{expectedSize:12,expectedSha256:sha256,contentType:"image/png",
  expectedMetadata:{ownerId,projectId,assetId,expectedSize:12}}});
 assert.match(call.sql,/complete_workflow_asset_upload_v1/);
 assert.deepEqual(call.values,[assetId,ownerId,projectId,asset.objectPath,"image/png",12,sha256,"source.png"]);
});

test("cancels only a pending upload intent and returns its exact cleanup path",async()=>{
 let call;
 const repository=createNeonWorkflowAssetRepository({pool:{async query(sql,values){
  call={sql,values};return{rows:[{object_path:asset.objectPath,cancelled:true,state:"cancelled"}]};
 }}});
 const result=await repository.cancelUpload({assetId,ownerId,projectId});
 assert.deepEqual(result,{assetId,cancelled:true,objectPath:asset.objectPath,state:"cancelled"});
 assert.match(call.sql,/cancel_workflow_asset_upload_v1/);
 assert.deepEqual(call.values,[assetId,ownerId,projectId]);
});

test("returns only the exact owner and project scoped asset record",async()=>{
 let values;
 const repository=createNeonWorkflowAssetRepository({pool:{async query(sql,args){values=args;return{rows:[{asset}]};}}});
 const result=await repository.get({assetId,ownerId,projectId});
 assert.equal(result.id,assetId);
 assert.deepEqual(values,[assetId,ownerId,projectId]);
});

test("rejects cross-tenant or malformed database receipts",async()=>{
 const repository=createNeonWorkflowAssetRepository({pool:{async query(){return{rows:[{asset:{...asset,ownerId:"423e4567-e89b-42d3-a456-426614174000"}}]};}}});
 await assert.rejects(()=>repository.get({assetId,ownerId,projectId}),/cross-tenant|invalid/i);
});

test("reports the registry schema and required RPC readiness",async()=>{
 const repository=createNeonWorkflowAssetRepository({pool:{async query(){return{rows:[{table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true,reserve_upload_ready:true,complete_upload_ready:true,cancel_upload_ready:true,claim_cleanup_ready:true,complete_cleanup_ready:true,retry_cleanup_ready:true,list_assets_ready:true,cleanup_worker_privileges_ready:true,cleanup_worker_table_access:false,api_workflow_table_access:false,worker_workflow_table_access:false,workflow_default_table_access:false}]};}}});
 assert.equal((await repository.checkReadiness()).ready,true);
});

test("refuses to register an object unless private byte verification is configured",async()=>{
 let called=false;
 const repository=createNeonWorkflowAssetRepository({pool:{async query(){called=true;return{rows:[]};}}});
 await assert.rejects(()=>repository.register({assetId,ownerId,projectId,objectPath:asset.objectPath,mediaType:"image/png",
  byteSize:12,sha256,originalName:"source.png"}),error=>error.code==="NEON_WORKFLOW_ASSET_STORAGE_NOT_CONFIGURED");
 assert.equal(called,false);
});

test("claims cleanup intents through the worker-only lease RPC and validates exact tenant path",async()=>{
 let call;
 const workerId="823e4567-e89b-42d3-a456-426614174000";
 const leaseToken="423e4567-e89b-42d3-a456-426614174000";
 const repository=createNeonWorkflowAssetRepository({pool:{async query(sql,values){
  call={sql,values};return{rows:[{asset_id:assetId,owner_id:ownerId,project_id:projectId,
   object_path:asset.objectPath,upload_state:"cancelled",lease_token:leaseToken,attempt:2}]};
 }}});
 const rows=await repository.claimCleanup({workerId,leaseSeconds:90,limit:10});
 assert.deepEqual(rows,[{assetId,ownerId,projectId,objectPath:asset.objectPath,uploadState:"cancelled",leaseToken,attempt:2}]);
 assert.match(call.sql,/claim_workflow_asset_upload_cleanup_v1/);
 assert.deepEqual(call.values,[workerId,90,10]);
});

test("rejects cleanup claim paths that cross the owner/project/asset boundary",async()=>{
 const repository=createNeonWorkflowAssetRepository({pool:{async query(){return{rows:[{
  asset_id:assetId,owner_id:ownerId,project_id:projectId,object_path:"other/"+projectId+"/"+assetId+"/source.png",
  upload_state:"cancelled",lease_token:"423e4567-e89b-42d3-a456-426614174000",attempt:1
 }]};}}});
 await assert.rejects(repository.claimCleanup({workerId:"823e4567-e89b-42d3-a456-426614174000"}),
  error=>error.code==="NEON_WORKFLOW_ASSET_CLEANUP_INVALID_PATH");
});

test("completes and retries cleanup only through lease-token RPCs",async()=>{
 const calls=[];
 const repository=createNeonWorkflowAssetRepository({pool:{async query(sql,values){
  calls.push({sql,values});return{rows:[{completed:true,retried:true}]};
 }}});
 const workerId="823e4567-e89b-42d3-a456-426614174000",leaseToken="423e4567-e89b-42d3-a456-426614174000";
 assert.equal(await repository.completeCleanup({assetId,workerId,leaseToken}),true);
 assert.equal(await repository.retryCleanup({assetId,workerId,leaseToken,errorCode:"storage timeout"}),true);
 assert.match(calls[0].sql,/complete_workflow_asset_upload_cleanup_v1/);
 assert.match(calls[1].sql,/retry_workflow_asset_upload_cleanup_v1/);
 assert.deepEqual(calls[1].values,[assetId,workerId,leaseToken,"STORAGETIMEOUT"]);
});

test("lists ready workflow assets only within the requested owner and project",async()=>{
 let call;
 const repository=createNeonWorkflowAssetRepository({pool:{async query(sql,values){
  call={sql,values};return{rows:[{asset_id:assetId,media_type:"image/png",byte_size:12,sha256,original_name:"source.png",
   metadata:{source:"editor"},state:"ready",created_at:"2026-12-03T12:00:00Z",updated_at:"2026-12-03T12:00:00Z"}]};
 }}});
 const rows=await repository.list({ownerId,projectId,limit:20});
 assert.deepEqual(rows,[{id:assetId,ownerId,projectId,mediaType:"image/png",byteSize:12,sha256,
  originalName:"source.png",metadata:{source:"editor"},state:"ready",
  createdAt:"2026-12-03T12:00:00Z",updatedAt:"2026-12-03T12:00:00Z"}]);
 assert.match(call.sql,/list_workflow_assets_v1/);
 assert.deepEqual(call.values,[ownerId,projectId,20]);
});


test("keeps the asset registry ready but disables cleanup worker readiness while direct upload-intent reads remain granted",async()=>{
 const repository=createNeonWorkflowAssetRepository({pool:{async query(){return{rows:[{
  table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true,reserve_upload_ready:true,
  complete_upload_ready:true,cancel_upload_ready:true,claim_cleanup_ready:true,complete_cleanup_ready:true,
  retry_cleanup_ready:true,list_assets_ready:true,cleanup_worker_privileges_ready:true,
  cleanup_worker_table_access:true,api_workflow_table_access:false,worker_workflow_table_access:false,workflow_default_table_access:false
 }]};}}});
 const readiness=await repository.checkReadiness();
 assert.equal(readiness.ready,true);
 assert.equal(readiness.schemaReady,true);
 assert.equal(readiness.cleanupWorkerReady,false);
});


test("fails asset registry readiness while API or worker can directly read internal workflow tables",async()=>{
 for(const roleField of ["api_workflow_table_access","worker_workflow_table_access","workflow_default_table_access"]){
  const repository=createNeonWorkflowAssetRepository({pool:{async query(){return{rows:[{
   table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true,reserve_upload_ready:true,
   complete_upload_ready:true,cancel_upload_ready:true,claim_cleanup_ready:true,complete_cleanup_ready:true,
   retry_cleanup_ready:true,list_assets_ready:true,cleanup_worker_privileges_ready:true,
   cleanup_worker_table_access:false,api_workflow_table_access:roleField==="api_workflow_table_access",
   worker_workflow_table_access:roleField==="worker_workflow_table_access",workflow_default_table_access:roleField==="workflow_default_table_access"
  }]};}}});
  const readiness=await repository.checkReadiness();
  assert.equal(readiness.ready,false,roleField+" must block registry readiness");
  assert.equal(readiness.schemaReady,false,roleField+" must block schema readiness");
  assert.equal(readiness.cleanupWorkerReady,false,roleField+" must block cleanup worker readiness");
 }
});
