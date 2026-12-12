import test from "node:test";
import assert from "node:assert/strict";
import {handleNeonWorkflowAssetHttp} from "../neon-workflow-asset-http.mjs";

const actorId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const assetId="323e4567-e89b-42d3-a456-426614174000";
function service(){
 const calls=[];
 return {calls,uploads:{
  async listAssets(input){calls.push(["list",input]);return{projectId:input.projectId,assets:[{id:assetId,projectId:input.projectId,state:"ready"}]};},
  async beginUpload(input){calls.push(["begin",input]);return{assetId,method:"PUT",uploadUrl:"https://private.example/upload",objectPath:actorId+"/"+projectId+"/"+assetId+"/clip.mp4",expiresAt:"2026-12-03T22:00:00Z",headers:{"content-type":"video/mp4","if-none-match":"*"}};},
  async completeUpload(input){calls.push(["complete",input]);return{assetId,replayed:false,state:"ready"};},
  async abortUpload(input){calls.push(["cancel",input]);return{assetId,removed:true,cleanupPending:true,state:"cancelled"};},
  async getDownloadUrl(input){calls.push(["download",input]);return{assetId,downloadUrl:"https://private.example/download",expiresInSeconds:300};}
 }};
}

test("lists only through the authorized project-scoped service",async()=>{
 const f=service();
 const result=await handleNeonWorkflowAssetHttp({uploads:f.uploads,method:"GET",path:"/api/cloud/workflow-assets",
  actorId,query:{projectId,limit:"25"}});
 assert.equal(result.status,200);
 assert.deepEqual(f.calls,[["list",{actorId,projectId,limit:25}]]);
 assert.equal(result.body.backend,"neon-postgres");
});

test("reserves before returning a short-lived PUT capability and never exposes the internal object path",async()=>{
 const f=service();
 const result=await handleNeonWorkflowAssetHttp({uploads:f.uploads,method:"POST",path:"/api/cloud/workflow-assets/uploads",
  actorId,body:{projectId,originalName:"clip.mp4",mediaType:"video/mp4",byteSize:12}});
 assert.equal(result.status,201);
 assert.equal(result.body.assetId,assetId);
 assert.equal(result.body.uploadUrl,"https://private.example/upload");
 assert.equal("objectPath" in result.body,false);
 assert.deepEqual(f.calls[0],["begin",{actorId,projectId,originalName:"clip.mp4",mediaType:"video/mp4",byteSize:12,metadata:undefined}]);
});

test("completes an uploaded asset using the authenticated actor and path asset ID",async()=>{
 const f=service();
 const result=await handleNeonWorkflowAssetHttp({uploads:f.uploads,method:"POST",
  path:"/api/cloud/workflow-assets/"+assetId+"/complete",actorId,
  body:{projectId,originalName:"clip.mp4",mediaType:"video/mp4",byteSize:12,sha256:"a".repeat(64)}});
 assert.equal(result.status,200);
 assert.deepEqual(f.calls[0],["complete",{actorId,projectId,assetId,originalName:"clip.mp4",mediaType:"video/mp4",byteSize:12,sha256:"a".repeat(64)}]);
});

test("cancels through the durable cleanup-aware service",async()=>{
 const f=service();
 const result=await handleNeonWorkflowAssetHttp({uploads:f.uploads,method:"POST",
  path:"/api/cloud/workflow-assets/"+assetId+"/cancel",actorId,body:{projectId}});
 assert.equal(result.body.cleanupPending,true);
 assert.deepEqual(f.calls[0],["cancel",{actorId,projectId,assetId}]);
});

test("issues private download URLs only through the read-authorized service",async()=>{
 const f=service();
 const result=await handleNeonWorkflowAssetHttp({uploads:f.uploads,method:"POST",
  path:"/api/cloud/workflow-assets/"+assetId+"/download-url",actorId,body:{projectId}});
 assert.equal(result.body.downloadUrl,"https://private.example/download");
 assert.deepEqual(f.calls[0],["download",{actorId,projectId,assetId}]);
});

test("rejects unknown routes, wrong methods and malformed JSON bodies",async()=>{
 const f=service();
 assert.equal((await handleNeonWorkflowAssetHttp({uploads:f.uploads,method:"GET",path:"/api/cloud/workflow-assets/uploads",actorId})).status,404);
 assert.equal((await handleNeonWorkflowAssetHttp({uploads:f.uploads,method:"GET",path:"/api/cloud/workflow-assets/"+assetId+"/cancel",actorId,body:{projectId}})).status,405);
 assert.equal((await handleNeonWorkflowAssetHttp({uploads:f.uploads,method:"POST",path:"/api/cloud/workflow-assets/uploads",actorId,body:null})).status,400);
 assert.equal(f.calls.length,0);
});

test("maps project, readiness, storage and validation errors without leaking internals",async()=>{
 const uploads={async beginUpload(){throw Object.assign(new Error("SQL secret and object path"),{code:"WORKFLOW_ASSET_UPLOAD_NOT_READY"});}};
 const result=await handleNeonWorkflowAssetHttp({uploads,method:"POST",path:"/api/cloud/workflow-assets/uploads",actorId,body:{projectId}});
 assert.equal(result.status,503);
 assert.equal(result.body.error.message,"Private asset uploads are not ready.");
 assert.equal(JSON.stringify(result).includes("SQL secret"),false);
});

test("fails closed when durable Neon asset service is absent",async()=>{
 const result=await handleNeonWorkflowAssetHttp({method:"GET",path:"/api/cloud/workflow-assets",actorId});
 assert.equal(result.status,503);
 assert.equal(result.body.error.code,"NEON_WORKFLOW_ASSET_API_UNAVAILABLE");
});

test("maps invalid project identity to a client error before repository access",async()=>{
 const uploads={async listAssets({projectId}){if(projectId!=="not-a-uuid")throw new Error("must not be called");throw Object.assign(new Error("invalid project id"),{code:"WORKFLOW_ASSET_ID_INVALID"});}};
 const result=await handleNeonWorkflowAssetHttp({uploads,method:"GET",path:"/api/cloud/workflow-assets",actorId,query:{projectId:"not-a-uuid"}});
 assert.equal(result.status,400);
 assert.equal(result.body.error.code,"WORKFLOW_ASSET_ID_INVALID");
});
