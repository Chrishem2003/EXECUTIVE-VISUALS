import test from "node:test";
import assert from "node:assert/strict";
import {createNeonVideoTransformationWorker} from "../neon-video-transformation-worker.mjs";

const owner="11111111-1111-4111-8111-111111111111";
const project="22222222-2222-4222-8222-222222222222";
const jobId="33333333-3333-4333-8333-333333333333";
const lease="44444444-4444-4444-8444-444444444444";
const outputId="55555555-5555-4555-8555-555555555555";
const taskId="66666666-6666-4666-8666-666666666666";
const env={NEON_STAGING_RUNTIME_ENABLED:"true",NEON_STAGING_PROJECT_ID:"staging-project",
 NEON_STAGING_BRANCH_NAME:"staging",NEON_STAGING_ENDPOINT_ID:"ep-test",
 NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED:"true",CLOUD_VIDEO_WORKER_ENABLED:"true",
 VIDEO_GATEWAY_ENABLED:"true",VIDEO_GATEWAY_ALLOW_REMOTE:"true"};
function fixture(overrides={}){
 const calls=[];
 const job={id:jobId,owner_id:owner,project_id:project,job_type:"video.transform",lease_owner:"worker-a",lease_token:lease,
 input:{planId:"77777777-7777-4777-8777-777777777777",adapterId:"test",preflightQuote:{verified:true,adapterId:"test",model:"test-model",estimatedCostMicros:100,currency:"USD",requestHash:"a".repeat(64),expiresAt:"2099-01-01T00:00:00.000Z",evidenceId:"quote-evidence"}}};
 const queue={
  claim:async(_worker,_lease,types)=>{calls.push(["claim",types]);return job;},
  renew:async()=>true,assertLease:async()=>true,
  finish:async(...args)=>{calls.push(["finish",...args]);return true;},
  defer:async(...args)=>{calls.push(["defer",...args]);return true;},
  quarantine:async(...args)=>{calls.push(["quarantine",...args]);return true;},
  recover:async()=>0
 };
 const plan={id:job.input.planId,ownerId:owner,projectId:project,sourceAssetId:"88888888-8888-4888-8888-888888888888",
  operation:"object_replace",prompt:"Replace the red car with a blue electric car",targetDescription:"Blue electric car",
  durationSeconds:5,referenceAssetIds:[],preservation:["camera_motion","timing","composition","source_audio"],
  rightsConfirmed:true,subjectConsentConfirmed:false,requestHash:"a".repeat(64),status:"approved",
  approval:{approvedAt:"2026-12-01",adapterId:"test",estimatedCostMicros:100,approvedBudgetMicros:200,currency:"USD"}};
 const tasks={reserveSubmission:async()=>({id:taskId,state:"succeeded",outputAssetId:outputId,
  actualCostMicros:100,currency:"USD",costEvidenceId:"cost-evidence",qaEvidenceId:"qa-evidence"}),
  markSubmitting:async()=>true,markSubmitted:async()=>true,markSubmissionUnknown:async()=>true,
  markProcessing:async()=>true,markFailed:async()=>true,markSucceeded:async()=>true,
  get:async()=>({providerSubmittedAt:"2026-12-01T00:00:00.000Z"})};
 const adapter={provider:"test-provider",model:"test-model",capabilities:{operations:["object_replace"],preserves:["timing","camera_motion","composition","source_audio"],maxDurationSeconds:30,maxReferenceImages:4},
  submit:async()=>({taskId:"provider-task",submittedAt:"2026-12-01T00:00:00.000Z"}),poll:async({taskId}={})=>({taskId,provider:"test-provider",model:"test-model",status:"SUCCEEDED"}),download:async({taskId}={})=>({providerTaskId:taskId,provider:"test-provider",model:"test-model",bytes:"video"})};
 const deps={queue,plans:{get:async()=>plan,assertLease:async()=>true},tasks,
  mediaIO:{prepareInput:async()=>({sourceAsset:{id:"88888888-8888-4888-8888-888888888888",ownerId:owner,projectId:project,media_type:"video/mp4",mediaType:"video/mp4",sha256:"a".repeat(64),byteSize:6,objectPath:project+"/88888888-8888-4888-8888-888888888888/original.mp4",privateObjectVerified:true},sourceVideo:{buffer:Buffer.from("source")},sourceMetadata:{durationSeconds:5,frameRate:24}}),
   publish:async()=>({id:outputId,ownerId:owner,projectId:project,private:true})},
  visualQa:{inspect:async()=>({passed:true,evidenceId:"qa-evidence"})},
  adapters:{test:adapter},resolveActualCost:async()=>({actualCostMicros:100,currency:"USD",evidenceId:"cost-evidence"}),
  settleCustomerCredits:async()=>({settled:true,ledgerEntryId:"credit-ledger-1"}),
  authorizeJob:async()=>true,authorizeSubmit:async()=>true,workerId:"worker-a",env,
  setIntervalImpl:(fn)=>({fn,unref(){}}),clearIntervalImpl:()=>{},onEvent:()=>{},...overrides};
 return {worker:createNeonVideoTransformationWorker(deps),calls,deps,job};
}
test("claims only video.transform jobs and finalizes private output after idempotent customer settlement",async()=>{
 const {worker,calls}=fixture();const result=await worker.runCycle();
 assert.equal(result.finished,true);assert.equal(result.status,"succeeded");
 assert.deepEqual(calls[0],["claim",["video.transform"]]);
 const final=calls.find(x=>x[0]==="finish");assert.equal(final[3],"succeeded");
 assert.equal(final[4].outputAssetId,outputId);assert.equal(final[4].customerCreditLedgerEntryId,"credit-ledger-1");
});
test("quarantines ambiguous provider submissions and never retries the paid request",async()=>{
 const {worker,calls,deps}=fixture();
 deps.tasks.reserveSubmission=async()=>({id:taskId,state:"reserved"});
 deps.adapters.test.submit=async()=>{const e=new Error("ambiguous");e.code="VIDEO_GATEWAY_SUBMISSION_UNKNOWN";throw e;};
 const result=await worker.runCycle();assert.equal(result.status,"blocked");
 assert.equal(calls.some(x=>x[0]==="quarantine"),true);assert.equal(calls.some(x=>x[0]==="defer"),false);
});
test("defers recoverable polling interruptions without losing the durable task",async()=>{
 const {worker,calls,deps}=fixture();
 deps.tasks.reserveSubmission=async()=>({id:taskId,state:"submitted",providerTaskId:"provider-task",providerSubmittedAt:"2026-12-01T00:00:00.000Z"});
 deps.adapters.test.poll=async()=>{const e=new Error("temporary");e.code="VIDEO_GATEWAY_UNAVAILABLE";e.retryable=true;throw e;};
 const result=await worker.runCycle();assert.equal(result.status,"queued");
 assert.equal(calls.some(x=>x[0]==="defer"),true);assert.equal(calls.some(x=>x[0]==="finish"),false);
});
test("does not finalize when customer-credit settlement lacks a durable ledger receipt",async()=>{
 const {worker,calls,deps}=fixture();
 deps.settleCustomerCredits=async()=>({settled:false});
 const activeWorker=createNeonVideoTransformationWorker(deps);
 const result=await activeWorker.runCycle();assert.equal(result.status,"queued");
 assert.equal(calls.some(x=>x[0]==="defer"),true);
});
test("refuses to execute when owner/project authorization fails",async()=>{
 const {calls,deps}=fixture();deps.authorizeJob=async()=>false;
 const activeWorker=createNeonVideoTransformationWorker(deps);
 const result=await activeWorker.runCycle();assert.equal(result.status,"blocked");
 assert.equal(calls.some(x=>x[0]==="quarantine"),true);
});
test("requires all explicit staging and remote execution gates",()=>{
 const {deps}=fixture();assert.throws(()=>createNeonVideoTransformationWorker({...deps,env:{...env,VIDEO_GATEWAY_ALLOW_REMOTE:"false"}}),/explicit staging, worker and remote-execution gates/);
});

test("executes a new approved transformation through authorized private media, provider, QA and cost steps",async()=>{
 const {worker,calls,deps}=fixture();
 const authorized=[],authorizedSubmit=[];
 deps.authorizeJob=async context=>{authorized.push(context);return true;};
 deps.authorizeSubmit=async context=>{authorizedSubmit.push(context);return true;};
 deps.tasks={
  reserveSubmission:async()=>({id:taskId,state:"reserved"}),
  markSubmitting:async()=>true,markSubmitted:async()=>true,markSubmissionUnknown:async()=>true,
  markProcessing:async()=>true,markFailed:async()=>true,markSucceeded:async()=>true,
  get:async()=>({providerSubmittedAt:"2026-12-01T00:00:00.000Z"})
 };
 const activeWorker=createNeonVideoTransformationWorker(deps);
 const result=await activeWorker.runCycle();
 assert.equal(result.status,"succeeded");
 for(const operation of ["execute","prepare_private_input","poll","download","visual_qa","reconcile_actual_cost","publish_private_output","settle_customer_credits"]){
  const context=authorized.find(entry=>entry.operation===operation);
  assert.ok(context,"missing job authorization for "+operation);
  assert.equal(context.ownerId,owner);
  assert.equal(context.projectId,project);
  assert.equal(context.jobId,jobId);
  assert.equal(context.jobType,"video.transform");
  assert.equal(context.adapterId,"test","authorization must be bound to the selected adapter for "+operation);
 }
 assert.equal(authorizedSubmit.length,1);
 assert.equal(authorizedSubmit[0].operation,"submit");
 assert.equal(authorizedSubmit[0].ownerId,owner);
 assert.equal(authorizedSubmit[0].projectId,project);
 assert.equal(authorizedSubmit[0].jobId,jobId);
 assert.equal(authorizedSubmit[0].jobType,"video.transform");
 assert.equal(authorizedSubmit[0].adapterId,"test");
 assert.equal(calls.some(x=>x[0]==="finish"),true);
});


test("quarantines private temp-media cleanup failures without retrying or publishing",async()=>{
 const {worker,calls,deps}=fixture();
 let published=false,settled=false;
 deps.mediaIO.publish=async()=>{published=true;return{id:outputId,ownerId:owner,projectId:project,private:true};};
 deps.settleCustomerCredits=async()=>{settled=true;return{settled:true,ledgerEntryId:"credit-ledger"};};
 deps.tasks={
  reserveSubmission:async()=>({id:taskId,state:"reserved"}),
  markSubmitting:async()=>true,markSubmitted:async()=>true,markSubmissionUnknown:async()=>true,
  markProcessing:async()=>true,markFailed:async()=>true,markSucceeded:async()=>true,
  get:async()=>({providerSubmittedAt:"2026-12-01T00:00:00.000Z"})
 };
 deps.visualQa.inspect=async()=>{
  const error=Object.assign(new Error("private temp cleanup failed"),{code:"VIDEO_PRIVATE_TEMP_CLEANUP_FAILED",retryable:false});
  error.cleanupReceipt={version:"private-media-temp-cleanup-v1",directoryFingerprint:"c".repeat(64),attempted:true,completed:false,cleanupErrorCode:"EACCES",primaryErrorCode:"VIDEO_TRANSFORM_VISUAL_QA_FAILED"};
  throw error;
 };
 const result=await createNeonVideoTransformationWorker(deps).runCycle();
 assert.equal(result.status,"blocked");
 const quarantined=calls.find(call=>call[0]==="quarantine");
 assert.ok(quarantined);
 assert.equal(quarantined[4].code,"VIDEO_PRIVATE_TEMP_CLEANUP_FAILED");
 assert.match(quarantined[4].message,/private-media-cleanup=c{64}/);
 assert.equal(calls.some(call=>call[0]==="defer"),false);
 assert.equal(calls.some(call=>call[0]==="finish"&&call[3]==="succeeded"),false);
 assert.equal(published,false);
 assert.equal(settled,false);
});


test("blocks provider submission when the independent submit authorization denies access",async()=>{
 const {calls,deps}=fixture();
 let providerCalls=0;
 deps.tasks={reserveSubmission:async()=>({id:taskId,state:"reserved"}),markSubmitting:async()=>true,
  markSubmitted:async()=>true,markSubmissionUnknown:async()=>true,markProcessing:async()=>true,
  markFailed:async()=>true,markSucceeded:async()=>true,get:async()=>({providerSubmittedAt:"2026-12-01T00:00:00.000Z"})};
 deps.authorizeJob=async()=>true;
 deps.authorizeSubmit=async context=>context.operation==="submit"?false:true;
 deps.adapters.test.submit=async()=>{providerCalls++;return{taskId:"provider-task",submittedAt:"2026-12-01T00:00:00.000Z"};};
 const result=await createNeonVideoTransformationWorker(deps).runCycle();
 assert.equal(result.status,"blocked");
 assert.equal(providerCalls,0,"provider must not be called after submit authorization denial");
 assert.equal(calls.some(call=>call[0]==="quarantine"),true);
 assert.equal(calls.some(call=>call[0]==="defer"),false);
});

test("rejects a collapsed job and provider-submit authorization callback",()=>{
 const {deps}=fixture();
 const authorize=async()=>true;
 assert.throws(()=>createNeonVideoTransformationWorker({...deps,authorizeJob:authorize,authorizeSubmit:authorize}),/distinct job and provider-submit authorization callbacks/);
});


test("binds every provider and settlement authorization to the selected adapter and fails closed on revocation",async()=>{
 const cases=[
  {operation:"poll",blocked:"poll"},
  {operation:"download",blocked:"download"},
  {operation:"visual_qa",blocked:"visualQa"},
  {operation:"reconcile_actual_cost",blocked:"cost"},
  {operation:"publish_private_output",blocked:"publish"},
  {operation:"settle_customer_credits",blocked:"settle"}
 ];
 for(const scenario of cases){
  const {calls,deps}=fixture();
  const counters={submit:0,poll:0,download:0,visualQa:0,cost:0,publish:0,settle:0};
  deps.authorizeJob=async context=>{
   assert.equal(context.ownerId,owner);
   assert.equal(context.projectId,project);
   assert.equal(context.jobId,jobId);
   assert.equal(context.adapterId,"test");
   return context.operation!==scenario.operation;
  };
  deps.tasks={
   reserveSubmission:async()=>({id:taskId,state:"reserved"}),
   markSubmitting:async()=>true,markSubmitted:async()=>true,markSubmissionUnknown:async()=>true,
   markProcessing:async()=>true,markFailed:async()=>true,markSucceeded:async()=>true,
   get:async()=>({providerSubmittedAt:"2026-12-01T00:00:00.000Z"})
  };
  deps.adapters.test.submit=async()=>{counters.submit++;return{taskId:"provider-task",submittedAt:"2026-12-01T00:00:00.000Z"};};
  deps.adapters.test.poll=async()=>{counters.poll++;return{status:"SUCCEEDED"};};
  deps.adapters.test.download=async()=>{counters.download++;return{bytes:"video"};};
  deps.visualQa.inspect=async()=>{counters.visualQa++;return{passed:true,evidenceId:"qa-evidence"};};
  deps.resolveActualCost=async()=>{counters.cost++;return{actualCostMicros:100,currency:"USD",evidenceId:"cost-evidence"};};
  deps.mediaIO.publish=async()=>{counters.publish++;return{id:outputId,ownerId:owner,projectId:project,private:true};};
  deps.settleCustomerCredits=async()=>{counters.settle++;return{settled:true,ledgerEntryId:"credit-ledger"};};
  const result=await createNeonVideoTransformationWorker(deps).runCycle();
  assert.equal(result.status,"blocked","authorization revocation must block "+scenario.operation);
  assert.equal(calls.some(call=>call[0]==="quarantine"),true,"authorization revocation must quarantine "+scenario.operation);
  assert.equal(counters[scenario.blocked],0,"denied operation must not execute: "+scenario.operation);
  const order=["poll","download","visualQa","cost","publish","settle"];
  const deniedIndex=order.indexOf(scenario.blocked);
  for(let i=deniedIndex+1;i<order.length;i++)
   assert.equal(counters[order[i]],0,"downstream operation "+order[i]+" must not execute after "+scenario.operation+" denial");
 }
});

test("rejects a transformation job whose selected adapter is absent from the authorized registry",async()=>{
 const {calls,deps,job}=fixture();
 let providerCalls=0;
 job.input.adapterId="unregistered";
 deps.adapters.test.submit=async()=>{providerCalls++;return{taskId:"provider-task",submittedAt:"2026-12-01T00:00:00.000Z"};};
 const result=await createNeonVideoTransformationWorker(deps).runCycle();
 assert.equal(result.status,"blocked");
 assert.equal(providerCalls,0);
 assert.equal(calls.some(call=>call[0]==="quarantine"),true);
});
