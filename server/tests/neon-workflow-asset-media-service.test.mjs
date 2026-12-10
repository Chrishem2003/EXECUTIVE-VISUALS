import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowAssetMediaService} from "../neon-workflow-asset-media-service.mjs";

const actorId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const sourceAssetId="323e4567-e89b-42d3-a456-426614174000";
const jobId="423e4567-e89b-42d3-a456-426614174000";
function fixture({read=true,write=true,source={id:sourceAssetId,ownerId:actorId,projectId,state:"ready"}}={}){
 const calls=[];
 const repository={
  async getAsset(input){calls.push(["asset",input]);return source;},
  async enqueueJob(input){calls.push(["enqueue",input]);return{id:jobId,state:"pending",jobType:input.jobType,replayed:false};},
  async listJobs(input){calls.push(["list",input]);return[{id:jobId,state:"pending"}];},
  async cancelJob(input){calls.push(["cancel",input]);return true;}
 };
 const service=createNeonWorkflowAssetMediaService({repository,
  authorizeProjectWrite:async input=>{calls.push(["write-auth",input]);return write;},
  authorizeProjectRead:async input=>{calls.push(["read-auth",input]);return read;}
 });
 return{service,calls};
}

test("enqueues a bounded local media operation only after project write authorization",async()=>{
 const f=fixture();
 const result=await f.service.enqueue({actorId,projectId,sourceAssetId,jobType:"media.thumbnail",input:{width:640,height:360},idempotencyKey:"thumbnail-v1"});
 assert.equal(result.id,jobId);
 assert.deepEqual(f.calls.slice(0,2),[["write-auth",{actorId,projectId}],["asset",{ownerId:actorId,projectId,assetId:sourceAssetId}]]);
 assert.equal(f.calls[2][0],"enqueue");
 assert.deepEqual(f.calls[2][1].input,{width:640,height:360});
});

test("rejects AI/provider-backed media operations and unsupported options before enqueue",async()=>{
 const f=fixture();
 await assert.rejects(f.service.enqueue({actorId,projectId,sourceAssetId,jobType:"media.video-ai-upscale",idempotencyKey:"ai"}),error=>error.code==="WORKFLOW_ASSET_MEDIA_OPERATION_UNSUPPORTED");
 await assert.rejects(f.service.enqueue({actorId,projectId,sourceAssetId,jobType:"media.thumbnail",input:{provider:"runway"},idempotencyKey:"bad"}),error=>error.code==="WORKFLOW_ASSET_MEDIA_INPUT_INVALID");
 assert.equal(f.calls.length,0);
});

test("requires an authorized ready source asset and project write access",async()=>{
 const f=fixture({write:false});
 await assert.rejects(f.service.enqueue({actorId,projectId,sourceAssetId,jobType:"media.probe",idempotencyKey:"probe"}),error=>error.code==="WORKFLOW_ASSET_PROJECT_FORBIDDEN");
 assert.equal(f.calls.length,1);
});


test("rejects malformed asset identifiers before authorization or repository access",async()=>{
 const f=fixture();
 await assert.rejects(f.service.enqueue({actorId,projectId,sourceAssetId:"not-a-uuid",jobType:"media.probe",idempotencyKey:"bad-id"}),error=>error.code==="WORKFLOW_ASSET_MEDIA_ID_INVALID");
 assert.equal(f.calls.length,0);
});

test("rejects a ready asset owned by a different user or project before enqueue",async()=>{
 const f=fixture({source:{id:sourceAssetId,ownerId:"523e4567-e89b-42d3-a456-426614174000",projectId,state:"ready"}});
 await assert.rejects(f.service.enqueue({actorId,projectId,sourceAssetId,jobType:"media.probe",idempotencyKey:"wrong-owner"}),error=>error.code==="WORKFLOW_ASSET_MEDIA_SOURCE_NOT_FOUND");
 assert.equal(f.calls.filter(item=>item[0]==="enqueue").length,0);
});

test("lists media jobs after project read authorization and cancels only through project write authorization",async()=>{
 const f=fixture();
 const listed=await f.service.list({actorId,projectId,limit:10});
 assert.equal(listed.jobs[0].id,jobId);
 const cancelled=await f.service.cancel({actorId,projectId,jobId});
 assert.equal(cancelled.cancelled,true);
 assert.ok(f.calls.some(x=>x[0]==="read-auth"));
 assert.ok(f.calls.some(x=>x[0]==="write-auth"));
});
