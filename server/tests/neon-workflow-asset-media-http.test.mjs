import test from "node:test";
import assert from "node:assert/strict";
import {handleNeonWorkflowAssetMediaHttp} from "../neon-workflow-asset-media-http.mjs";

const actorId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const sourceAssetId="323e4567-e89b-42d3-a456-426614174000";
const jobId="423e4567-e89b-42d3-a456-426614174000";
function fixture(){
 const calls=[];
 return{calls,service:{
  async list(input){calls.push(["list",input]);return{projectId,jobs:[{id:jobId,state:"pending"}]};},
  async enqueue(input){calls.push(["enqueue",input]);return{id:jobId,state:"pending",jobType:input.jobType,replayed:false};},
  async cancel(input){calls.push(["cancel",input]);return{jobId,cancelled:true,projectId};}
 }};
}

test("lists jobs by authorized project and bounded limit",async()=>{
 const f=fixture();
 const result=await handleNeonWorkflowAssetMediaHttp({service:f.service,method:"GET",path:"/api/cloud/workflow-assets/media-jobs",actorId,query:{projectId,limit:"25"}});
 assert.equal(result.status,200);
 assert.deepEqual(f.calls[0],["list",{actorId,projectId,limit:25}]);
});

test("enqueues a media job through the source asset route",async()=>{
 const f=fixture();
 const result=await handleNeonWorkflowAssetMediaHttp({service:f.service,method:"POST",path:"/api/cloud/workflow-assets/"+sourceAssetId+"/media-jobs",actorId,
  body:{projectId,jobType:"media.thumbnail",input:{width:640},idempotencyKey:"thumb-v1"}});
 assert.equal(result.status,202);
 assert.deepEqual(f.calls[0],["enqueue",{actorId,projectId,sourceAssetId,jobType:"media.thumbnail",input:{width:640},idempotencyKey:"thumb-v1"}]);
});

test("cancels a queued or leased media job through the project service",async()=>{
 const f=fixture();
 const result=await handleNeonWorkflowAssetMediaHttp({service:f.service,method:"POST",path:"/api/cloud/workflow-assets/media-jobs/"+jobId+"/cancel",actorId,body:{projectId}});
 assert.equal(result.body.cancelled,true);
 assert.deepEqual(f.calls[0],["cancel",{actorId,projectId,jobId}]);
});

test("maps queue limits and permission errors without exposing internals",async()=>{
 const service={async enqueue(){throw Object.assign(new Error("/tmp/tenant/file"),{code:"WORKFLOW_ASSET_MEDIA_QUEUE_LIMIT"});}};
 const result=await handleNeonWorkflowAssetMediaHttp({service,method:"POST",path:"/api/cloud/workflow-assets/"+sourceAssetId+"/media-jobs",actorId,body:{projectId,jobType:"media.proxy",idempotencyKey:"proxy"}});
 assert.equal(result.status,429);
 assert.equal(result.body.error.message,"Your project already has the maximum number of active media jobs.");
 assert.equal(JSON.stringify(result).includes("/tmp/tenant"),false);
});

test("fails closed when media service is absent and rejects unknown routes",async()=>{
 assert.equal((await handleNeonWorkflowAssetMediaHttp({method:"GET",path:"/api/cloud/workflow-assets/media-jobs"})).status,503);
 const f=fixture();
 assert.equal((await handleNeonWorkflowAssetMediaHttp({service:f.service,method:"GET",path:"/api/cloud/workflow-assets/media-jobs/extra"})).status,404);
});
