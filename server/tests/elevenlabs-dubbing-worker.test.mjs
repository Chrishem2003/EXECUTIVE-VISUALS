import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
 createElevenLabsDubbingWebhookHandler,
 createElevenLabsDubbingWorker,
 handleElevenLabsDubbingWebhookRequest,
 verifyElevenLabsWebhook
} from "../elevenlabs-dubbing-worker.mjs";
import { startElevenLabsDubbingWorker } from "../elevenlabs-dubbing-worker-supervisor.mjs";
import { createElevenLabsDubbingRuntime } from "../elevenlabs-dubbing-runtime.mjs";

const secret="test-webhook-secret-at-least-16";
const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectScopeId="423e4567-e89b-42d3-a456-426614174000";
const providerProjectId="proj_123456";
const languageId="lang_123456";
const nowSeconds=1_800_000_000;
function signed(type="dubbing_language_completed",data={project_id:providerProjectId,language_id:languageId},timestamp=nowSeconds){
 const rawBody=Buffer.from(JSON.stringify({type,event_timestamp:timestamp,data}));
 const t=String(timestamp),v0=createHmac("sha256",secret).update(t+".").update(rawBody).digest("hex");
 return {rawBody,signature:"t="+t+",v0="+v0};
}
function eventRepository(){
 const events=[],processed=[],retried=[],projectStates=[],taskStates=[],reconciled=[];
 let next=null;
 return {
  events,processed,retried,projectStates,taskStates,reconciled,
  enqueueDubbingWebhookEvent:async input=>{
   if(events.some(event=>event.eventKey===input.eventKey))return {inserted:false};
   events.push({...input,id:"event-"+events.length});return {inserted:true};
  },
  claimDubbingWebhookEvent:async()=>next,
  assertDubbingWebhookEventLease:async()=>true,
  renewDubbingWebhookEventLease:async()=>true,
  setNext:event=>{next=event;},
  finishDubbingWebhookEvent:async input=>processed.push(input),
  retryDubbingWebhookEvent:async input=>retried.push(input),
  findDubbingTaskByProviderIds:async()=>({provider:"elevenlabs",ownerId,projectScopeId}),
  markDubbingProjectState:async input=>{projectStates.push(input);return 1;},
  markDubbingTaskState:async input=>taskStates.push(input),
  claimDubbingReconciliationBatch:async()=>[],
  finishDubbingReconciliationTask:async input=>reconciled.push(input)
 };
}

test("verifies ElevenLabs HMAC signatures over the exact raw request body",()=>{
 const signedEvent=signed();
 const result=verifyElevenLabsWebhook({...signedEvent,secret,nowSeconds});
 assert.equal(result.type,"dubbing_language_completed");
 assert.equal(result.projectId,providerProjectId);
 assert.equal(result.languageId,languageId);
 assert.match(result.rawBodySha256,/^[a-f0-9]{64}$/);
});
test("rejects missing, stale, malformed and tampered webhook signatures",()=>{
 const valid=signed();
 assert.throws(()=>verifyElevenLabsWebhook({...valid,secret:"",nowSeconds}),{code:"ELEVENLABS_WEBHOOK_SECRET_MISSING"});
 assert.throws(()=>verifyElevenLabsWebhook({...valid,secret,signature:"",nowSeconds}),{code:"ELEVENLABS_WEBHOOK_SIGNATURE_INVALID"});
 assert.throws(()=>verifyElevenLabsWebhook({...valid,secret,nowSeconds:nowSeconds+1801}),{code:"ELEVENLABS_WEBHOOK_SIGNATURE_STALE"});
 const changed=Buffer.from(valid.rawBody);changed[changed.length-2]^=1;
 assert.throws(()=>verifyElevenLabsWebhook({rawBody:changed,signature:valid.signature,secret,nowSeconds}),{code:"ELEVENLABS_WEBHOOK_SIGNATURE_INVALID"});
});
test("rejects unsupported event types, malformed identifiers and oversized bodies",()=>{
 const invalid=signed("post_call_transcription");
 assert.throws(()=>verifyElevenLabsWebhook({...invalid,secret,nowSeconds}),{code:"ELEVENLABS_WEBHOOK_EVENT_INVALID"});
 const badId=signed("dubbing_language_completed",{project_id:"../bad",language_id:languageId});
 assert.throws(()=>verifyElevenLabsWebhook({...badId,secret,nowSeconds}),{code:"ELEVENLABS_WEBHOOK_EVENT_INVALID"});
 assert.throws(()=>verifyElevenLabsWebhook({rawBody:Buffer.alloc(256*1024+1),signature:"",secret,nowSeconds}),{code:"ELEVENLABS_WEBHOOK_BODY_INVALID"});
});
test("webhook ingress durably enqueues only minimal event data and deduplicates exact retries",async()=>{
 const repository=eventRepository();
 const handler=createElevenLabsDubbingWebhookHandler({secret,repository,nowSeconds:()=>nowSeconds});
 const input=signed();
 const first=await handler.handle(input),duplicate=await handler.handle(input);
 assert.equal(first.status,"queued");assert.equal(duplicate.status,"duplicate");
 assert.equal(repository.events.length,1);
 assert.equal(repository.events[0].providerProjectId,providerProjectId);
 assert.equal(repository.events[0].providerLanguageId,languageId);
 assert.equal("outputs" in repository.events[0],false);
});
test("webhook ingress fails closed when durable persistence does not acknowledge the event",async()=>{
 const handler=createElevenLabsDubbingWebhookHandler({secret,repository:{enqueueDubbingWebhookEvent:async()=>null},nowSeconds:()=>nowSeconds});
 await assert.rejects(()=>handler.handle(signed()),{code:"ELEVENLABS_WEBHOOK_PERSISTENCE_FAILED",status:503});
});
test("worker uses the authoritative completion adapter and acknowledges a completed language event",async()=>{
 const repository=eventRepository();
 repository.setNext({id:"event-1",lease_token:"lease-1",event_key:"a".repeat(64),event_type:"dubbing_language_completed",provider_project_id:providerProjectId,provider_language_id:languageId});
 const calls=[];
 const audioAdapter={provider:"elevenlabs",completeDubbing:async input=>{calls.push(input);return {status:"completed",settled:true,assetId:"private-asset"};},getDubbingStatus:async()=>({status:"completed",outputsAvailable:true})};
 const worker=createElevenLabsDubbingWorker({workerId:"dubbing-worker-1",repository,audioAdapter});
 const result=await worker.runEventCycle();
 assert.equal(result.status,"processed");
 assert.deepEqual(calls[0],{projectId:providerProjectId,languageId,ownerId,projectScopeId});
 assert.equal(repository.processed.length,1);
});
test("worker records project readiness without trusting arbitrary provider output URLs",async()=>{
 const repository=eventRepository();
 repository.setNext({id:"event-2",lease_token:"lease-1",event_key:"b".repeat(64),event_type:"dubbing_project_ready",provider_project_id:providerProjectId,provider_language_id:null});
 const worker=createElevenLabsDubbingWorker({workerId:"dubbing-worker-1",repository,audioAdapter:{provider:"elevenlabs",completeDubbing:async()=>({status:"completed",settled:true}),getDubbingStatus:async()=>({})}});
 const result=await worker.runEventCycle();
 assert.equal(result.status,"processed");
 assert.equal(repository.projectStates[0].state,"ready");
});
test("provider project failure is recorded for every matching language submission without automatic refund",async()=>{
 const repository=eventRepository();
 repository.setNext({id:"event-project-failed",lease_token:"lease-1",event_key:"f".repeat(64),event_type:"dubbing_project_failed",provider_project_id:providerProjectId,provider_language_id:null});
 const worker=createElevenLabsDubbingWorker({workerId:"dubbing-worker-1",repository,audioAdapter:{provider:"elevenlabs",completeDubbing:async()=>({}),getDubbingStatus:async()=>({})}});
 const result=await worker.runEventCycle();
 assert.equal(result.status,"processed");
 assert.equal(repository.projectStates.length,1);
 assert.equal(repository.projectStates[0].state,"failed");
 assert.equal(repository.processed.length,1);
 assert.equal(repository.retried.length,0);
});

test("provider language failure is quarantined for financial reconciliation rather than auto-refunded",async()=>{
 const repository=eventRepository();
 repository.setNext({id:"event-3",lease_token:"lease-1",event_key:"c".repeat(64),event_type:"dubbing_language_failed",provider_project_id:providerProjectId,provider_language_id:languageId});
 const worker=createElevenLabsDubbingWorker({workerId:"dubbing-worker-1",repository,audioAdapter:{provider:"elevenlabs",completeDubbing:async()=>({}),getDubbingStatus:async()=>({})}});
 const result=await worker.runEventCycle();
 assert.equal(result.status,"processed");
 assert.equal(repository.taskStates[0].state,"reconciliation_required");
 assert.match(repository.taskStates[0].note,/Reconcile provider charges/);
});
test("worker retries an early completion event instead of settling before provider output is ready",async()=>{
 const repository=eventRepository();
 repository.setNext({id:"event-4",lease_token:"lease-1",event_key:"d".repeat(64),event_type:"dubbing_language_completed",provider_project_id:providerProjectId,provider_language_id:languageId});
 const worker=createElevenLabsDubbingWorker({workerId:"dubbing-worker-1",repository,audioAdapter:{provider:"elevenlabs",completeDubbing:async()=>({status:"processing",settled:false}),getDubbingStatus:async()=>({})}});
 const result=await worker.runEventCycle();
 assert.equal(result.status,"retry");
 assert.equal(repository.retried[0].retryable,true);
});
test("polling reconciliation recovers completed tasks when webhook delivery is missed",async()=>{
 const repository=eventRepository();
 repository.claimDubbingReconciliationBatch=async()=>[{id:"task-1",provider:"elevenlabs",ownerId,projectScopeId,providerProjectId,languageId}];
 const statusCalls=[],completionCalls=[];
 const audioAdapter={provider:"elevenlabs",getDubbingStatus:async(...args)=>{statusCalls.push(args);return {status:"completed",outputsAvailable:true};},completeDubbing:async input=>{completionCalls.push(input);return {status:"completed",settled:true,assetId:"private-asset"};}};
 const worker=createElevenLabsDubbingWorker({workerId:"dubbing-worker-1",repository,audioAdapter});
 const result=await worker.runReconciliationCycle();
 assert.equal(result.claimed,1);assert.equal(result.results[0].status,"completed");
 assert.equal(statusCalls.length,1);assert.equal(completionCalls.length,1);
 assert.equal(repository.reconciled[0].status,"completed");
});


test("worker supervisor drains bounded events, reconciles and stops cleanly",async()=>{
 let eventCalls=0,reconcileCalls=0;
 const supervisor=startElevenLabsDubbingWorker({
  worker:{runEventCycle:async()=>({claimed:eventCalls++<2}),runReconciliationCycle:async()=>{reconcileCalls++;return {claimed:0,results:[]};}},
  pollIntervalMs:1000,reconcileIntervalMs:10000,maxEventsPerCycle:5
 });
 const result=await supervisor.runOnce();
 assert.equal(result.status,"ok");assert.equal(result.events,2);assert.equal(reconcileCalls,1);
 supervisor.stop();assert.equal(supervisor.stopped,true);
 assert.equal((await supervisor.runOnce()).status,"stopped");
});
test("worker supervisor rejects unsafe polling and event-drain bounds",()=>{
 const worker={runEventCycle:async()=>({claimed:false}),runReconciliationCycle:async()=>({claimed:0})};
 assert.throws(()=>startElevenLabsDubbingWorker({worker,pollIntervalMs:10}),/poll interval/i);
 assert.throws(()=>startElevenLabsDubbingWorker({worker,maxEventsPerCycle:101}),/drain limit/i);
});
test("runtime composition wires governed adapter and worker without enabling remote provider execution",async()=>{
 const repository=eventRepository();
 const runtime=createElevenLabsDubbingRuntime({
  workerId:"dubbing-worker-runtime",
  repository,
  adapterOptions:{
   enabled:false,allowRemote:false,apiKey:"",fetchImpl:async()=>{throw new Error("provider must not be called");},
   authorizeAndReserve:async()=>({approved:false}),settleActualCost:async()=>({settled:false}),
   releaseReservation:async()=>({released:true})
  }
 });
 assert.equal(runtime.audioAdapter.provider,"elevenlabs");
 assert.equal(typeof runtime.worker.runEventCycle,"function");
 await assert.rejects(()=>runtime.audioAdapter.getDubbingStatus(providerProjectId,languageId,{ownerId,projectScopeId}),{code:"ELEVENLABS_DISABLED"});
});


test("raw-body HTTP adapter acknowledges a valid signed event without exposing provider payload data",async()=>{
 const repository=eventRepository();
 const handler=createElevenLabsDubbingWebhookHandler({secret,repository,nowSeconds:()=>nowSeconds});
 const input=signed();
 const req={headers:{"elevenlabs-signature":input.signature},async *[Symbol.asyncIterator](){yield input.rawBody;}};
 const response={headers:null,status:null,body:null,writeHead(status,headers){this.status=status;this.headers=headers;},end(body){this.body=body;}};
 const result=await handleElevenLabsDubbingWebhookRequest(req,response,{handler});
 assert.equal(result.status,"queued");assert.equal(response.status,200);
 assert.equal(JSON.parse(response.body).received,true);
 assert.equal(response.headers["cache-control"],"no-store");
});
test("raw-body HTTP adapter rejects invalid signatures without acknowledging provider delivery",async()=>{
 const repository=eventRepository();
 const handler=createElevenLabsDubbingWebhookHandler({secret,repository,nowSeconds:()=>nowSeconds});
 const input=signed();
 const req={headers:{"elevenlabs-signature":"t=1800000000,v0="+"0".repeat(64)},async *[Symbol.asyncIterator](){yield input.rawBody;}};
 const response={writeHead(status){this.status=status;},end(body){this.body=body;}};
 const result=await handleElevenLabsDubbingWebhookRequest(req,response,{handler});
 assert.equal(result.status,"rejected");assert.equal(response.status,401);
 assert.equal(repository.events.length,0);
});


test("runtime composes the Neon webhook inbox and tenant-scoped task repository for a worker pool",()=>{
 const pool={query:async()=>({rows:[]})};
 const runtime=createElevenLabsDubbingRuntime({
  workerId:"dubbing-neon-worker",pool,
  adapterOptions:{enabled:false,allowRemote:false,apiKey:"",fetchImpl:async()=>{throw new Error("provider must remain disabled");},
   authorizeAndReserve:async()=>({approved:false}),settleActualCost:async()=>({settled:false}),releaseReservation:async()=>({released:true})}
 });
 for(const method of ["claimDubbingWebhookEvent","enqueueDubbingWebhookEvent","recordDubbingSubmission","persistDubbingTask","getDubbingTask","resolveDubbingProject","claimDubbingCompletion","markDubbingState","findDubbingTaskByProviderIds","markDubbingProjectState","markDubbingTaskState","claimDubbingReconciliationBatch","finishDubbingReconciliationTask"])
  assert.equal(typeof runtime.repository[method],"function",method);
});


test("polling reconciliation restores project readiness when the ready webhook was missed",async()=>{
 const repository=eventRepository();
 repository.claimDubbingReconciliationBatch=async()=>[{id:"task-ready",provider:"elevenlabs",ownerId,projectScopeId,providerProjectId,languageId,lease_token:"lease-2"}];
 const worker=createElevenLabsDubbingWorker({
  workerId:"dubbing-worker-1",repository,
  audioAdapter:{provider:"elevenlabs",getDubbingStatus:async()=>({projectStatus:"ready",status:"processing",outputsAvailable:false}),completeDubbing:async()=>({})}
 });
 const result=await worker.runReconciliationCycle();
 assert.equal(result.results[0].status,"processing");
 assert.equal(repository.projectStates[0].state,"ready");
});


test("webhook ingress returns a retryable persistence failure when Neon is temporarily unavailable",async()=>{
 const handler=createElevenLabsDubbingWebhookHandler({secret,repository:{enqueueDubbingWebhookEvent:async()=>{throw new Error("database unavailable");}},nowSeconds:()=>nowSeconds});
 await assert.rejects(()=>handler.handle(signed()),{code:"ELEVENLABS_WEBHOOK_PERSISTENCE_FAILED",status:503});
});


test("project webhook events are not acknowledged when no persisted tenant submission matches",async()=>{
 const repository=eventRepository();
 repository.markDubbingProjectState=async()=>0;
 repository.setNext({id:"event-missing-project",lease_token:"lease-1",event_key:"e".repeat(64),event_type:"dubbing_project_ready",provider_project_id:providerProjectId,provider_language_id:null});
 const worker=createElevenLabsDubbingWorker({workerId:"dubbing-worker-1",repository,audioAdapter:{provider:"elevenlabs",completeDubbing:async()=>({}),getDubbingStatus:async()=>({})}});
 const result=await worker.runEventCycle();
 assert.equal(result.status,"failed");
 assert.equal(repository.processed.length,0);
 assert.equal(repository.retried.length,1);
 assert.equal(repository.retried[0].retryable,false);
 assert.equal(repository.retried[0].errorCode,"ELEVENLABS_DUBBING_PROJECT_NOT_FOUND");
});
