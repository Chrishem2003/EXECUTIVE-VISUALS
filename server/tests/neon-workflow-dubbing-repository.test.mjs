import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowDubbingRepository} from "../neon-workflow-dubbing-repository.mjs";

const ownerId="11111111-1111-4111-8111-111111111111";
const projectId="22222222-2222-4222-8222-222222222222";
const id="33333333-3333-4333-8333-333333333333";
const token="44444444-4444-4444-8444-444444444444";

test("registers workflow dubbing task through the scoped Neon RPC",async()=>{
 let call;
 const repository=createNeonWorkflowDubbingRepository({pool:{async query(sql,values){call={sql,values};return{rows:[{task_id:id,replayed:false}]};}}});
 const result=await repository.registerTask({runId:id,jobId:id,nodeId:"dub-1",ownerId,projectId,sourceAssetId:id,providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",targetLanguage:"es",sourceAudioSeconds:4,requestHash:"a".repeat(64),maximumUsd:0.2});
 assert.deepEqual(result,{recorded:true,taskId:id,replayed:false});
 assert.match(call.sql,/register_workflow_dubbing_task_v2/);
 assert.equal(call.values[3],ownerId);assert.equal(call.values[6],"proj_1234567890");assert.equal(call.values[10],4);
});

test("returns only a tenant-scoped dubbing task",async()=>{
 let call;
 const task={provider:"elevenlabs",ownerId,projectScopeId:projectId,providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",reservationId:id,state:"submitted"};
 const repository=createNeonWorkflowDubbingRepository({pool:{async query(sql,values){call={sql,values};return{rows:[{task}]};}}});
 assert.deepEqual(await repository.getDubbingTask({providerProjectId:task.providerProjectId,providerLanguageId:task.providerLanguageId,ownerId,projectScopeId:projectId}),task);
 assert.match(call.sql,/get_workflow_dubbing_task_v1/);
});

test("maps completion claim and renewal receipts",async()=>{
 let callIndex=0;
 const repository=createNeonWorkflowDubbingRepository({pool:{async query(sql,values){callIndex++;return{rows:callIndex===1?[{claimed:true,claim_token:token,attempt_count:2,output_asset_id:id,subtitle_asset_id:null}]:[{renewed:true}]};}}});
 const claim=await repository.claimDubbingCompletion({providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",ownerId,projectScopeId:projectId,workerId:"worker-1"});
 assert.deepEqual(claim,{claimed:true,claimToken:token,attemptCount:2,outputAssetId:id,subtitleAssetId:null});
 assert.equal(await repository.renewDubbingLease({providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",ownerId,projectScopeId:projectId,workerId:"worker-1",claimToken:token}),true);
});

test("checkpoints and terminal state transitions fail closed when lease RPCs reject",async()=>{
 const repository=createNeonWorkflowDubbingRepository({pool:{async query(sql){return{rows:[{checkpointed:false,updated:false}]};}}});
 await assert.rejects(()=>repository.checkpointDubbingOutput({providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",ownerId,projectScopeId:projectId,workerId:"worker-1",claimToken:token,assetId:id}),e=>e.code==="WORKFLOW_DUBBING_CHECKPOINT_REJECTED");
 await assert.rejects(()=>repository.markDubbingState({providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",ownerId,projectScopeId:projectId,workerId:"worker-1",claimToken:token,state:"completed"}),e=>e.code==="WORKFLOW_DUBBING_STATE_LEASE_LOST");
});

test("ingests verified provider events and maps inbox claims",async()=>{
 let calls=0;
 const repository=createNeonWorkflowDubbingRepository({pool:{async query(sql,values){calls++;return{rows:calls===1?[{accepted:true,replayed:false,event_id:id}]:[{id,claim_token:token,owner_id:ownerId,project_id:projectId,event_type:"dubbing_language_completed",provider_project_id:"proj_1234567890",provider_language_id:"lang_1234567890",attempt_count:1}]};}}});
 const receipt=await repository.ingest({provider:"elevenlabs",eventHash:"a".repeat(64),eventType:"dubbing_language_completed",providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",eventTimestamp:1,eventData:{type:"dubbing_language_completed"}});
 assert.deepEqual(receipt,{accepted:true,replayed:false,eventId:id});
 const event=await repository.claimWebhook("worker-1");
 assert.equal(event.claimToken,token);assert.equal(event.ownerId,ownerId);assert.equal(event.providerLanguageId,"lang_1234567890");
});

test("readiness checks every required workflow dubbing and webhook RPC",async()=>{
 const repository=createNeonWorkflowDubbingRepository({pool:{async query(){return{rows:[{tasks_ready:true,inbox_ready:true,active_language_index_ready:true,billable_usage_ready:true,register_ready:true,lookup_ready:true,node_lookup_ready:true,financial_evidence_ready:true,completion_ready:true,completion_renew_ready:true,checkpoint_ready:true,completion_finish_ready:true,webhook_ingest_ready:true,webhook_claim_ready:true,webhook_renew_ready:true,webhook_finish_ready:true}]};}}});
 assert.equal((await repository.checkReadiness()).ready,true);
});

test("looks up an existing dubbing task by immutable workflow node before provider resubmission",async()=>{
 let call;
 const task={provider:"elevenlabs",ownerId,projectScopeId:projectId,runId:id,nodeId:"dub-1",providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",state:"submitted"};
 const repository=createNeonWorkflowDubbingRepository({pool:{async query(sql,values){call={sql,values};return{rows:[{task}]};}}});
 assert.deepEqual(await repository.getDubbingTaskByNode({runId:id,nodeId:"dub-1",ownerId,projectId}),task);
 assert.match(call.sql,/get_workflow_dubbing_task_by_node_v1/);
 assert.deepEqual(call.values,[id,"dub-1",ownerId,projectId]);
});

test("loads original dubbing rate-card evidence by immutable task reservation and exact tenant scope",async()=>{
 let call;
 const pricingEvidence={sourceFingerprint:"a".repeat(64),rateCardVersion:"dubbing-v1",rateCardSnapshot:{
  provider:"elevenlabs",model:"dubbing_v2",currency:"USD",version:"dubbing-v1",rates:{audioMinuteMinor:220}
 }};
 const evidence={runId:id,jobId:id,nodeId:"dub-1",ownerId,projectId,reservationId:id,provider:"elevenlabs",
  model:"dubbing_v2",currency:"USD",requestHash:"b".repeat(64),reservedAmount:"3.000000",
  reservationState:"reserved",quoteState:"reserved",approvalConsumedAt:"2026-12-07T00:00:00.000Z",pricingEvidence};
 const repository=createNeonWorkflowDubbingRepository({pool:{async query(sql,values){call={sql,values};return{rows:[{evidence}]};}}});
 const result=await repository.getDubbingFinancialEvidence({runId:id,nodeId:"dub-1",ownerId,projectId,reservationId:id});
 assert.deepEqual(result,evidence);
 assert.match(call.sql,/get_workflow_dubbing_financial_evidence_v1/);
 assert.deepEqual(call.values,[id,"dub-1",ownerId,projectId,id]);
});

test("rejects malformed scope before looking up dubbing financial evidence",async()=>{
 let called=false;
 const repository=createNeonWorkflowDubbingRepository({pool:{async query(){called=true;return{rows:[]};}}});
 await assert.rejects(repository.getDubbingFinancialEvidence({runId:"bad",nodeId:"dub-1",ownerId,projectId,reservationId:id}),/canonical run/);
 assert.equal(called,false);
});

test("rejects cross-tenant or incomplete persisted dubbing quote evidence",async()=>{
 const repository=createNeonWorkflowDubbingRepository({pool:{async query(){return{rows:[{evidence:{
  runId:id,nodeId:"dub-1",ownerId,projectId:"99999999-9999-4999-8999-999999999999",reservationId:id,
  provider:"elevenlabs",model:"dubbing_v2",currency:"USD",requestHash:"b".repeat(64),reservedAmount:"3",
  reservationState:"reserved",quoteState:"reserved",approvalConsumedAt:"2026-12-07T00:00:00.000Z",pricingEvidence:{}
 }}]};}}});
 await assert.rejects(repository.getDubbingFinancialEvidence({runId:id,nodeId:"dub-1",ownerId,projectId,reservationId:id}),/cross-tenant/);
});

test("registers regeneration tasks with provider-confirmed billable seconds",async()=>{
 let call;
 const repository=createNeonWorkflowDubbingRepository({pool:{async query(sql,values){call={sql,values};return{rows:[{task_id:id,replayed:false}]};}}});
 const result=await repository.registerTask({runId:id,jobId:id,nodeId:"regen-fr-1",ownerId,projectId,sourceAssetId:id,
  providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",targetLanguage:"fr",sourceAudioSeconds:60,
  billableAudioSeconds:12.5,requestHash:"b".repeat(64),maximumUsd:0.5,operation:"dubbing.language.regenerate"});
 assert.equal(result.recorded,true);
 assert.match(call.sql,/register_workflow_dubbing_task_v2/);
 assert.equal(call.values[13],"dubbing.language.regenerate");assert.equal(call.values[14],12.5);
});

test("rejects invalid regeneration usage before reaching PostgreSQL",async()=>{
 let calls=0;
 const repository=createNeonWorkflowDubbingRepository({pool:{async query(){calls++;return{rows:[{task_id:id,replayed:false}]};}}});
 await assert.rejects(()=>repository.registerTask({runId:id,jobId:id,nodeId:"regen-bad",ownerId,projectId,sourceAssetId:id,
  providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",targetLanguage:"fr",sourceAudioSeconds:60,
  billableAudioSeconds:61,requestHash:"b".repeat(64),maximumUsd:0.5,operation:"dubbing.language.regenerate"}),
  error=>error.code==="WORKFLOW_DUBBING_USAGE_INVALID");
 assert.equal(calls,0);
});
