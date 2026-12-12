import test from "node:test";
import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {createNeonWorkflowElevenLabsWebhookReceiver,createNeonWorkflowElevenLabsWebhookWorker,verifyNeonWorkflowElevenLabsWebhook,handleNeonWorkflowElevenLabsWebhookHttp} from "../neon-workflow-elevenlabs-dubbing-webhooks.mjs";

const secret="test-webhook-signing-secret-123456";
const event={type:"dubbing_language_completed",event_timestamp:1765000000,data:{project_id:"proj_1234567890",language_id:"lang_1234567890",status:"completed",outputs:{lossless_audio:"must-not-be-persisted"}}};
const rawBody=JSON.stringify(event);
const signature="t=1765000000,v0="+createHmac("sha256",secret).update("1765000000."+rawBody).digest("hex");
const ownerId="11111111-1111-4111-8111-111111111111",projectScopeId="22222222-2222-4222-8222-222222222222";
const eventId="33333333-3333-4333-8333-333333333333",claimToken="44444444-4444-4444-8444-444444444444";
const claimed={id:eventId,claimToken,ownerId,projectScopeId,eventType:"dubbing_language_completed",providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",attemptCount:1};

test("verifies signed webhook and strips signed output URLs before inbox insertion",async()=>{
 let received;
 const repository={async ingest(value){received=value;return{accepted:true,replayed:false,eventId};}};
 const receiver=createNeonWorkflowElevenLabsWebhookReceiver({secret,repository,now:()=>1765000000000});
 const result=await receiver.handle({rawBody,signature});
 assert.equal(result.status,200);assert.equal(result.body.received,true);
 assert.equal(received.provider,"elevenlabs");assert.equal(received.providerProjectId,event.data.project_id);
 assert.equal(received.eventData.outputs,undefined);
 assert.equal(JSON.stringify(received).includes("must-not-be-persisted"),false);
});

test("rejects stale or invalid signatures without touching the durable inbox",async()=>{
 let calls=0;
 const receiver=createNeonWorkflowElevenLabsWebhookReceiver({secret,repository:{async ingest(){calls++;return{accepted:true};}},now:()=>1765000000000});
 const result=await receiver.handle({rawBody,signature:"t=1765000000,v0="+ "0".repeat(64)});
 assert.equal(result.status,401);assert.equal(calls,0);
 assert.throws(()=>verifyNeonWorkflowElevenLabsWebhook({rawBody,signature,secret,now:1765005000000}),e=>e.code==="ELEVENLABS_WEBHOOK_SIGNATURE_STALE");
});

function workerHarness(result){
 const calls={finish:[],renew:[],complete:[]};
 const repository={
  claimWebhook:async()=>claimed,
  renewWebhook:async input=>{calls.renew.push(input);return true;},
  finishWebhook:async input=>{calls.finish.push(input);return true;}
 };
 const audioAdapter={provider:"elevenlabs",
  completeDubbing:async input=>{calls.complete.push(input);input.onLease({providerProjectId:input.projectId,providerLanguageId:input.languageId,ownerId:input.ownerId,projectScopeId:input.projectScopeId,workerId:"worker-1",claimToken,leaseSeconds:90});return result;},
  renewDubbingCompletion:async()=>true};
 return {worker:createNeonWorkflowElevenLabsWebhookWorker({workerId:"worker-1",repository,audioAdapter,leaseSeconds:90,heartbeatIntervalMs:1000}),calls};
}

test("worker acknowledges completed private dubbing output exactly once",async()=>{
 const {worker,calls}=workerHarness({status:"completed",assetId:"private-asset",settled:true});
 const result=await worker.runCycle();
 assert.equal(result.status,"processed");
 assert.equal(calls.complete.length,1);
 assert.equal(calls.complete[0].ownerId,ownerId);
 assert.equal(calls.finish[0].state,"processed");
 assert.equal(calls.finish[0].claimToken,claimToken);
});

test("worker retries nonterminal provider lifecycle with bounded backoff",async()=>{
 const {worker,calls}=workerHarness({status:"processing"});
 const result=await worker.runCycle();
 assert.equal(result.status,"queued");
 assert.equal(calls.finish[0].state,"queued");
 assert.equal(calls.finish[0].retrySeconds,30);
});

test("worker sends provider failure or stale outputs to financial reconciliation",async()=>{
 const {worker,calls}=workerHarness({status:"failed",financialState:"reconciliation_required"});
 const result=await worker.runCycle();
 assert.equal(result.status,"reconciliation_required");
 assert.equal(calls.finish[0].state,"reconciliation_required");
});

test("HTTP adapter preserves raw body, reads the exact signature header and bounds payload size",async()=>{
 let readLimit,received;
 const result=await handleNeonWorkflowElevenLabsWebhookHttp({
  method:"POST",path:"/api/webhooks/elevenlabs/dubbing",headers:{"elevenlabs-signature":signature},
  readRawBody:async limit=>{readLimit=limit;return Buffer.from(rawBody);},
  receiver:{async handle(input){received=input;return{status:200,body:{received:true}};}}
 });
 assert.equal(result.status,200);assert.equal(readLimit,256*1024);
 assert.equal(received.rawBody,rawBody);assert.equal(received.signature,signature);
});

test("HTTP adapter returns 405, 503 and bounded-body errors without attempting verification",async()=>{
 assert.equal(await handleNeonWorkflowElevenLabsWebhookHttp({method:"GET",path:"/api/webhooks/elevenlabs/dubbing"}).then(x=>x.status),405);
 const missing=await handleNeonWorkflowElevenLabsWebhookHttp({method:"POST",path:"/api/webhooks/elevenlabs/dubbing",readRawBody:async()=>Buffer.from("{}")});
 assert.equal(missing.status,503);
 const oversized=await handleNeonWorkflowElevenLabsWebhookHttp({method:"POST",path:"/api/webhooks/elevenlabs/dubbing",receiver:{handle:async()=>({status:200})},readRawBody:async()=>{throw Object.assign(new Error("too big"),{status:413,code:"BODY_TOO_LARGE"});}});
 assert.equal(oversized.status,413);
 assert.equal(await handleNeonWorkflowElevenLabsWebhookHttp({method:"POST",path:"/api/other",receiver:{handle:async()=>({})}}),null);
});


test("webhook verifier fails closed when the server clock is invalid",()=>{
 for(const now of [Number.NaN,Number.POSITIVE_INFINITY,0,-1,"1765000000000",new Date(1765000000000)]){
  assert.throws(()=>verifyNeonWorkflowElevenLabsWebhook({rawBody,signature,secret,now}),e=>e.code==="ELEVENLABS_WEBHOOK_CLOCK_INVALID"&&e.status===503);
 }
});
test("webhook verifier rejects unsafe signature tolerance configuration",()=>{
 for(const toleranceSeconds of [0,-1,Number.NaN,1.5,3601,Infinity]){
  assert.throws(()=>verifyNeonWorkflowElevenLabsWebhook({rawBody,signature,secret,now:1765000000000,toleranceSeconds}),e=>e.code==="ELEVENLABS_WEBHOOK_TOLERANCE_INVALID"&&e.status===503);
 }
});
test("invalid verifier clock never reaches the durable webhook inbox",async()=>{
 let calls=0;
 const receiver=createNeonWorkflowElevenLabsWebhookReceiver({secret,repository:{async ingest(){calls++;return{accepted:true};}},now:()=>Number.NaN});
 const result=await receiver.handle({rawBody,signature});
 assert.equal(result.status,503);
 assert.equal(result.body.error.code,"ELEVENLABS_WEBHOOK_CLOCK_INVALID");
 assert.equal(calls,0);
});


test("bounded drain processes pending and expired-lease claims until idle",async()=>{
 const events=[claimed,{...claimed,id:"55555555-5555-4555-8555-555555555555",claimToken:"66666666-6666-4666-8666-666666666666"}];
 const calls={claimed:[],finished:[]};
 const repository={
  claimWebhook:async(workerId,leaseSeconds)=>{calls.claimed.push({workerId,leaseSeconds});return events.shift()||null;},
  renewWebhook:async()=>true,
  finishWebhook:async input=>{calls.finished.push(input);return true;}
 };
 const audioAdapter={provider:"elevenlabs",completeDubbing:async()=>({status:"completed",settled:true}),renewDubbingCompletion:async()=>true};
 const worker=createNeonWorkflowElevenLabsWebhookWorker({workerId:"worker-drain",repository,audioAdapter,leaseSeconds:90,heartbeatIntervalMs:1000});
 const result=await worker.drainPending({maxEvents:5});
 assert.equal(result.claimed,2);
 assert.equal(result.results.length,2);
 assert.equal(result.results.every(item=>item.status==="processed"),true);
 assert.equal(result.limitReached,false);
 assert.equal(calls.claimed.length,3);
 assert.equal(calls.finished.length,2);
 assert.equal(calls.claimed[0].workerId,"worker-drain");
});
test("bounded drain enforces its limit and stops after the configured claim budget",async()=>{
 const events=[claimed,{...claimed,id:"55555555-5555-4555-8555-555555555555"}];
 let claims=0;
 const repository={claimWebhook:async()=>{claims++;return events.shift()||null;},renewWebhook:async()=>true,finishWebhook:async()=>true};
 const audioAdapter={provider:"elevenlabs",completeDubbing:async()=>({status:"completed"}),renewDubbingCompletion:async()=>true};
 const worker=createNeonWorkflowElevenLabsWebhookWorker({workerId:"worker-drain",repository,audioAdapter,leaseSeconds:90,heartbeatIntervalMs:1000});
 const result=await worker.drainPending({maxEvents:1});
 assert.equal(result.claimed,1);assert.equal(result.limitReached,true);assert.equal(claims,1);
 await assert.rejects(()=>worker.drainPending({maxEvents:101}),/integer from 1 to 100/);
});


test("bounded drain stops immediately after a lost claim lease",async()=>{
 const events=[claimed,{...claimed,id:"55555555-5555-4555-8555-555555555555"}];
 const calls={claims:0,finishes:0};
 const repository={
  claimWebhook:async()=>{calls.claims++;return events.shift()||null;},
  renewWebhook:async()=>false,
  finishWebhook:async()=>{calls.finishes++;return true;}
 };
 const audioAdapter={provider:"elevenlabs",
  completeDubbing:async input=>{input.onLease({providerProjectId:input.projectId,providerLanguageId:input.languageId,ownerId:input.ownerId,projectScopeId:input.projectScopeId,workerId:"worker-drain",claimToken,leaseSeconds:90});return new Promise(resolve=>setTimeout(()=>resolve({status:"completed",settled:true}),1100));},
  renewDubbingCompletion:async()=>true};
 const worker=createNeonWorkflowElevenLabsWebhookWorker({workerId:"worker-drain",repository,audioAdapter,leaseSeconds:90,heartbeatIntervalMs:1000});
 const result=await worker.drainPending({maxEvents:5});
 assert.equal(result.claimed,1);
 assert.equal(result.results[0].status,"lease_lost");
 assert.equal(calls.claims,1);
 assert.equal(calls.finishes,0);
 assert.equal(result.limitReached,false);
});

test("bounded drain records retry and reconciliation outcomes without treating them as idle",async()=>{
 const events=[claimed,{...claimed,id:"55555555-5555-4555-8555-555555555555",claimToken:"66666666-6666-4666-8666-666666666666",attemptCount:6}];
 const outcomes=[{status:"processing"},{status:"failed",financialState:"reconciliation_required"}];
 const calls={claims:0,finishes:[]};
 const repository={
  claimWebhook:async()=>{calls.claims++;return events.shift()||null;},
  renewWebhook:async()=>true,
  finishWebhook:async input=>{calls.finishes.push(input);return true;}
 };
 const audioAdapter={provider:"elevenlabs",completeDubbing:async()=>outcomes.shift(),renewDubbingCompletion:async()=>true};
 const worker=createNeonWorkflowElevenLabsWebhookWorker({workerId:"worker-drain",repository,audioAdapter,leaseSeconds:90,heartbeatIntervalMs:1000});
 const result=await worker.drainPending({maxEvents:5});
 assert.equal(result.claimed,2);
 assert.deepEqual(result.results.map(item=>item.status),["queued","reconciliation_required"]);
 assert.deepEqual(calls.finishes.map(item=>item.state),["queued","reconciliation_required"]);
 assert.equal(result.limitReached,false);
});

test("worker does not acknowledge completed provider output before durable settlement",async()=>{
 for(const completion of [
  {status:"completed",settled:false,assetId:"private-asset"},
  {status:"completed",assetId:"private-asset"},
  {status:"completed",settled:null,assetId:"private-asset"}
 ]){
  const {worker,calls}=workerHarness(completion);
  const result=await worker.runCycle();
  assert.equal(result.status,"reconciliation_required");
  assert.equal(result.finished,true);
  assert.equal(calls.finish[0].state,"reconciliation_required");
  assert.equal(calls.finish[0].errorCode,"ELEVENLABS_DUBBING_COMPLETION_UNSETTLED");
 }
});

test("worker acknowledges completed output only with explicit settlement confirmation",async()=>{
 const {worker,calls}=workerHarness({status:"completed",settled:true,assetId:"private-asset"});
 const result=await worker.runCycle();
 assert.equal(result.status,"processed");
 assert.equal(calls.finish[0].state,"processed");
 assert.equal(calls.finish[0].errorCode,null);
});
test("bounded drain does not report its event budget as exhausted when the final claim loses its lease",async()=>{
 const calls={claims:0,finishes:0};
 const repository={
  claimWebhook:async()=>{calls.claims++;return calls.claims===1?claimed:null;},
  renewWebhook:async()=>false,
  finishWebhook:async()=>{calls.finishes++;return true;}
 };
 const audioAdapter={provider:"elevenlabs",
  completeDubbing:async input=>{input.onLease({providerProjectId:input.projectId,providerLanguageId:input.languageId,ownerId:input.ownerId,projectScopeId:input.projectScopeId,workerId:"worker-drain",claimToken,leaseSeconds:90});return new Promise(resolve=>setTimeout(()=>resolve({status:"completed",settled:true}),1100));},
  renewDubbingCompletion:async()=>true};
 const worker=createNeonWorkflowElevenLabsWebhookWorker({workerId:"worker-drain",repository,audioAdapter,leaseSeconds:90,heartbeatIntervalMs:1000});
 const result=await worker.drainPending({maxEvents:1});
 assert.equal(result.claimed,1);
 assert.equal(result.results[0].status,"lease_lost");
 assert.equal(result.limitReached,false);
 assert.equal(calls.claims,1);
 assert.equal(calls.finishes,0);
});
test("worker reports a fenced inbox finalization rejection as lease loss",async()=>{
 const calls={finish:0,claims:0};
 const repository={
  claimWebhook:async()=>{calls.claims++;return claimed;},
  renewWebhook:async()=>true,
  finishWebhook:async()=>{calls.finish++;throw Object.assign(new Error("Dubbing webhook inbox completion lost its claim lease."),{code:"WORKFLOW_DUBBING_WEBHOOK_LEASE_LOST"});}
 };
 const audioAdapter={provider:"elevenlabs",completeDubbing:async()=>({status:"completed",settled:true}),renewDubbingCompletion:async()=>true};
 const worker=createNeonWorkflowElevenLabsWebhookWorker({workerId:"worker-1",repository,audioAdapter,leaseSeconds:90,heartbeatIntervalMs:1000});
 const result=await worker.runCycle();
 assert.equal(result.claimed,true);
 assert.equal(result.finished,false);
 assert.equal(result.status,"lease_lost");
 assert.equal(calls.finish,1);
 assert.equal(calls.claims,1);
});

test("worker still surfaces unexpected inbox finalization failures",async()=>{
 const repository={claimWebhook:async()=>claimed,renewWebhook:async()=>true,finishWebhook:async()=>{throw Object.assign(new Error("database unavailable"),{code:"NEON_UNAVAILABLE"});}};
 const audioAdapter={provider:"elevenlabs",completeDubbing:async()=>({status:"completed",settled:true}),renewDubbingCompletion:async()=>true};
 const worker=createNeonWorkflowElevenLabsWebhookWorker({workerId:"worker-1",repository,audioAdapter,leaseSeconds:90,heartbeatIntervalMs:1000});
 await assert.rejects(()=>worker.runCycle(),e=>e.code==="NEON_UNAVAILABLE");
});