import test from "node:test";
import assert from "node:assert/strict";
import { createCloudVideoTransformationExecutor } from "../cloud-video-transformation-executor.mjs";

const owner="11111111-1111-4111-8111-111111111111";
const project="22222222-2222-4222-8222-222222222222";
const planId="33333333-3333-4333-8333-333333333333";
const sourceId="44444444-4444-4444-8444-444444444444";
const job={id:"55555555-5555-4555-8555-555555555555",owner_id:owner,project_id:project,
 lease_token:"66666666-6666-4666-8666-666666666666",lease_owner:"worker-1",
 input:{planId,adapterId:"test-adapter"}};

function fixture(overrides={}){
 const calls=[];
 const plan={id:planId,ownerId:owner,projectId:project,status:"approved",sourceAssetId:sourceId,
  operation:"object_replace",prompt:"Replace the red car with a blue electric car",targetDescription:"Blue electric car",
  durationSeconds:5,referenceAssetIds:[],preservation:["camera_motion","timing","composition","source_audio"],
  rightsConfirmed:true,subjectConsentConfirmed:false,requestHash:"a".repeat(64),
  approval:{approvedAt:"2026-12-01T00:00:00.000Z",adapterId:"test-adapter",capability:"test-model",
   estimatedCostMicros:100,budgetApprovedMicros:200,approvedBudgetMicros:200,currency:"USD"}};
 const task={id:"77777777-7777-4777-8777-777777777777",state:"reserved"};
 const submissionReceipts=[];
 const costCalls=[];
 const adapter={provider:"test-provider",model:"test-model",
  capabilities:{operations:["object_replace"],preserves:["camera_motion","timing","composition","source_audio"],maxDurationSeconds:30,maxReferenceImages:4,maxKeyframes:5},
  submit:async()=>{calls.push("submit");return {taskId:"provider-task-1",submittedAt:"2026-12-01T00:00:00.000Z"};},
  poll:async({taskId}={})=>{calls.push("poll");return {taskId,provider:"test-provider",model:"test-model",status:"SUCCEEDED"};},
  download:async({taskId}={})=>{calls.push("download");return {providerTaskId:taskId,provider:"test-provider",model:"test-model",bytes:Buffer.from("video")};}};
 const tasks={
  reserveSubmission:async()=>{calls.push("reserve");return task;},
  markSubmitting:async()=>{calls.push("submitting");return true;},
  markSubmitted:async(_id,details)=>{calls.push("submitted");submissionReceipts.push(details);task.providerSubmittedAt=details.providerSubmittedAt;return true;},
  get:async()=>({providerSubmittedAt:task.providerSubmittedAt}),
  markSubmissionUnknown:async()=>{calls.push("unknown");return true;},
  markProcessing:async()=>{calls.push("processing");return true;},
  markFailed:async(_id,details)=>{calls.push(["failed",details]);return true;},
  markSucceeded:async(_id,details)=>{calls.push(["succeeded",details]);return true;}
 };
 const dependencies={
  plans:{get:async()=>plan},tasks,
  mediaIO:{
   prepareInput:async()=>({sourceAsset:{id:sourceId,ownerId:owner,projectId:project,media_type:"video/mp4",mediaType:"video/mp4",sha256:"b".repeat(64),byteSize:6,objectPath:project+"/"+sourceId+"/original.mp4",privateObjectVerified:true},sourceVideo:{buffer:Buffer.from("source")},sourceMetadata:{durationSeconds:5,frameRate:24}}),
   publish:async()=>{calls.push("publish");return {id:"88888888-8888-4888-8888-888888888888",ownerId:owner,projectId:project,private:true};}
  },
  visualQa:{inspect:async()=>({passed:true,evidenceId:"qa-evidence-1"})},
  resolveActualCost:async details=>{costCalls.push(details);return {actualCostMicros:125,currency:"USD",evidenceId:"cost-evidence-1"};},
  adapters:{"test-adapter":adapter},assertLease:async()=>true,sleepImpl:async()=>{},pollIntervalMs:1000,maxPolls:2,
  ...overrides
 };
 return {execute:createCloudVideoTransformationExecutor(dependencies),calls,dependencies,plan,submissionReceipts,costCalls};
}

test("executes approved transformations with lease fencing, visual QA, exact cost and private publication",async()=>{
 const {execute,calls}=fixture();
 const result=await execute({job});
 assert.equal(result.outputAsset.id,"88888888-8888-4888-8888-888888888888");
 assert.equal(result.actualCostMicros,125);
 assert.equal(result.qaEvidenceId,"qa-evidence-1");
 assert.equal(calls.includes("submit"),true);
 assert.equal(calls.includes("publish"),true);
 assert.equal(calls.some(x=>Array.isArray(x)&&x[0]==="succeeded"),true);
});




test("persists the exact Runway submission receipt before polling and reuses it for actual-cost reconciliation",async()=>{
 const acceptedAt="2026-12-11T17:45:12.345Z";
 const {execute,dependencies,submissionReceipts,costCalls}=fixture();
 dependencies.adapters["test-adapter"].submit=async()=>({
  taskId:"provider-task-receipt",metadata:{submittedAt:acceptedAt}
 });
 let pollSawPersistedReceipt=false;
 dependencies.adapters["test-adapter"].poll=async({taskId}={})=>{
  pollSawPersistedReceipt=true;
  assert.equal(submissionReceipts[0]?.providerSubmittedAt,acceptedAt);
  return {taskId,provider:"test-provider",model:"test-model",status:"SUCCEEDED"};
 };
 await execute({job});
 assert.equal(pollSawPersistedReceipt,true);
 assert.equal(submissionReceipts.length,1);
 assert.equal(submissionReceipts[0].providerTaskId,"provider-task-receipt");
 assert.equal(submissionReceipts[0].providerSubmittedAt,acceptedAt);
 assert.equal(costCalls.length,1);
 assert.equal(costCalls[0].providerSubmittedAt,acceptedAt);
 assert.equal(costCalls[0].task.providerSubmittedAt,acceptedAt);
});

test("rejects provider poll receipts with mismatched task, provider or model before download",async()=>{
 const invalidReceipts=[
  {taskId:"other-task",provider:"test-provider",model:"test-model",status:"SUCCEEDED"},
  {taskId:"provider-task-1",provider:"other-provider",model:"test-model",status:"SUCCEEDED"},
  {taskId:"provider-task-1",provider:"test-provider",model:"other-model",status:"SUCCEEDED"}
 ];
 for(const receipt of invalidReceipts){
  const {execute,calls,dependencies}=fixture();
  dependencies.adapters["test-adapter"].poll=async()=>receipt;
  await assert.rejects(()=>execute({job}),{code:"VIDEO_TRANSFORM_PROVIDER_IDENTITY_MISMATCH"});
  assert.equal(calls.includes("download"),false);
  assert.equal(calls.includes("publish"),false);
 }
});

test("rejects mismatched private output receipts before QA or publication",async()=>{
 const {execute,calls,dependencies}=fixture();
 let qaCalls=0;
 dependencies.adapters["test-adapter"].download=async()=>({
  providerTaskId:"different-task",provider:"test-provider",model:"test-model",bytes:Buffer.from("video")
 });
 dependencies.visualQa.inspect=async()=>{qaCalls++;return{passed:true,evidenceId:"qa-evidence-1"};};
 await assert.rejects(()=>execute({job}),{code:"VIDEO_TRANSFORM_PROVIDER_IDENTITY_MISMATCH"});
 assert.equal(qaCalls,0);
 assert.equal(calls.includes("publish"),false);
});

test("holds provider acceptance for reconciliation when the submission timestamp is missing",async()=>{
 const {execute,calls,dependencies}=fixture();
 dependencies.adapters["test-adapter"].submit=async()=>{calls.push("submit");return{taskId:"provider-task-2"};};
 await assert.rejects(()=>execute({job}),{code:"VIDEO_GATEWAY_SUBMISSION_UNKNOWN"});
 assert.equal(calls.includes("unknown"),true);
 assert.equal(calls.includes("poll"),false);
 assert.equal(calls.includes("publish"),false);
});

test("does not publish when visual QA does not pass",async()=>{
 const {execute,calls,dependencies}=fixture();
 dependencies.visualQa.inspect=async()=>({passed:false,evidenceId:"qa-failed"});
 await assert.rejects(()=>execute({job}),{code:"VIDEO_TRANSFORM_VISUAL_QA_FAILED"});
 assert.equal(calls.includes("publish"),false);
});

test("does not publish when actual provider cost exceeds the approved budget",async()=>{
 const {execute,calls}=fixture({resolveActualCost:async()=>({actualCostMicros:201,currency:"USD",evidenceId:"cost-evidence-2"})});
 await assert.rejects(()=>execute({job}),{code:"VIDEO_TRANSFORM_BUDGET_EXCEEDED"});
 assert.equal(calls.includes("publish"),false);
});

test("holds ambiguous provider submissions for reconciliation instead of retrying",async()=>{
 const {execute,calls,dependencies}=fixture();
 dependencies.adapters["test-adapter"].submit=async()=>{const error=new Error("timeout");error.code="VIDEO_GATEWAY_TIMEOUT";throw error;};
 await assert.rejects(()=>execute({job}),{code:"VIDEO_GATEWAY_SUBMISSION_UNKNOWN"});
 assert.equal(calls.includes("unknown"),true);
 assert.equal(calls.includes("publish"),false);
});

test("rejects lost worker leases before any provider request",async()=>{
 const {execute,calls}=fixture({assertLease:async()=>false});
 await assert.rejects(()=>execute({job}),{code:"CLOUD_WORKER_LEASE_LOST"});
 assert.equal(calls.includes("submit"),false);
});

test("rejects an adapter that cannot preserve requested source properties",async()=>{
 const {execute,calls,dependencies}=fixture();
 dependencies.adapters["test-adapter"].capabilities.preserves=["timing"];
 await assert.rejects(()=>execute({job}),{code:"VIDEO_TRANSFORM_UNSUPPORTED_PRESERVATION"});
 assert.equal(calls.includes("submit"),false);
});

test("converts normalized keyframe positions to probed source timestamps before adapter submission",async()=>{
 const {execute,plan,dependencies}=fixture();
 plan.keyframes=[
  {assetId:"99999999-9999-4999-8999-999999999999",at:0},
  {assetId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",at:1}
 ];
 dependencies.mediaIO.prepareInput=async()=>({sourceAsset:{id:sourceId,ownerId:owner,projectId:project,media_type:"video/mp4",mediaType:"video/mp4",
  sha256:"b".repeat(64),byteSize:6,objectPath:project+"/"+sourceId+"/original.mp4",privateObjectVerified:true},
  sourceVideo:{buffer:Buffer.from("source")},sourceMetadata:{durationSeconds:8,frameRate:24},keyframes:[
   {assetId:"99999999-9999-4999-8999-999999999999",ownerId:owner,projectId:project,mediaType:"image/png",
    buffer:Buffer.from("frame0"),byteSize:6,sha256:"c".repeat(64),objectPath:project+"/99999999-9999-4999-8999-999999999999/original.png",
    privateObjectVerified:true,filename:"frame0.png",mimeType:"image/png",at:0},
   {assetId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",ownerId:owner,projectId:project,mediaType:"image/png",
    buffer:Buffer.from("frame1"),byteSize:6,sha256:"d".repeat(64),objectPath:project+"/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/original.png",
    privateObjectVerified:true,filename:"frame1.png",mimeType:"image/png",at:8}
  ]});
 let submittedRequest;
 dependencies.adapters["test-adapter"].submit=async({request})=>{submittedRequest=request;return{taskId:"provider-task-keyframes",submittedAt:"2026-12-01T00:00:00.000Z"};};
 const result=await execute({job});
 assert.equal(result.providerTaskId,"provider-task-keyframes");
 assert.deepEqual(submittedRequest.keyframes,[
  {assetId:"99999999-9999-4999-8999-999999999999",at:0},
  {assetId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",at:8}
 ]);
});
