import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowAssetUploadService} from "../neon-workflow-asset-upload-service.mjs";

const actorId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const assetId="323e4567-e89b-42d3-a456-426614174000";
const sha256="a".repeat(64);
const name="source clip.mp4";
function fixture({write=true,read=true,registered=false}={}){
 const calls=[];
 const assets={
  async reserveUpload(input){calls.push(["reserve",input]);return{assetId:input.assetId,objectPath:input.objectPath,expiresAt:"2026-12-03T22:00:00.000Z",replayed:false};},
  async completeUpload(input){calls.push(["complete",input]);return{assetId:input.assetId,replayed:false,state:"ready"};},
  async cancelUpload(input){calls.push(["cancel",input]);return{assetId:input.assetId,cancelled:!registered,objectPath:actorId+"/"+projectId+"/"+assetId+"/source_clip.mp4",state:registered?"completed":"cancelled"};},
  async get(input){calls.push(["get",input]);return registered?{id:assetId,ownerId:actorId,projectId,objectPath:actorId+"/"+projectId+"/"+assetId+"/source_clip.mp4",
   mediaType:"video/mp4",byteSize:12,sha256,state:"ready"}:null;},
  async quarantine(input){calls.push(["quarantine",input]);return true;}
 };
 const storage={
  async createSignedUploadUrl(path,type,ttl,metadata){calls.push(["put-url",path,type,ttl,metadata]);return "https://private-storage.example/"+path+"?signature=secret";},
  async createSignedUrl(path,ttl){calls.push(["get-url",path,ttl]);return "https://private-storage.example/"+path+"?signature=secret";},
  async verifyObject(path,options){calls.push(["verify",path,options]);return{path};},
  async remove(path){calls.push(["remove",path]);return true;}
 };
 const service=createNeonWorkflowAssetUploadService({assets,storage,
  authorizeProjectWrite:async input=>{calls.push(["write-auth",input]);return write;},
  authorizeProjectRead:async input=>{calls.push(["read-auth",input]);return read;},
  uuid:()=>assetId
 });
 return{service,calls,assets,storage};
}

test("authorizes project write and issues a short-lived content-type-bound private PUT URL",async()=>{
 const f=fixture();
 const result=await f.service.beginUpload({actorId,projectId,originalName:name,mediaType:"video/mp4",byteSize:12,metadata:{source:"editor"}});
 assert.equal(result.assetId,assetId);
 assert.equal(result.method,"PUT");
 assert.equal(result.objectPath,actorId+"/"+projectId+"/"+assetId+"/source_clip.mp4");
 assert.equal(result.headers["content-type"],"video/mp4");
 assert.equal(result.headers["if-none-match"],"*");
 assert.equal(result.headers["x-amz-meta-owner-id"],actorId);
 assert.equal(result.headers["x-amz-meta-project-id"],projectId);
 assert.equal(result.headers["x-amz-meta-asset-id"],assetId);
 assert.equal(result.headers["x-amz-meta-expected-size"],"12");
 assert.deepEqual(f.calls[2][4],{ownerId:actorId,projectId,assetId,expectedSize:12});
 assert.equal(result.expiresInSeconds,300);
 assert.equal(result.expiresAt,"2026-12-03T22:00:00.000Z");
 assert.match(result.uploadUrl,/^https:\/\/private-storage/);
 assert.deepEqual(f.calls[0],["write-auth",{actorId,projectId}]);
 assert.equal(f.calls[1][0],"reserve");
 assert.equal(f.calls[2][0],"put-url");
 assert.equal(f.calls.some(x=>x[0]==="complete"),false);
});

test("finalizes only after the repository verifies stored bytes and registers tenant-scoped metadata",async()=>{
 const f=fixture();
 const result=await f.service.completeUpload({actorId,projectId,assetId,originalName:name,mediaType:"video/mp4",byteSize:12,sha256,metadata:{source:"editor"}});
 assert.deepEqual(result,{assetId,replayed:false,state:"ready"});
 assert.deepEqual(f.calls[1],["verify",actorId+"/"+projectId+"/"+assetId+"/source_clip.mp4",{expectedSize:12,expectedSha256:sha256,contentType:"video/mp4",expectedMetadata:{ownerId:actorId,projectId,assetId,expectedSize:12}}]);
 assert.deepEqual(f.calls[2],["complete",{assetId,ownerId:actorId,projectId,
  objectPath:actorId+"/"+projectId+"/"+assetId+"/source_clip.mp4",mediaType:"video/mp4",byteSize:12,
  sha256,originalName:name}]);
});

test("does not register or retain an uploaded object with mismatched bytes",async()=>{
 const f=fixture();
 f.storage.verifyObject=async()=>{throw Object.assign(new Error("bad digest"),{code:"NEON_OBJECT_SHA256_MISMATCH"});};
 f.assets.cancelUpload=async()=>({assetId,cancelled:true,objectPath:actorId+"/"+projectId+"/"+assetId+"/source_clip.mp4"});
 f.storage.remove=async path=>{f.calls.push(["remove",path]);};
 await assert.rejects(f.service.completeUpload({actorId,projectId,assetId,originalName:name,mediaType:"video/mp4",byteSize:12,sha256}),
  error=>error.code==="WORKFLOW_ASSET_INTEGRITY_FAILED");
 assert.equal(f.calls.some(x=>x[0]==="remove"),true);
 assert.equal(f.calls.some(x=>x[0]==="complete"),false);
});
test("issues a short-lived download URL only after project read authorization and exact tenant lookup",async()=>{
 const f=fixture({registered:true});
 const result=await f.service.getDownloadUrl({actorId,projectId,assetId});
 assert.equal(result.assetId,assetId);
 assert.match(result.downloadUrl,/^https:\/\/private-storage/);
 assert.equal(result.expiresInSeconds,300);
 assert.equal(result.sha256,sha256);
 assert.deepEqual(f.calls[1],["get",{assetId,ownerId:actorId,projectId}]);
});

test("aborts an abandoned upload only within the authorized owner/project namespace",async()=>{
 const f=fixture();
 assert.deepEqual(await f.service.abortUpload({actorId,projectId,assetId}),{assetId,removed:true,cleanupPending:false,state:"cancelled"});
 assert.deepEqual(f.calls[1],["cancel",{assetId,ownerId:actorId,projectId}]);
 assert.deepEqual(f.calls[2],["remove",actorId+"/"+projectId+"/"+assetId+"/source_clip.mp4"]);
});

test("refuses to remove a completed asset during upload cancellation",async()=>{
 const f=fixture({registered:true});
 assert.deepEqual(await f.service.abortUpload({actorId,projectId,assetId}),{assetId,removed:false,cleanupPending:false,state:"completed"});
 assert.equal(f.calls.some(x=>x[0]==="remove"),false);
});

test("denies unauthorized upload, completion, download and abort without storage or database access",async()=>{
 const f=fixture({write:false,read:false});
 await assert.rejects(f.service.beginUpload({actorId,projectId,originalName:name,mediaType:"video/mp4",byteSize:12}),e=>e.code==="WORKFLOW_ASSET_PROJECT_FORBIDDEN");
 await assert.rejects(f.service.completeUpload({actorId,projectId,assetId,originalName:name,mediaType:"video/mp4",byteSize:12,sha256}),e=>e.code==="WORKFLOW_ASSET_PROJECT_FORBIDDEN");
 await assert.rejects(f.service.getDownloadUrl({actorId,projectId,assetId}),e=>e.code==="WORKFLOW_ASSET_PROJECT_FORBIDDEN");
 await assert.rejects(f.service.abortUpload({actorId,projectId,assetId,originalName:name}),e=>e.code==="WORKFLOW_ASSET_PROJECT_FORBIDDEN");
 assert.equal(f.calls.some(x=>["reserve","complete","cancel","get","put-url","get-url","remove"].includes(x[0])),false);
});

test("rejects invalid ids, unsafe file metadata, oversized uploads and unsupported MIME types",async()=>{
 const f=fixture();
 await assert.rejects(f.service.beginUpload({actorId:"not-a-uuid",projectId,originalName:name,mediaType:"video/mp4",byteSize:12}),e=>e.code==="WORKFLOW_ASSET_ID_INVALID");
 await assert.rejects(f.service.beginUpload({actorId,projectId,originalName:"..",mediaType:"video/mp4",byteSize:12}),e=>e.code==="WORKFLOW_ASSET_NAME_INVALID");
 await assert.rejects(f.service.beginUpload({actorId,projectId,originalName:name,mediaType:"application/x-msdownload",byteSize:12}),e=>e.code==="WORKFLOW_ASSET_MEDIA_TYPE_INVALID");
 await assert.rejects(f.service.beginUpload({actorId,projectId,originalName:name,mediaType:"video/mp4",byteSize:262144001}),e=>e.code==="WORKFLOW_ASSET_SIZE_INVALID");
 await assert.rejects(f.service.completeUpload({actorId,projectId,assetId,originalName:name,mediaType:"video/mp4",byteSize:12,sha256:"invalid"}),e=>e.code==="WORKFLOW_ASSET_CHECKSUM_INVALID");
});

test("fails closed when signed upload URL or download URL is not HTTPS",async()=>{
 const f=fixture();
 f.service;
 const broken=createNeonWorkflowAssetUploadService({
  assets:{reserveUpload:async input=>({assetId:input.assetId,objectPath:input.objectPath,expiresAt:"2026-12-03T22:00:00.000Z",replayed:false}),completeUpload:async()=>({assetId,replayed:false}),cancelUpload:async()=>({assetId,cancelled:true,objectPath:"x",state:"cancelled"}),get:async()=>({objectPath:"x",mediaType:"video/mp4",byteSize:12})},
  storage:{createSignedUploadUrl:async()=>"http://unsafe",createSignedUrl:async()=>"http://unsafe",verifyObject:async()=>{},remove:async()=>{}},
  authorizeProjectWrite:async()=>true,authorizeProjectRead:async()=>true,uuid:()=>assetId
 });
 await assert.rejects(broken.beginUpload({actorId,projectId,originalName:name,mediaType:"video/mp4",byteSize:12}),e=>e.code==="WORKFLOW_ASSET_UPLOAD_URL_INVALID");
 await assert.rejects(broken.getDownloadUrl({actorId,projectId,assetId}),e=>e.code==="WORKFLOW_ASSET_DOWNLOAD_URL_INVALID");
});

test("retries private object cleanup after cancellation when the first storage delete fails",async()=>{
 const f=fixture();
 let cancellationCalls=0,removeCalls=0;
 f.assets.cancelUpload=async()=>({
  assetId,cancelled:cancellationCalls++===0,
  objectPath:actorId+"/"+projectId+"/"+assetId+"/source_clip.mp4",state:"cancelled"
 });
 f.storage.remove=async()=>{removeCalls++;if(removeCalls===1)throw new Error("temporary storage outage");return true;};
 const first=await f.service.abortUpload({actorId,projectId,assetId});
 assert.deepEqual(first,{assetId,removed:false,cleanupPending:true,state:"cancelled"});
 const second=await f.service.abortUpload({actorId,projectId,assetId});
 assert.deepEqual(second,{assetId,removed:true,cleanupPending:false,state:"cancelled"});
 assert.equal(cancellationCalls,2);
 assert.equal(removeCalls,2);
});

test("never retries deletion for a completed reservation or an unsafe cancellation path",async()=>{
 const f=fixture({registered:true});
 f.assets.cancelUpload=async()=>({assetId,cancelled:false,objectPath:"/outside/object",state:"completed"});
 const result=await f.service.abortUpload({actorId,projectId,assetId});
 assert.deepEqual(result,{assetId,removed:false,cleanupPending:false,state:"completed"});
 assert.equal(f.calls.some(call=>call[0]==="remove"),false);
});
