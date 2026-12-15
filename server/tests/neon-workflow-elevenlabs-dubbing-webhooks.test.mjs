import test from "node:test";
import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {
 verifyNeonWorkflowElevenLabsWebhook,
 createNeonWorkflowElevenLabsWebhookReceiver,
 handleNeonWorkflowElevenLabsWebhookHttp,
 createNeonWorkflowElevenLabsWebhookWorker
} from "../neon-workflow-elevenlabs-dubbing-webhooks.mjs";

const secret="test-elevenlabs-webhook-secret";
const now=1_800_000_000_000;
const seconds=Math.floor(now/1000);
function signedEvent(type="dubbing_language_completed",data={project_id:"proj_123456",language_id:"lang_123456"},timestamp=seconds){
 const rawBody=JSON.stringify({type,event_timestamp:timestamp,data});
 const digest=createHmac("sha256",secret).update(String(timestamp)+"."+rawBody,"utf8").digest("hex");
 return {rawBody,signature:"t="+timestamp+",v0="+digest};
}

test("verifies the exact raw ElevenLabs payload and returns a minimal tenant-neutral inbox event",()=>{
 const signed=signedEvent();
 const event=verifyNeonWorkflowElevenLabsWebhook({rawBody:signed.rawBody,signature:signed.signature,secret,now});
 assert.equal(event.provider,"elevenlabs");
 assert.equal(event.eventType,"dubbing_language_completed");
 assert.equal(event.providerProjectId,"proj_123456");
 assert.equal(event.providerLanguageId,"lang_123456");
 assert.match(event.eventHash,/^[a-f0-9]{64}$/);
 assert.deepEqual(Object.keys(event.eventData).sort(),["errorCode","status","type"]);
});

test("rejects stale signatures, altered payloads and unsupported event types",()=>{
 const signed=signedEvent();
 assert.throws(()=>verifyNeonWorkflowElevenLabsWebhook({rawBody:signed.rawBody,signature:signed.signature,secret,now:now+3_600_000}),{code:"ELEVENLABS_WEBHOOK_SIGNATURE_STALE"});
 assert.throws(()=>verifyNeonWorkflowElevenLabsWebhook({rawBody:signed.rawBody+" ",signature:signed.signature,secret,now}),{code:"ELEVENLABS_WEBHOOK_SIGNATURE_INVALID"});
 const unsupported=signedEvent("unknown_event");
 assert.throws(()=>verifyNeonWorkflowElevenLabsWebhook({rawBody:unsupported.rawBody,signature:unsupported.signature,secret,now}),{code:"ELEVENLABS_WEBHOOK_EVENT_INVALID"});
});

test("receiver acknowledges only after durable inbox insertion and reports idempotent replay",async()=>{
 const ingested=[];
 const receiver=createNeonWorkflowElevenLabsWebhookReceiver({secret,now:()=>now,repository:{ingest:async event=>{ingested.push(event);return{accepted:true,replayed:ingested.length>1,eventId:"event-1"};}}});
 const signed=signedEvent();
 const first=await receiver.handle(signed);
 const second=await receiver.handle(signed);
 assert.equal(first.status,200);
 assert.equal(first.body.received,true);
 assert.equal(first.body.replayed,false);
 assert.equal(second.body.replayed,true);
 assert.equal(ingested.length,2);
});

test("receiver returns retryable 503 when durable inbox persistence fails",async()=>{
 const receiver=createNeonWorkflowElevenLabsWebhookReceiver({secret,now:()=>now,repository:{ingest:async()=>{throw new Error("database offline");}}});
 const result=await receiver.handle(signedEvent());
 assert.equal(result.status,503);
 assert.equal(result.body.error.code,"ELEVENLABS_WEBHOOK_INBOX_UNAVAILABLE");
 assert.match(result.body.error.message,/Provider retry is required/);
});

test("HTTP adapter exposes only the signed POST route and enforces bounded raw-body reading",async()=>{
 const signed=signedEvent(),calls=[];
 const receiver={handle:async input=>{calls.push(input);return{status:200,body:{received:true}};}};
 assert.equal(await handleNeonWorkflowElevenLabsWebhookHttp({method:"POST",path:"/api/other",receiver}),null);
 const method=await handleNeonWorkflowElevenLabsWebhookHttp({method:"GET",path:"/api/webhooks/elevenlabs/dubbing",receiver});
 assert.equal(method.status,405);
 const response=await handleNeonWorkflowElevenLabsWebhookHttp({
  method:"POST",path:"/api/webhooks/elevenlabs/dubbing",
  headers:{"elevenlabs-signature":signed.signature},
  readRawBody:async max=>{assert.equal(max,256*1024);return Buffer.from(signed.rawBody);},
  receiver
 });
 assert.equal(response.status,200);
 assert.equal(calls[0].rawBody,signed.rawBody);
 assert.equal(calls[0].signature,signed.signature);
});

test("worker settles terminal completion under its event lease",async()=>{
 const finished=[],completed=[];
 const event={id:"event-1",claimToken:"123e4567-e89b-42d3-a456-426614174000",ownerId:"223e4567-e89b-42d3-a456-426614174000",projectScopeId:"323e4567-e89b-42d3-a456-426614174000",eventType:"dubbing_language_completed",providerProjectId:"proj_123456",providerLanguageId:"lang_123456",attemptCount:1};
 const repository={
  claimWebhook:async()=>event,
  renewWebhook:async()=>true,
  finishWebhook:async input=>finished.push(input)
 };
 const audioAdapter={
  provider:"elevenlabs",
  completeDubbing:async input=>{completed.push(input);return{status:"completed",settled:true,assetId:"asset-1"};},
  renewDubbingCompletion:async()=>true
 };
 const worker=createNeonWorkflowElevenLabsWebhookWorker({workerId:"test-worker",repository,audioAdapter,leaseSeconds:15,heartbeatIntervalMs:1000});
 const result=await worker.runCycle();
 assert.equal(result.status,"processed");
 assert.equal(result.finished,true);
 assert.equal(completed.length,1);
 assert.equal(completed[0].ownerId,event.ownerId);
 assert.equal(finished[0].state,"processed");
 assert.equal(finished[0].eventId,event.id);
});

test("worker sends financially unresolved terminal output to reconciliation instead of marking it processed",async()=>{
 const finished=[];
 const repository={claimWebhook:async()=>({id:"event-2",claimToken:"123e4567-e89b-42d3-a456-426614174000",ownerId:"223e4567-e89b-42d3-a456-426614174000",projectScopeId:"323e4567-e89b-42d3-a456-426614174000",eventType:"dubbing_language_completed",providerProjectId:"proj_123456",providerLanguageId:"lang_123456",attemptCount:2}),renewWebhook:async()=>true,finishWebhook:async input=>finished.push(input)};
 const audioAdapter={provider:"elevenlabs",completeDubbing:async()=>({status:"completed",settled:false}),renewDubbingCompletion:async()=>true};
 const worker=createNeonWorkflowElevenLabsWebhookWorker({workerId:"test-worker",repository,audioAdapter,leaseSeconds:15,heartbeatIntervalMs:1000});
 const result=await worker.runCycle();
 assert.equal(result.status,"reconciliation_required");
 assert.equal(finished[0].state,"reconciliation_required");
 assert.equal(finished[0].errorCode,"ELEVENLABS_DUBBING_COMPLETION_UNSETTLED");
});
