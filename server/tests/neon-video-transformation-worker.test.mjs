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
 input:{planId:"77777777-7777-4777-8777-777777777777",adapterId:"test",preflightQuote:{verified:true,adapterId:"test",model:"test-model",estimatedCostMicros:100,currency:"USD",requestHash:"a".repeat(64),expiresAt:"2099-01-01T00:00:00.000Z",evidenceId:"quote-evidence"},customerCreditQuote:{credits:100,creditsPerUsd:100,policyVersion:"neon-customer-credit-v1"}}};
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
  actualCostMicros:100,currency:"USD",costEvidenceId:"cost-evidence",qaEvidenceId:"qa-evidence",
  providerTaskId:"provider-task",provider:"test-provider",model:"test-model"}),
  beginSubmission:async(_id,args)=>({attemptId:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",usageTag:"evjob:"+jobId,state:"dispatching",replayed:false}),
  recordProviderReceipt:async(_id,args)=>({receiptId:"cccccccc-cccc-4ccc-8ccc-cccccccccccc",usageTag:"evjob:"+jobId,replayed:false,conflict:false}),
  markSubmissionReceiptUnknown:async()=>true,markSubmissionReceiptRejected:async()=>true,
  markSubmitting:async()=>true,markSubmitted:async()=>true,markSubmissionUnknown:async()=>true,
  markProcessing:async()=>true,markFailed:async()=>true,markSucceeded:async()=>true};
 const adapter={provider:"test-provider",model:"test-model",capabilities:{operations:["object_replace"],preserves:["timing","camera_motion","composition","source_audio"],maxDurationSeconds:30,maxReferenceImages:4},
  submit:async()=>({taskId:"provider-task"}),poll:async()=>({status:"SUCCEEDED"}),download:async()=>({bytes:"video",privateObjects:[{assetId:outputId}]})};
 const deps={queue,plans:{get:async()=>plan,assertLease:async()=>true},tasks,
  mediaIO:{prepareInput:async()=>({sourceAsset:{id:"88888888-8888-4888-8888-888888888888",ownerId:owner,projectId:project,media_type:"video/mp4"}}),
   publish:async()=>({id:outputId,ownerId:owner,projectId:project,private:true}),
   discardUnpublished:async args=>{calls.push(["discard",args.reason]);return{deleted:true,storageRemoved:true,cleanupPending:false};}},
  visualQa:{inspect:async()=>({passed:true,evidenceId:"qa-evidence"})},
  adapters:{test:adapter},resolveActualCost:async()=>({actualCostMicros:100,currency:"USD",evidenceId:"cost-evidence"}),
  reserveCustomerCredits:async()=>({reserved:true}),
  recordTerminalCost:async args=>{calls.push(["record-terminal-cost",args]);return{recorded:true,costReceiptId:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",actualCostMicros:args.actualCostMicros,budgetOverrunMicros:0,replayed:false};},
  settleCustomerCredits:async()=>({settled:true,settlementId:"99999999-9999-4999-8999-999999999999",ledgerEntryId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}),
  releaseCustomerCredits:async()=>({released:false}),
  authorizeJob:async()=>true,authorizeSubmit:async()=>true,workerId:"worker-a",env,
  setIntervalImpl:(fn)=>({fn,unref(){}}),clearIntervalImpl:()=>{},onEvent:()=>{},...overrides};
 return {worker:createNeonVideoTransformationWorker(deps),calls,deps,job};
}
test("claims only video.transform jobs and finalizes private output after idempotent customer settlement",async()=>{
 const {worker,calls}=fixture();const result=await worker.runCycle();
 assert.equal(result.finished,true);assert.equal(result.status,"succeeded");
 assert.deepEqual(calls[0],["claim",["video.transform"]]);
 const final=calls.find(x=>x[0]==="finish");assert.equal(final[3],"succeeded");
 assert.equal(final[4].outputAssetId,outputId);assert.equal(final[4].customerCreditSettlementId,"99999999-9999-4999-8999-999999999999");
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
 deps.tasks.reserveSubmission=async()=>({id:taskId,state:"submitted",providerTaskId:"provider-task"});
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

test("records failed provider task cost and releases customer credits only for verified zero-cost receipts",async()=>{
 const {calls,deps}=fixture();
 deps.tasks.reserveSubmission=async()=>({id:taskId,state:"reserved"});
 deps.adapters.test.poll=async()=>({id:"provider-task",taskId:"provider-task",status:"FAILED",provider:"test-provider",model:"test-model",
  cost:{credits:0},createdAt:"2026-12-01T10:00:00.000Z"});
 deps.resolveActualCost=async()=>({actualCostMicros:0,currency:"USD",evidenceId:"zero-cost-evidence"});
 let released=false;
 deps.releaseCustomerCredits=async()=>{released=true;return{released:true,releaseId:"cccccccc-cccc-4ccc-8ccc-cccccccccccc"};};
 const activeWorker=createNeonVideoTransformationWorker(deps);
 const result=await activeWorker.runCycle();
 assert.equal(result.status,"failed");
 const recorded=calls.find(x=>x[0]==="record-terminal-cost");
 assert.ok(recorded);
 assert.equal(recorded[1].providerStatus,"failed");
 assert.equal(recorded[1].actualCostMicros,0);
 assert.equal(released,true);
});

test("quarantines non-zero failed provider costs while preserving the customer-credit hold",async()=>{
 const {calls,deps}=fixture();
 deps.tasks.reserveSubmission=async()=>({id:taskId,state:"reserved"});
 deps.adapters.test.poll=async()=>({id:"provider-task",taskId:"provider-task",status:"FAILED",provider:"test-provider",model:"test-model",
  cost:{credits:56},createdAt:"2026-12-01T10:00:00.000Z"});
 deps.resolveActualCost=async()=>({actualCostMicros:560000,currency:"USD",evidenceId:"nonzero-cost-evidence"});
 let releaseAttempted=false;
 deps.releaseCustomerCredits=async()=>{releaseAttempted=true;return{released:false};};
 const activeWorker=createNeonVideoTransformationWorker(deps);
 const result=await activeWorker.runCycle();
 assert.equal(result.status,"blocked");
 assert.equal(result.reason,"VIDEO_TRANSFORM_CUSTOMER_RESOLUTION_REQUIRED");
 assert.equal(calls.some(x=>x[0]==="record-terminal-cost"),true);
 assert.equal(releaseAttempted,true);
});

test("revalidates the approved plan immediately before provider submission",async()=>{
 const {calls,deps}=fixture();
 deps.tasks.reserveSubmission=async()=>({id:taskId,state:"reserved"});
 const originalGet=deps.plans.get;
 let reads=0,providerSubmissions=0;
 deps.plans.get=async(...args)=>{
  const current=await originalGet(...args);
  reads++;
  return reads===1?current:{...current,status:"revoked"};
 };
 deps.adapters.test.submit=async()=>{providerSubmissions++;return{taskId:"must-not-submit"};};
 const result=await createNeonVideoTransformationWorker(deps).runCycle();
 assert.equal(result.status,"blocked");
 assert.equal(result.reason,"TRANSFORMATION_APPROVAL_INVALID");
 assert.equal(reads,2,"plan must be re-read after the executor's initial plan load");
 assert.equal(providerSubmissions,0,"revoked approval must stop the paid provider request");
 assert.equal(calls.some(call=>call[0]==="quarantine"),true);
});

test("binds provider-submit authorization to the current plan and request hash",async()=>{
 const {deps}=fixture();
 deps.tasks.reserveSubmission=async()=>({id:taskId,state:"reserved"});
 let submitAuthorization=null;
 deps.authorizeSubmit=async context=>{submitAuthorization=context;return true;};
 const result=await createNeonVideoTransformationWorker(deps).runCycle();
 assert.equal(result.status,"succeeded");
 assert.equal(submitAuthorization.planId,"77777777-7777-4777-8777-777777777777");
 assert.equal(submitAuthorization.requestHash,"a".repeat(64));
 assert.equal(submitAuthorization.jobId,jobId);
 assert.equal(submitAuthorization.operation,"submit");
});

test("refuses to reuse the job authorization callback for provider submission",()=>{
 const {deps}=fixture();
 deps.authorizeSubmit=deps.authorizeJob;
 assert.throws(()=>createNeonVideoTransformationWorker(deps),/distinct owner\/project job and provider-submit authorization callbacks/);
});

test("requires all explicit staging and remote execution gates",()=>{
 const {deps}=fixture();assert.throws(()=>createNeonVideoTransformationWorker({...deps,env:{...env,VIDEO_GATEWAY_ALLOW_REMOTE:"false"}}),/explicit staging, worker and remote-execution gates/);
});

test("executes a new approved transformation through authorized private media, provider, QA and cost steps",async()=>{
 const {worker,calls,deps}=fixture();
 const authorized=[],submissionAuthorized=[];
 deps.authorizeJob=async context=>{authorized.push(context.operation);return true;};
 deps.authorizeSubmit=async context=>{submissionAuthorized.push({...context});return true;};
 deps.tasks={
  reserveSubmission:async()=>({id:taskId,state:"reserved"}),
  beginSubmission:async()=>({attemptId:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",usageTag:"evjob:"+jobId,state:"dispatching",replayed:false}),
  recordProviderReceipt:async()=>({receiptId:"cccccccc-cccc-4ccc-8ccc-cccccccccccc",usageTag:"evjob:"+jobId,replayed:false,conflict:false}),
  markSubmissionReceiptUnknown:async()=>true,markSubmissionReceiptRejected:async()=>true,
  markSubmitting:async()=>true,markSubmitted:async()=>true,markSubmissionUnknown:async()=>true,
  markProcessing:async()=>true,markFailed:async()=>true,markSucceeded:async()=>true
 };
 const activeWorker=createNeonVideoTransformationWorker(deps);
 const result=await activeWorker.runCycle();
 assert.equal(result.status,"succeeded");
 for(const operation of ["execute","prepare_private_input","submit","poll","download","visual_qa","reconcile_actual_cost","publish_private_output","reserve_customer_credits","settle_customer_credits"])
  assert.equal(authorized.includes(operation),true,"missing authorization for "+operation);
 assert.equal(submissionAuthorized.length,1,"missing separate submission authorization");
 assert.equal(submissionAuthorized[0].operation,"submit");
 assert.equal(submissionAuthorized[0].adapterId,"test");
 assert.equal(submissionAuthorized[0].jobId,jobId,"submission authorization must bind the exact durable job");
 assert.equal(calls.some(x=>x[0]==="finish"),true);
});


test("authorizes and lease-fences unpublished private output cleanup after visual QA failure",async()=>{
 const {worker,calls,deps}=fixture();
 deps.tasks.reserveSubmission=async()=>({id:taskId,state:"reserved"});
 const operations=[];
 deps.authorizeJob=async context=>{operations.push(context.operation);return true;};
 deps.visualQa.inspect=async()=>({passed:false,evidenceId:"qa-failed"});
 const activeWorker=createNeonVideoTransformationWorker(deps);
 const result=await activeWorker.runCycle();
 assert.equal(result.status,"blocked");
 assert.equal(calls.some(call=>Array.isArray(call)&&call[0]==="discard"&&call[1]==="qa_failed"),true);
 assert.equal(operations.includes("discard_unpublished_private_output"),true);
 assert.equal(operations.includes("visual_qa"),true);
});

test("quarantines output cleanup when storage deletion has no durable receipt",async()=>{
 const {worker,calls,deps}=fixture();
 deps.tasks.reserveSubmission=async()=>({id:taskId,state:"reserved"});
 deps.visualQa.inspect=async()=>({passed:false,evidenceId:"qa-failed"});
 deps.mediaIO.discardUnpublished=async()=>({deleted:false,storageRemoved:false,cleanupPending:false});
 const result=await worker.runCycle();
 assert.equal(result.status,"blocked");
 assert.equal(result.reason,"VIDEO_TRANSFORM_OUTPUT_CLEANUP_FAILED");
 assert.equal(calls.some(call=>Array.isArray(call)&&call[0]==="finish"&&call[3]==="succeeded"),false);
});

test("accepts a durable private-storage cleanup-outbox receipt after visual QA failure",async()=>{
 const {calls,deps}=fixture();
 deps.tasks.reserveSubmission=async()=>({id:taskId,state:"reserved"});
 deps.visualQa.inspect=async()=>({passed:false,evidenceId:"qa-failed"});
 deps.mediaIO.discardUnpublished=async args=>{
  calls.push(["cleanup-outbox",args.reason]);
  return{assetId:outputId,deleted:true,storageRemoved:false,cleanupPending:true};
 };
 const result=await createNeonVideoTransformationWorker(deps).runCycle();
 assert.equal(result.status,"blocked");
 assert.equal(result.reason,"VIDEO_TRANSFORM_VISUAL_QA_FAILED");
 assert.equal(calls.some(call=>call[0]==="cleanup-outbox"&&call[1]==="qa_failed"),true);
 assert.equal(calls.some(call=>call[0]==="finish"&&call[3]==="succeeded"),false);
 assert.equal(calls.some(call=>call[0]==="quarantine"),true);
});

test("rejects cleanup-outbox receipts that are not bound to the exact tombstoned output asset",async()=>{
 for(const receipt of [
  {deleted:true,storageRemoved:false,cleanupPending:true},
  {assetId:"77777777-7777-4777-8777-777777777777",deleted:true,storageRemoved:false,cleanupPending:true},
  {assetId:outputId,deleted:false,storageRemoved:false,cleanupPending:true},
  {assetId:outputId,deleted:true,storageRemoved:false,cleanupPending:false}
 ]){
  const {deps}=fixture();
  deps.tasks.reserveSubmission=async()=>({id:taskId,state:"reserved"});
  deps.visualQa.inspect=async()=>({passed:false,evidenceId:"qa-failed"});
  deps.mediaIO.discardUnpublished=async()=>receipt;
  const result=await createNeonVideoTransformationWorker(deps).runCycle();
  assert.equal(result.status,"blocked");
  assert.equal(result.reason,"VIDEO_TRANSFORM_OUTPUT_CLEANUP_FAILED");
 }
});

test("accepts immediate cleanup only when the exact output asset is confirmed removed",async()=>{
 const {deps}=fixture();
 deps.tasks.reserveSubmission=async()=>({id:taskId,state:"reserved"});
 deps.visualQa.inspect=async()=>({passed:false,evidenceId:"qa-failed"});
 deps.mediaIO.discardUnpublished=async()=>({assetId:outputId,deleted:true,storageRemoved:true,cleanupPending:false});
 const result=await createNeonVideoTransformationWorker(deps).runCycle();
 assert.equal(result.status,"blocked");
 assert.equal(result.reason,"VIDEO_TRANSFORM_VISUAL_QA_FAILED");
});