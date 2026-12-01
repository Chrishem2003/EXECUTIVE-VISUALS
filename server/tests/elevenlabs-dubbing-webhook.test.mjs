import test from "node:test";
import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {createElevenLabsDubbingWebhookReceiver,verifyElevenLabsWebhook} from "../elevenlabs-dubbing-webhook.mjs";

const secret="test-elevenlabs-webhook-secret-32";
const now=Date.parse("2026-12-01T12:00:00.000Z");
function signed(event,{timestamp=Math.floor(now/1000),secretValue=secret}={}){
 const rawBody=JSON.stringify(event);
 const digest=createHmac("sha256",secretValue).update(String(timestamp)+"."+rawBody).digest("hex");
 return {rawBody,signature:"t="+timestamp+",v0="+digest};
}
const event=(overrides={})=>({
 type:"dubbing_language_completed",event_timestamp:Math.floor(now/1000),
 data:{project_id:"proj_123456",language_id:"lang_123456",status:"completed",
  outputs:{lossless_audio:"https://storage.googleapis.com/private/output.wav?X-Goog-Signature=secret"}},
 ...overrides
});

test("verifies signed raw body and strips expiring provider URLs from persisted event data",()=>{
 const request=signed(event());
 const verified=verifyElevenLabsWebhook({...request,secret,now});
 assert.equal(verified.providerProjectId,"proj_123456");
 assert.equal(verified.providerLanguageId,"lang_123456");
 assert.equal(verified.eventType,"dubbing_language_completed");
 assert.equal(verified.eventData.status,"completed");
 assert.equal(JSON.stringify(verified).includes("X-Goog-Signature"),false);
});
test("rejects modified raw bodies, missing signatures and timestamps outside tolerance",()=>{
 const request=signed(event());
 assert.throws(()=>verifyElevenLabsWebhook({rawBody:request.rawBody+" ",signature:request.signature,secret,now}),{code:"ELEVENLABS_WEBHOOK_SIGNATURE_INVALID"});
 assert.throws(()=>verifyElevenLabsWebhook({rawBody:request.rawBody,secret,now}),{code:"ELEVENLABS_WEBHOOK_SIGNATURE_INVALID"});
 const stale=signed(event(),{timestamp:Math.floor(now/1000)-1801});
 assert.throws(()=>verifyElevenLabsWebhook({...stale,secret,now}),{code:"ELEVENLABS_WEBHOOK_SIGNATURE_STALE"});
});
test("rejects unsupported, malformed and unscoped provider events",()=>{
 const badType=signed(event({type:"post_call_transcription"}));
 assert.throws(()=>verifyElevenLabsWebhook({...badType,secret,now}),{code:"ELEVENLABS_WEBHOOK_EVENT_INVALID"});
 const badId=signed(event({data:{project_id:"../bad",language_id:"lang_123456"}}));
 assert.throws(()=>verifyElevenLabsWebhook({...badId,secret,now}),{code:"ELEVENLABS_WEBHOOK_EVENT_INVALID"});
 const projectEvent=signed({type:"dubbing_language_failed",event_timestamp:Math.floor(now/1000),data:{project_id:"proj_123456"}});
 assert.throws(()=>verifyElevenLabsWebhook({...projectEvent,secret,now}),{code:"ELEVENLABS_WEBHOOK_EVENT_INVALID"});
});
test("receiver durably accepts a verified event and reports duplicate deliveries idempotently",async()=>{
 const calls=[];
 const receiver=createElevenLabsDubbingWebhookReceiver({secret,now:()=>now,repository:{ingest:async value=>{calls.push(value);return {accepted:true,replayed:calls.length>1,eventId:"423e4567-e89b-42d3-a456-426614174000"};}}});
 const request=signed(event());
 const first=await receiver.handle(request),second=await receiver.handle(request);
 assert.equal(first.status,200);assert.equal(first.body.replayed,false);
 assert.equal(second.status,200);assert.equal(second.body.replayed,true);
 assert.equal(calls.length,2);assert.equal(calls[0].eventHash,calls[1].eventHash);
 assert.equal(JSON.stringify(calls[0]).includes("X-Goog-Signature"),false);
});
test("receiver does not acknowledge an event when durable inbox insertion fails",async()=>{
 const receiver=createElevenLabsDubbingWebhookReceiver({secret,now:()=>now,repository:{ingest:async()=>{throw new Error("database unavailable");}}});
 const result=await receiver.handle(signed(event()));
 assert.equal(result.status,503);assert.equal(result.body.error.code,"ELEVENLABS_WEBHOOK_INBOX_UNAVAILABLE");
});
test("receiver rejects an absent signing secret and oversized payload",async()=>{
 const receiver=createElevenLabsDubbingWebhookReceiver({secret:"",repository:{ingest:async()=>({accepted:true})}});
 const result=await receiver.handle({rawBody:"{}",signature:""});
 assert.equal(result.status,503);
 const huge=verifyElevenLabsWebhook.bind(null,{rawBody:"x".repeat(256*1024+1),signature:"t=1,v0="+"0".repeat(64),secret,now});
 assert.throws(huge,{code:"ELEVENLABS_WEBHOOK_BODY_INVALID"});
});
