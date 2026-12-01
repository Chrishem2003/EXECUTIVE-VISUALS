import test from "node:test";
import assert from "node:assert/strict";
import {createElevenLabsDubbingWebhookWorker} from "../elevenlabs-dubbing-webhook-worker.mjs";

const owner="123e4567-e89b-42d3-a456-426614174000",project="223e4567-e89b-42d3-a456-426614174000";
function fixture(eventType="dubbing_language_completed",overrides={}){
 const calls={claim:0,finish:[],complete:[],renewInbox:0,renewTask:[]};
 const event={id:"423e4567-e89b-42d3-a456-426614174000",claimToken:"523e4567-e89b-42d3-a456-426614174000",ownerId:owner,projectScopeId:project,eventType,providerProjectId:"proj_123456",providerLanguageId:"lang_123456",attemptCount:1};
 const repository={claim:async()=>{calls.claim++;return event;},renew:async()=>{calls.renewInbox++;return true;},finish:async input=>{calls.finish.push(input);}};
 const audioAdapter={provider:"elevenlabs",renewDubbingCompletion:async input=>{calls.renewTask.push(input);return true;},completeDubbing:async input=>{calls.complete.push(input);return {status:"completed",settled:true};},...overrides};
 return {worker:createElevenLabsDubbingWebhookWorker({workerId:"dubbing-worker-test",repository,audioAdapter}),calls,event,audioAdapter,repository};
}
test("language-completed webhook completes private ingestion and exact financial settlement",async()=>{
 const f=fixture();const result=await f.worker.runCycle();
 assert.equal(result.status,"processed");assert.equal(f.calls.complete.length,1);
 assert.equal(f.calls.complete[0].projectId,"proj_123456");assert.equal(f.calls.complete[0].languageId,"lang_123456");assert.equal(f.calls.complete[0].ownerId,owner);assert.equal(f.calls.complete[0].projectScopeId,project);assert.equal(f.calls.complete[0].workerId,"dubbing-worker-test");assert.equal(typeof f.calls.complete[0].onLease,"function");
 assert.equal(f.calls.finish[0].state,"processed");
});
test("language-failed webhook delegates provider-state confirmation to governed adapter",async()=>{
 const f=fixture("dubbing_language_failed");const result=await f.worker.runCycle();
 assert.equal(result.status,"processed");assert.equal(f.calls.complete.length,1);
});
test("project-ready webhook is acknowledged without starting an unapproved generation",async()=>{
 const f=fixture("dubbing_project_ready");const result=await f.worker.runCycle();
 assert.equal(result.status,"processed");assert.equal(f.calls.complete.length,0);assert.equal(f.calls.finish[0].state,"processed");
});
test("project-failed webhook is quarantined for project-wide financial reconciliation",async()=>{
 const f=fixture("dubbing_project_failed");const result=await f.worker.runCycle();
 assert.equal(result.status,"reconciliation_required");assert.equal(f.calls.complete.length,0);
 assert.equal(f.calls.finish[0].state,"reconciliation_required");
});
test("non-terminal provider state is retried with bounded backoff",async()=>{
 const f=fixture("dubbing_language_completed",{completeDubbing:async()=>({status:"processing"})});
 const result=await f.worker.runCycle();assert.equal(result.status,"queued");
 assert.equal(f.calls.finish[0].retrySeconds,30);
});
test("repeated processing failure moves the event to reconciliation instead of infinite retries",async()=>{
 const f=fixture("dubbing_language_completed",{completeDubbing:async()=>{throw Object.assign(new Error("temporary"),{code:"TEMPORARY"});}});
 f.event.attemptCount=6;
 const result=await f.worker.runCycle();assert.equal(result.status,"reconciliation_required");
});

test("worker stops processing when its durable inbox lease cannot be renewed",async()=>{
 const f=fixture("dubbing_language_completed");
 f.worker=createElevenLabsDubbingWebhookWorker({
  workerId:"dubbing-worker-test",leaseSeconds:15,heartbeatIntervalMs:1000,
  repository:{claim:async()=>f.event,renew:async()=>false,finish:async input=>f.calls.finish.push(input)},
  audioAdapter:{provider:"elevenlabs",renewDubbingCompletion:async()=>true,completeDubbing:async({onLease})=>{onLease({projectId:"proj_123456",languageId:"lang_123456",ownerId:owner,projectScopeId:project,workerId:"dubbing-worker-test",claimToken:"523e4567-e89b-42d3-a456-426614174000",leaseSeconds:15});return new Promise(resolve=>setTimeout(()=>resolve({status:"completed"}),1100));}}
 });
 const result=await f.worker.runCycle();
 assert.equal(result.status,"lease_lost");
 assert.equal(f.calls.finish.length,0);
});
test("worker requires durable lease repository and governed adapter",()=>{
 assert.throws(()=>createElevenLabsDubbingWebhookWorker({workerId:"x"}),/repository/i);
});

test("webhook worker delegates expired-lease recovery to atomic claim-time reclamation",async()=>{
 const f=fixture();
 assert.equal(await f.worker.recoverExpired(100),0);
});


test("worker renews both the inbox and underlying dubbing task lease",async()=>{
 const f=fixture("dubbing_language_completed",{
  completeDubbing:async({onLease})=>{
   onLease({projectId:"proj_123456",languageId:"lang_123456",ownerId:owner,projectScopeId:project,workerId:"dubbing-worker-test",claimToken:"523e4567-e89b-42d3-a456-426614174000",leaseSeconds:15});
   await new Promise(resolve=>setTimeout(resolve,1250));
   return {status:"completed",settled:true};
  }
 });
 f.worker=createElevenLabsDubbingWebhookWorker({workerId:"dubbing-worker-test",repository:{
  claim:async()=>f.event,renew:async()=>{f.calls.renewInbox++;return true;},finish:async input=>f.calls.finish.push(input)
 },audioAdapter:f.audioAdapter,leaseSeconds:15,heartbeatIntervalMs:1000});
 const result=await f.worker.runCycle();
 assert.equal(result.status,"processed");
 assert.ok(f.calls.renewInbox>=1);
 assert.ok(f.calls.renewTask.length>=1);
 assert.equal(f.calls.renewTask[0].claimToken,"523e4567-e89b-42d3-a456-426614174000");
});


test("worker stops and leaves the inbox unacknowledged when the task lease cannot be renewed",async()=>{
 const f=fixture("dubbing_language_completed",{
  completeDubbing:async({onLease,signal})=>{
   onLease({projectId:"proj_123456",languageId:"lang_123456",ownerId:owner,projectScopeId:project,workerId:"dubbing-worker-test",claimToken:"523e4567-e89b-42d3-a456-426614174000",leaseSeconds:15});
   return new Promise(resolve=>{
    const timer=setTimeout(()=>resolve({status:"completed"}),1500);
    signal.addEventListener("abort",()=>{clearTimeout(timer);resolve({status:"aborted"});},{once:true});
   });
  }
 });
 f.audioAdapter.renewDubbingCompletion=async()=>false;
 f.worker=createElevenLabsDubbingWebhookWorker({workerId:"dubbing-worker-test",repository:{
  claim:async()=>f.event,renew:async()=>true,finish:async input=>f.calls.finish.push(input)
 },audioAdapter:f.audioAdapter,leaseSeconds:15,heartbeatIntervalMs:1000});
 const result=await f.worker.runCycle();
 assert.equal(result.status,"lease_lost");
 assert.equal(f.calls.finish.length,0);
});
