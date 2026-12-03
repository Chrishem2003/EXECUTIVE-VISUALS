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
 const repository=createNeonWorkflowAssetRepository({pool:{async query(){return{rows:[{table_ready:true,register_ready:true,get_ready:true,quarantine_ready:true,reserve_upload_ready:true,complete_upload_ready:true,cancel_upload_ready:true,claim_cleanup_ready:true,complete_cleanup_ready:true,retry_cleanup_ready:true}]};}}});
 assert.equal((await repository.checkReadiness()).ready,true);
});

test("refuses to register an object unless private byte verification is configured",async()=>{
 let called=false;
 const repository=createNeonWorkflowAssetRepository({pool:{async query(){called=true;return{rows:[]};}}});
 await assert.rejects(()=>repository.register({assetId,ownerId,projectId,objectPath:asset.objectPath,mediaType:"image/png",
  byteSize:12,sha256,originalName:"source.png"}),error=>error.code==="NEON_WORKFLOW_ASSET_STORAGE_NOT_CONFIGURED");
 assert.equal(called,false);
});
