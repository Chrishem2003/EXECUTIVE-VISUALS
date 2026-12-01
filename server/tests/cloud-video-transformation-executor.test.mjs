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
   estimatedCostMicros:100,budgetApprovedMicros:200,approvedBudgetMicros:200,currency:"USD",
   estimatedCustomerCredits:100,approvedCustomerCredits:200,customerCreditPolicyVersion:"neon-customer-credit-v1",customerCreditsPerUsd:100}};
 const task={id:"77777777-7777-4777-8777-777777777777",state:"reserved"};
 const adapter={provider:"test-provider",model:"test-model",
  capabilities:{operations:["object_replace"],preserves:["camera_motion","timing","composition","source_audio"],maxDurationSeconds:30,maxReferenceImages:4,maxKeyframes:5},
  submit:async()=>{calls.push("submit");return {taskId:"provider-task-1"};},
  poll:async()=>{calls.push("poll");return {status:"SUCCEEDED"};},
  download:async()=>{calls.push("download");return {bytes:Buffer.from("video")};}};
 const tasks={
  reserveSubmission:async()=>{calls.push("reserve");return task;},
  markSubmitting:async()=>{calls.push("submitting");return true;},
  markSubmitted:async()=>{calls.push("submitted");return true;},
  markSubmissionUnknown:async()=>{calls.push("unknown");return true;},
  markSubmissionRetryable:async(_id,details)=>{calls.push(["retryable",details]);return true;},
  markProcessing:async()=>{calls.push("processing");return true;},
  markFailed:async(_id,details)=>{calls.push(["failed",details]);return true;},
  markSucceeded:async(_id,details)=>{calls.push(["succeeded",details]);return true;}
 };
 const dependencies={
  plans:{get:async()=>plan},tasks,
  mediaIO:{
   prepareInput:async()=>({sourceAsset:{id:sourceId,ownerId:owner,projectId:project,media_type:"video/mp4",sha256:"b".repeat(64)}}),
   publish:async()=>{calls.push("publish");return {id:"88888888-8888-4888-8888-888888888888",ownerId:owner,projectId:project,private:true};}
  },
  visualQa:{inspect:async()=>({passed:true,evidenceId:"qa-evidence-1"})},
  resolveActualCost:async()=>({actualCostMicros:125,currency:"USD",evidenceId:"cost-evidence-1"}),
  reserveCustomerCredits:async()=>{calls.push("customer-credit-reserve");return{
   reserved:true,reservationId:"99999999-9999-4999-8999-999999999999",
   ledgerEntryId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"};},
  releaseCustomerCredits:async()=>{calls.push("customer-credit-release");return{
   released:true,ledgerEntryId:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"};},
  adapters:{"test-adapter":adapter},assertLease:async()=>true,sleepImpl:async()=>{},pollIntervalMs:1000,maxPolls:2,
  ...overrides
 };
 return {execute:createCloudVideoTransformationExecutor(dependencies),calls,dependencies,plan};
}

test("executes approved transformations with lease fencing, visual QA, exact cost and private publication",async()=>{
 const {execute,calls}=fixture();
 const result=await execute({job});
 assert.equal(result.outputAsset.id,"88888888-8888-4888-8888-888888888888");
 assert.equal(result.actualCostMicros,125);
 assert.equal(result.qaEvidenceId,"qa-evidence-1");
 assert.equal(calls.includes("submit"),true);
 assert.equal(calls.indexOf("customer-credit-reserve")<calls.indexOf("submit"),true);
 assert.equal(result.costEvidenceId,"cost-evidence-1");
 assert.equal(calls.includes("publish"),true);
 assert.equal(calls.some(x=>Array.isArray(x)&&x[0]==="succeeded"),true);
});


test("does not submit to the provider when approved customer credits cannot be reserved",async()=>{
 const {execute,calls,dependencies}=fixture({
  reserveCustomerCredits:async()=>{const error=new Error("BILLING_INSUFFICIENT_CREDITS");error.code="BILLING_INSUFFICIENT_CREDITS";throw error;}
 });
 await assert.rejects(()=>execute({job}),{code:"VIDEO_TRANSFORM_CUSTOMER_CREDITS_INSUFFICIENT"});
 assert.equal(calls.includes("submit"),false);
 assert.equal(calls.some(x=>Array.isArray(x)&&x[0]==="failed"&&x[1].code==="VIDEO_TRANSFORM_CUSTOMER_CREDITS_INSUFFICIENT"),true);
});



test("returns the task to reserved state only for documented retryable no-submission responses",async()=>{
 const {execute,calls,dependencies}=fixture();
 dependencies.adapters["test-adapter"].submit=async()=>{
  const error=new Error("rate limited");error.code="RUNWAY_RATE_LIMITED";error.retryable=true;error.definitiveNoSubmission=true;throw error;
 };
 await assert.rejects(()=>execute({job}),error=>error.code==="RUNWAY_RATE_LIMITED"&&error.retryable===true);
 assert.equal(calls.some(x=>Array.isArray(x)&&x[0]==="retryable"&&x[1].code==="RUNWAY_RATE_LIMITED"),true);
 assert.equal(calls.includes("customer-credit-release"),false);
});

test("releases reserved customer credits only when the provider proves no task was created",async()=>{
 const {execute,calls,dependencies}=fixture();
 dependencies.adapters["test-adapter"].submit=async()=>{
  const error=new Error("HTTP 400 rejected");error.code="RUNWAY_REQUEST_REJECTED";error.definitiveNoSubmission=true;throw error;
 };
 await assert.rejects(()=>execute({job}),{code:"VIDEO_TRANSFORM_PROVIDER_REJECTED"});
 assert.equal(calls.includes("customer-credit-reserve"),true);
 assert.equal(calls.includes("customer-credit-release"),true);
 assert.equal(calls.includes("submit"),false);
});

test("keeps reserved customer credits held when provider submission outcome is ambiguous",async()=>{
 const {execute,calls,dependencies}=fixture();
 dependencies.adapters["test-adapter"].submit=async()=>{
  const error=new Error("unknown");error.code="VIDEO_GATEWAY_SUBMISSION_UNKNOWN";throw error;
 };
 await assert.rejects(()=>execute({job}),{code:"VIDEO_GATEWAY_SUBMISSION_UNKNOWN"});
 assert.equal(calls.includes("customer-credit-release"),false);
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
 dependencies.mediaIO.prepareInput=async()=>({sourceAsset:{id:sourceId,ownerId:owner,projectId:project,media_type:"video/mp4"},
  sourceMetadata:{durationSeconds:8},keyframes:[
   {assetId:"99999999-9999-4999-8999-999999999999",ownerId:owner,projectId:project,mediaType:"image/png",buffer:Buffer.from("frame0"),filename:"frame0.png",mimeType:"image/png",at:0},
   {assetId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",ownerId:owner,projectId:project,mediaType:"image/png",buffer:Buffer.from("frame1"),filename:"frame1.png",mimeType:"image/png",at:8}
  ]});
 let submittedRequest;
 dependencies.adapters["test-adapter"].submit=async({request})=>{submittedRequest=request;return{taskId:"provider-task-keyframes"};};
 const result=await execute({job});
 assert.equal(result.providerTaskId,"provider-task-keyframes");
 assert.deepEqual(submittedRequest.keyframes,[
  {assetId:"99999999-9999-4999-8999-999999999999",at:0},
  {assetId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",at:8}
 ]);
});
