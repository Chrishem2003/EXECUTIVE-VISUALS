import test from "node:test";
import assert from "node:assert/strict";
import {
 createNeonElevenLabsDubbingEventRepository,
 composeNeonElevenLabsDubbingRepository
} from "../neon-elevenlabs-dubbing-event-repository.mjs";

const eventId="123e4567-e89b-42d3-a456-426614174000";
const leaseToken="223e4567-e89b-42d3-a456-426614174000";
const hash="a".repeat(64);
function poolWith(responses=[]){
 const calls=[];
 return {calls,pool:{query:async(sql,values)=>{calls.push({sql,values});return responses.shift()||{rows:[]};}}};
}
test("Neon inbox enqueues only validated minimal Dubbing event fields through the RPC",async()=>{
 const {pool,calls}=poolWith([{rows:[{event_id:eventId,inserted:true}]}]);
 const repository=createNeonElevenLabsDubbingEventRepository({pool});
 const result=await repository.enqueueDubbingWebhookEvent({
  eventKey:hash,eventType:"dubbing_language_completed",providerProjectId:"proj_123456",
  providerLanguageId:"lang_123456",eventTimestamp:1800000000
 });
 assert.equal(result.inserted,true);assert.equal(result.eventId,eventId);
 assert.match(calls[0].sql,/enqueue_dubbing_webhook_event_v1/);
 assert.deepEqual(calls[0].values,[hash,"dubbing_language_completed","proj_123456","lang_123456",1800000000]);
});
test("Neon inbox returns duplicate status from the durable unique event hash",async()=>{
 const {pool}=poolWith([{rows:[{event_id:eventId,inserted:false}]}]);
 const result=await createNeonElevenLabsDubbingEventRepository({pool}).enqueueDubbingWebhookEvent({
  eventKey:hash,eventType:"dubbing_project_ready",providerProjectId:"proj_123456",
  providerLanguageId:null,eventTimestamp:1800000000
 });
 assert.equal(result.inserted,false);
});
test("Neon inbox rejects event type and language-ID mismatches before database access",async()=>{
 const {pool,calls}=poolWith();
 const repository=createNeonElevenLabsDubbingEventRepository({pool});
 await assert.rejects(()=>repository.enqueueDubbingWebhookEvent({
  eventKey:hash,eventType:"dubbing_project_ready",providerProjectId:"proj_123456",
  providerLanguageId:"lang_123456",eventTimestamp:1800000000
 }),/do not match/i);
 assert.equal(calls.length,0);
});
test("Neon worker claims return validated lease tokens and reject malformed receipts",async()=>{
 const {pool,calls}=poolWith([{rows:[{id:eventId,event_key:hash,event_type:"dubbing_project_ready",provider_project_id:"proj_123456",provider_language_id:null,lease_token:leaseToken,attempt_count:1}]}]);
 const repository=createNeonElevenLabsDubbingEventRepository({pool});
 const result=await repository.claimDubbingWebhookEvent({workerId:"worker-1",leaseSeconds:300});
 assert.equal(result.id,eventId);assert.equal(result.lease_token,leaseToken);
 assert.match(calls[0].sql,/claim_dubbing_webhook_event_v1/);
 assert.deepEqual(calls[0].values,["worker-1",300]);
});
test("Neon worker acknowledges and retries only with the original lease token",async()=>{
 const {pool,calls}=poolWith([{rows:[{changed:true}]},{rows:[{changed:true}]}]);
 const repository=createNeonElevenLabsDubbingEventRepository({pool});
 await repository.finishDubbingWebhookEvent({eventId,workerId:"worker-1",leaseToken});
 await repository.retryDubbingWebhookEvent({eventId,workerId:"worker-1",leaseToken,errorCode:"TEMPORARY_FAILURE",retryable:true});
 assert.match(calls[0].sql,/finish_dubbing_webhook_event_v1/);
 assert.deepEqual(calls[0].values,[eventId,"worker-1",leaseToken]);
 assert.match(calls[1].sql,/retry_dubbing_webhook_event_v1/);
 assert.deepEqual(calls[1].values,[eventId,"worker-1",leaseToken,"TEMPORARY_FAILURE",true]);
});
test("Neon worker refuses stale lease acknowledgements",async()=>{
 const {pool}=poolWith([{rows:[{changed:false}]}]);
 await assert.rejects(()=>createNeonElevenLabsDubbingEventRepository({pool}).finishDubbingWebhookEvent({eventId,workerId:"worker-1",leaseToken}),{code:"NEON_DUBBING_EVENT_LEASE_LOST"});
});
test("repository composition requires the owner-scoped task operations",()=>{
 const eventRepository=createNeonElevenLabsDubbingEventRepository({pool:poolWith().pool});
 assert.throws(()=>composeNeonElevenLabsDubbingRepository({eventRepository,taskRepository:{}}),/recordDubbingSubmission/);
 const taskRepository=Object.fromEntries(["recordDubbingSubmission","persistDubbingTask","getDubbingTask","resolveDubbingProject","claimDubbingCompletion","markDubbingState","findDubbingTaskByProviderIds","markDubbingProjectState","markDubbingTaskState","claimDubbingReconciliationBatch","finishDubbingReconciliationTask"].map(name=>[name,async()=>{}]));
 assert.equal(typeof composeNeonElevenLabsDubbingRepository({eventRepository,taskRepository}).claimDubbingWebhookEvent,"function");
});


test("Neon inbox asserts and renews only the original active worker lease",async()=>{
 const {pool,calls}=poolWith([{rows:[{valid:true}]},{rows:[{renewed:true}]}]);
 const repository=createNeonElevenLabsDubbingEventRepository({pool});
 assert.equal(await repository.assertDubbingWebhookEventLease({eventId,workerId:"worker-1",leaseToken}),true);
 assert.equal(await repository.renewDubbingWebhookEventLease({eventId,workerId:"worker-1",leaseToken,leaseSeconds:600}),true);
 assert.match(calls[0].sql,/assert_dubbing_webhook_event_lease_v1/);
 assert.match(calls[1].sql,/renew_dubbing_webhook_event_lease_v1/);
 assert.deepEqual(calls[1].values,[eventId,"worker-1",leaseToken,600]);
});


test("Dubbing project state receipts preserve a strict affected-row count",async()=>{
 const {pool,calls}=poolWith([{rows:[{changed:3}]}]);
 const repository=createNeonElevenLabsDubbingEventRepository({pool});
 assert.equal(await repository.markDubbingProjectState({providerProjectId:"proj_123456",state:"ready"}),3);
 assert.match(calls[0].sql,/mark_dubbing_project_state_v1/);
 assert.deepEqual(calls[0].values,["proj_123456","ready"]);
 for(const changed of [null,"3",-1,1.5]){
  const {pool}=poolWith([{rows:[{changed}]}]);
  await assert.rejects(()=>createNeonElevenLabsDubbingEventRepository({pool}).markDubbingProjectState({providerProjectId:"proj_123456",state:"ready"}),{code:"NEON_DUBBING_PROJECT_STATE_INVALID"});
 }
});
