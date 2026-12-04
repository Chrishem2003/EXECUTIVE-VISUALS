import test from "node:test";
import assert from "node:assert/strict";
import { createCloudVideoGenerationExecutor } from "../cloud-video-generation-executor.mjs";

const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const jobId="323e4567-e89b-42d3-a456-426614174000";
const leaseToken="423e4567-e89b-42d3-a456-426614174000";
const approvalId="523e4567-e89b-42d3-a456-426614174000";
const taskId="623e4567-e89b-42d3-a456-426614174000";
const fixedNow="2026-12-04T14:00:00.000Z";
const freshPricing={sourceUrl:"https://provider.example/pricing",observedAt:"2026-12-04T13:00:00.000Z",expiresAt:"2026-12-05T13:00:00.000Z"};
const baseJob={id:jobId,owner_id:ownerId,project_id:projectId,job_type:"video.generate.shot",lease_owner:"video-worker-1",lease_token:leaseToken,input:{approvalId,shotIndex:0}};
function fixture({pricing=freshPricing,lease=true,now=()=>fixedNow}={}){
 const calls=[];
 const shot={id:"shot-1",provider:"runway",model:"gen4.5",prompt:"A cinematic sunrise",durationSeconds:5,aspectRatio:"16:9",resolution:"720p",estimatedCostMicros:1000000,estimatedCost:{currency:"USD",amount:1,pricing}};
 const approval={id:approvalId,ownerId,projectId,status:"approved_pending_submission",currency:"USD",budgetCeilingMicros:2000000,requestHash:"a".repeat(64),shots:[shot]};
 const tasks={
  async reserveSubmission(input){calls.push(["reserve",input]);return{id:"task-ledger-1",state:"reserved"};},
  async markSubmitting(id){calls.push(["submitting",id]);},
  async markSubmitted(id,input){calls.push(["submitted",id,input]);},
  async markSubmissionUnknown(id,input){calls.push(["unknown",id,input]);},
  async markProcessing(id,input){calls.push(["processing",id,input]);},
  async markFailed(id,input){calls.push(["failed",id,input]);},
  async markSucceeded(id,input){calls.push(["succeeded",id,input]);},
  async markCancellationRequested(){calls.push(["cancel-requested"]);},
  async markCancelled(){calls.push(["cancelled"]);}
 };
 const executor=createCloudVideoGenerationExecutor({
  approvals:{async get(id,scope){calls.push(["approval",id,scope]);return approval;}},
  tasks,
  mediaIO:{async publish(input){calls.push(["publish",input.metadata]);return{id:"asset-1"};}},
  submitTask:async input=>{calls.push(["provider-submit",input.model]);return{taskId};},
  getTask:async input=>{calls.push(["provider-poll",input.taskId]);return{status:"SUCCEEDED",outputUrl:"https://cdn.example.test/output.mp4"};},
  downloadOutput:async()=>{const bytes=Buffer.alloc(16);bytes.write("ftyp",4,"ascii");return bytes;},
  now
 });
 return{calls,execute:args=>executor({job:baseJob,assertLease:async()=>lease,...args})};
}
test("video executor receives and verifies the queue lease before any database or provider side effect",async()=>{
 const f=fixture({lease:false});
 await assert.rejects(f.execute(),error=>error.code==="CLOUD_WORKER_LEASE_LOST");
 assert.equal(f.calls.length,0);
});
test("video executor fails closed when the worker omits its live lease verifier",async()=>{
 const f=fixture();
 await assert.rejects(f.execute({assertLease:undefined}),error=>error.code==="CLOUD_WORKER_LEASE_LOST");
 assert.equal(f.calls.length,0);
});
test("video executor refuses an expired approved price and releases the reserved task without a provider call",async()=>{
 const f=fixture({pricing:{...freshPricing,expiresAt:"2026-12-04T13:59:59.000Z"}});
 await assert.rejects(f.execute(),error=>error.code==="VIDEO_APPROVED_PRICE_EXPIRED");
 assert.ok(f.calls.some(x=>x[0]==="reserve"));
 assert.ok(f.calls.some(x=>x[0]==="failed"&&x[2].code==="VIDEO_APPROVED_PRICE_EXPIRED"));
 assert.equal(f.calls.some(x=>x[0]==="provider-submit"),false);
});
test("video executor rejects future-dated pricing evidence before submission",async()=>{
 const f=fixture({pricing:{...freshPricing,observedAt:"2026-12-04T14:00:01.000Z"}});
 await assert.rejects(f.execute(),error=>error.code==="VIDEO_APPROVED_PRICE_EXPIRED");
 assert.equal(f.calls.some(x=>x[0]==="provider-submit"),false);
});
test("video executor checks the quote and lease then submits once when the approved price is current",async()=>{
 const f=fixture();
 const result=await f.execute();
 assert.equal(result.providerTaskId,taskId);
 assert.equal(result.outputAsset.id,"asset-1");
 assert.equal(f.calls.filter(x=>x[0]==="provider-submit").length,1);
 assert.ok(f.calls.findIndex(x=>x[0]==="submitting")<f.calls.findIndex(x=>x[0]==="provider-submit"));
 assert.ok(f.calls.some(x=>x[0]==="succeeded"));
});
test("video executor rejects unsafe pricing source URLs even when timestamps are current",async()=>{
 const f=fixture({pricing:{...freshPricing,sourceUrl:"https://user:secret@provider.example/pricing"}});
 await assert.rejects(f.execute(),error=>error.code==="VIDEO_APPROVED_PRICE_INVALID");
 assert.equal(f.calls.some(x=>x[0]==="provider-submit"),false);
});
