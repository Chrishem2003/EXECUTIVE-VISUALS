import test from "node:test";
import assert from "node:assert/strict";
import {createNeonDubbingWebhookRepository} from "../neon-postgres-dubbing-webhooks.mjs";

const id="423e4567-e89b-42d3-a456-426614174000",owner="123e4567-e89b-42d3-a456-426614174000",project="223e4567-e89b-42d3-a456-426614174000",token="523e4567-e89b-42d3-a456-426614174000";
test("Neon webhook repository persists only verified event fields and returns the durable replay receipt",async()=>{
 const calls=[],pool={query:async(sql,values)=>{calls.push({sql,values});return {rows:[{accepted:true,replayed:true,event_id:id}]};}};
 const repository=createNeonDubbingWebhookRepository({pool});
 const result=await repository.ingest({provider:"elevenlabs",eventHash:"a".repeat(64),eventType:"dubbing_language_completed",providerProjectId:"proj_123456",providerLanguageId:"lang_123456",eventTimestamp:1796126400,eventData:{type:"dubbing_language_completed",status:"completed"}});
 assert.equal(result.accepted,true);assert.equal(result.replayed,true);assert.equal(result.eventId,id);
 assert.match(calls[0].sql,/ingest_elevenlabs_dubbing_webhook/);
 assert.equal(calls[0].values[2],"proj_123456");
 assert.equal(JSON.stringify(calls[0].values).includes("X-Goog-Signature"),false);
});
test("Neon webhook repository validates claim leases and returns fenced event identity",async()=>{
 const pool={query:async()=>({rows:[{id,claim_token:token,owner_id:owner,project_scope_id:project,event_type:"dubbing_language_completed",provider_project_id:"proj_123456",provider_language_id:"lang_123456",attempt_count:1}]})};
 const repository=createNeonDubbingWebhookRepository({pool});
 const event=await repository.claim("dubbing-worker-1",90);
 assert.equal(event.id,id);assert.equal(event.claimToken,token);assert.equal(event.ownerId,owner);assert.equal(event.attemptCount,1);
 await assert.rejects(()=>repository.claim("",90),{code:"ELEVENLABS_WEBHOOK_WORKER_INVALID"});
});
test("Neon webhook repository refuses to finish a stale or malformed lease",async()=>{
 const pool={query:async()=>({rows:[{finished:true}]})};
 const repository=createNeonDubbingWebhookRepository({pool});
 assert.equal(await repository.finish({eventId:id,workerId:"dubbing-worker-1",claimToken:token,state:"processed"}),true);
 await assert.rejects(()=>repository.finish({eventId:id,workerId:"dubbing-worker-1",claimToken:"bad",state:"processed"}),{code:"ELEVENLABS_WEBHOOK_FINISH_INVALID"});
});


test("Neon webhook repository renews only a matching fenced processing lease",async()=>{
 const calls=[],pool={query:async(sql,values)=>{calls.push({sql,values});return {rows:[{renewed:true}]};}};
 const repository=createNeonDubbingWebhookRepository({pool});
 assert.equal(await repository.renew({eventId:id,workerId:"dubbing-worker-1",claimToken:token,leaseSeconds:90}),true);
 assert.match(calls[0].sql,/renew_elevenlabs_dubbing_webhook/);
 await assert.rejects(()=>repository.renew({eventId:id,workerId:"",claimToken:token}),{code:"ELEVENLABS_WEBHOOK_RENEW_INVALID"});
});
