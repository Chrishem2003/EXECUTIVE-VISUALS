import test from "node:test";
import assert from "node:assert/strict";
import { handleNeonWorkflowAssetUploadHttp } from "../neon-workflow-asset-upload-http.mjs";

const actorId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const assetId="323e4567-e89b-42d3-a456-426614174000";
function service(){
 const calls=[];
 return{calls,api:{
  async beginUpload(input){calls.push(["begin",input]);return{assetId,uploadUrl:"https://storage.example/upload",method:"PUT"};},
  async completeUpload(input){calls.push(["complete",input]);return{assetId,state:"ready",replayed:false};},
  async getDownloadUrl(input){calls.push(["download",input]);return{assetId,downloadUrl:"https://storage.example/download",expiresInSeconds:300};},
  async abortUpload(input){calls.push(["abort",input]);return{assetId,removed:true};}
 }};
}
test("begins a private workflow asset upload through the durable registry",async()=>{
 const f=service();
 const result=await handleNeonWorkflowAssetUploadHttp({service:f.api,method:"POST",path:"/api/workflow-assets/uploads",actorId,body:{projectId,originalName:"source.mp4",mediaType:"video/mp4",byteSize:1024}});
 assert.equal(result.status,201);assert.equal(result.body.backend,"neon-postgres");assert.equal(f.calls[0][1].projectId,projectId);
});
test("completes, downloads and aborts workflow asset uploads with project scope",async()=>{
 const f=service();
 assert.equal((await handleNeonWorkflowAssetUploadHttp({service:f.api,method:"POST",path:"/api/workflow-assets/"+assetId+"/complete",actorId,body:{projectId,originalName:"source.mp4",mediaType:"video/mp4",byteSize:1024,sha256:"a".repeat(64)}})).status,200);
 assert.equal((await handleNeonWorkflowAssetUploadHttp({service:f.api,method:"GET",path:"/api/workflow-assets/"+assetId+"/download",actorId,query:{projectId}})).status,200);
 assert.equal((await handleNeonWorkflowAssetUploadHttp({service:f.api,method:"POST",path:"/api/workflow-assets/"+assetId+"/abort",actorId,body:{projectId}})).status,200);
 assert.deepEqual(f.calls.map(x=>x[0]),["complete","download","abort"]);
});
test("does not fall back to local assets when the Neon upload service is unavailable",async()=>{
 const result=await handleNeonWorkflowAssetUploadHttp({service:null,method:"POST",path:"/api/workflow-assets/uploads",actorId,body:{projectId}});
 assert.equal(result.status,503);assert.equal(result.body.error.code,"NEON_WORKFLOW_ASSET_UPLOAD_UNAVAILABLE");
});
test("rejects unauthenticated and malformed workflow asset requests",async()=>{
 assert.equal((await handleNeonWorkflowAssetUploadHttp({service:service().api,method:"GET",path:"/api/workflow-assets/"+assetId+"/download",actorId:"bad",query:{projectId}})).status,401);
 const f=service();
 assert.equal((await handleNeonWorkflowAssetUploadHttp({service:f.api,method:"POST",path:"/api/workflow-assets/bad/complete",actorId,body:{projectId}})).status,404);
 assert.equal(await handleNeonWorkflowAssetUploadHttp({service:f.api,method:"GET",path:"/api/workflows",actorId}),null);
});
