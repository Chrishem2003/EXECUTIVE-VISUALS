import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowVideoSourceAssets} from "../neon-workflow-video-source-assets.mjs";
import {createRunwaySourceAssetResolver} from "../runway-source-asset-resolver.mjs";

const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const assetId="323e4567-e89b-42d3-a456-426614174000";
const objectPath=ownerId+"/"+projectId+"/"+assetId+"/source.mp4";
const sha256="a".repeat(64);
const record={id:assetId,ownerId,projectId,objectPath,mediaType:"video/mp4",byteSize:4096,
 originalName:"source.mp4",sha256,state:"ready",metadata:{}};

function fixture({workflowRecord=record,fallbackRecord=null,workflowError=null}={}){
 const calls=[];
 const workflowAssets={async get(args){calls.push(["workflow.get",args]);if(workflowError)throw workflowError;return workflowRecord;}};
 const storage={bucket:"executive-visuals-media",async createSignedUrl(path,expiresIn){calls.push(["storage.sign",path,expiresIn]);return "https://storage.example.test/executive-visuals-media/"+path+"?signature=short-lived";}};
 const fallbackAssets={
  async get(args){calls.push(["fallback.get",args]);return fallbackRecord;},
  async createSignedUrl(args){calls.push(["fallback.sign",args]);return {asset:fallbackRecord,url:"https://legacy.example.test/private?token=short-lived"};}
 };
 return {calls,assets:createNeonWorkflowVideoSourceAssets({workflowAssets,storage,fallbackAssets})};
}

test("resolves a ready workflow asset only within its exact owner and project",async()=>{
 const f=fixture();
 const asset=await f.assets.get({ownerId,projectId,assetId});
 assert.deepEqual(asset,{id:assetId,ownerId,projectId,name:"source.mp4",mediaType:"video/mp4",size:4096,sha256,
  objectPath,storageBucket:"executive-visuals-media"});
 assert.deepEqual(f.calls,[["workflow.get",{ownerId,projectId,assetId}]]);
});

test("signs the workflow asset's private object path without exposing a public bucket URL",async()=>{
 const f=fixture();
 const signed=await f.assets.createSignedUrl({ownerId,projectId,assetId,expiresIn:240});
 assert.equal(signed.asset.id,assetId);assert.equal(signed.asset.projectId,projectId);
 assert.equal(signed.asset.objectPath,objectPath);assert.equal(signed.asset.storageBucket,"executive-visuals-media");
 assert.match(signed.url,/^https:\/\/storage\.example\.test\//);
 assert.deepEqual(f.calls,[["workflow.get",{ownerId,projectId,assetId}],["storage.sign",objectPath,240]]);
});

test("falls back to the existing private cloud asset repository when no Neon workflow asset exists",async()=>{
 const legacy={id:assetId,ownerId,projectId,name:"legacy.mp4",mediaType:"video/mp4",size:2048,
  storageBucket:"executive-visuals-media",objectPath:projectId+"/"+assetId+"/legacy.mp4"};
 const f=fixture({workflowRecord:null,fallbackRecord:legacy});
 assert.equal((await f.assets.get({ownerId,projectId,assetId})).name,"legacy.mp4");
 const signed=await f.assets.createSignedUrl({ownerId,projectId,assetId,expiresIn:300});
 assert.equal(signed.asset.name,"legacy.mp4");
 assert.ok(f.calls.some(call=>call[0]==="fallback.get"));
 assert.ok(f.calls.some(call=>call[0]==="fallback.sign"));
});

test("does not mask workflow repository errors by falling back to another asset namespace",async()=>{
 const f=fixture({workflowError:Object.assign(new Error("database unavailable"),{code:"NEON_WORKFLOW_ASSET_DATABASE_ERROR"})});
 await assert.rejects(f.assets.get({ownerId,projectId,assetId}),/database unavailable/);
 assert.equal(f.calls.some(call=>call[0]==="fallback.get"),false);
});

test("rejects cross-project, non-ready, unsafe-path and checksum-invalid workflow records",async()=>{
 for(const patch of [
  {projectId:"a23e4567-e89b-42d3-a456-426614174000"},
  {state:"quarantined"},
  {objectPath:ownerId+"/"+projectId+"/"+assetId+"/../escape.mp4"},
  {objectPath:ownerId+"/"+projectId+"/"+assetId+"/nested\\\\escape.mp4"},
  {sha256:"not-a-hash"}
 ]){
  const f=fixture({workflowRecord:{...record,...patch}});
  await assert.rejects(f.assets.get({ownerId,projectId,assetId}),{code:"VIDEO_INPUT_ASSET_RESOLUTION_FAILED"});
 }
});

test("invalid project identity bypasses Neon lookup and retains the legacy asset path",async()=>{
 const legacy={id:assetId,ownerId,projectId:null,name:"owner-asset.mp4",mediaType:"video/mp4",size:1024,
  storageBucket:"executive-visuals-media",objectPath:ownerId+"/"+assetId+"/owner-asset.mp4"};
 const f=fixture({workflowRecord:record,fallbackRecord:legacy});
 assert.equal((await f.assets.get({ownerId,projectId:null,assetId})).name,"owner-asset.mp4");
 assert.equal(f.calls[0][0],"fallback.get");
});

test("provider source preparation rejects bytes whose SHA-256 differs from the durable Neon asset record",async()=>{
 const bytes=Buffer.alloc(1024,7),calls=[],sourceRecord={...record,byteSize:bytes.length};
 const workflowAssets={async get(args){calls.push(["get",args]);return sourceRecord;}};
 const storage={bucket:"executive-visuals-media",async createSignedUrl(path,expiresIn){
  calls.push(["sign",path,expiresIn]);
  return "https://storage.example.test/executive-visuals-media/"+path+"?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=short-lived";
 }};
 const fallbackAssets={async get(){return null;},async createSignedUrl(){throw new Error("legacy fallback must not sign a Neon workflow asset");}};
 const assets=createNeonWorkflowVideoSourceAssets({workflowAssets,storage,fallbackAssets});
 const resolver=createRunwaySourceAssetResolver({
  assets,storageProvider:"neon",neonEndpoint:"https://storage.example.test",neonBucket:"executive-visuals-media",
  supabaseUrl:"https://metadata.example.test",
  fetchImpl:async()=>new Response(bytes,{status:200,headers:{"content-type":"video/mp4","content-length":String(bytes.length)}})
 });
 await assert.rejects(resolver.prepare({provider:"runway",model:"gen4.5",operation:"video-to-video",
  sourceVideoAssetId:assetId,projectId},{job:{owner_id:ownerId}}),
  {code:"VIDEO_INPUT_ASSET_INTEGRITY_FAILED"});
 assert.equal(calls.filter(call=>call[0]==="get").length,2);
 assert.ok(calls.some(call=>call[0]==="sign"&&call[1]===objectPath));
});
