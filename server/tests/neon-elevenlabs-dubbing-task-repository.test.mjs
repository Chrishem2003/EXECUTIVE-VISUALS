import test from "node:test";
import assert from "node:assert/strict";
import { createNeonElevenLabsDubbingTaskRepository } from "../neon-elevenlabs-dubbing-event-repository.mjs";

const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectScopeId="223e4567-e89b-42d3-a456-426614174000";
const assetId="323e4567-e89b-42d3-a456-426614174000";
const taskId="423e4567-e89b-42d3-a456-426614174000";
const leaseToken="523e4567-e89b-42d3-a456-426614174000";
const providerProjectId="proj_123456",languageId="lang_123456",requestHash="a".repeat(64);
function poolWith(responses=[]){
 const calls=[];
 return {calls,pool:{query:async(sql,values)=>{calls.push({sql,values});return responses.shift()||{rows:[]};}}};
}
const task={provider:"elevenlabs",ownerId,projectScopeId,sourceAssetId:assetId,sourceAudioSeconds:42,
 reservationId:"reservation-1",operation:"dubbing.language.create",requestHash,state:"submitted"};

test("Neon task repository journals initial project creation before provider submission",async()=>{
 const {pool,calls}=poolWith([{rows:[{submission_id:taskId,created:true}]}]);
 const repository=createNeonElevenLabsDubbingTaskRepository({pool});
 const result=await repository.recordDubbingSubmission({
  ownerId,projectScopeId,operation:"dubbing.create",requestHash,sourceAssetId:assetId,
  targetLanguage:"fr",sourceLanguage:"en",sourceAudioSeconds:42,quoteId:"quote-1",
  reservationId:"reservation-1",rateCardVersion:"elevenlabs-v2-2026-12"
 });
 assert.equal(result.created,true);assert.equal(result.submissionId,taskId);
 assert.match(calls[0].sql,/record_dubbing_submission_v1/);
 assert.equal(calls[0].values[5],null);assert.equal(calls[0].values[6],null);
});
test("Neon task repository journals additional language and regeneration against provider handles",async()=>{
 const {pool,calls}=poolWith([{rows:[{submission_id:taskId,created:true}]},{rows:[{submission_id:taskId,created:true}]}]);
 const repository=createNeonElevenLabsDubbingTaskRepository({pool});
 await repository.recordDubbingSubmission({ownerId,projectScopeId,operation:"dubbing.language.create",requestHash,sourceAssetId:assetId,providerProjectId,targetLanguage:"fr",sourceAudioSeconds:42,reservationId:"reservation-1",rateCardVersion:"v1"});
 await repository.recordDubbingSubmission({ownerId,projectScopeId,operation:"dubbing.language.regenerate",requestHash,sourceAssetId:assetId,projectId:providerProjectId,languageId,targetLanguage:"fr",sourceAudioSeconds:42,reservationId:"reservation-2",rateCardVersion:"v1"});
 assert.equal(calls[0].values[5],providerProjectId);assert.equal(calls[0].values[6],null);
 assert.equal(calls[1].values[5],providerProjectId);assert.equal(calls[1].values[6],languageId);
});
test("Neon task repository persists provider handles against the immutable request hash",async()=>{
 const {pool,calls}=poolWith([{rows:[{persisted:true}]}]);
 const result=await createNeonElevenLabsDubbingTaskRepository({pool}).persistDubbingTask({ownerId,projectScopeId,projectId:providerProjectId,languageId,requestHash});
 assert.equal(result.persisted,true);assert.match(calls[0].sql,/persist_dubbing_submission_v1/);
 assert.deepEqual(calls[0].values,[ownerId,projectScopeId,requestHash,providerProjectId,languageId]);
});
test("Neon task lookups preserve tenant scope and return only the matching task/project",async()=>{
 const {pool,calls}=poolWith([{rows:[{task} ]},{rows:[{project:{authorized:true,ownerId,projectScopeId,providerProjectId,sourceAssetId:assetId,sourceAudioSeconds:42,state:"ready"}}]}]);
 const repository=createNeonElevenLabsDubbingTaskRepository({pool});
 const found=await repository.getDubbingTask({projectId:providerProjectId,languageId,ownerId,projectScopeId});
 const project=await repository.resolveDubbingProject({providerProjectId,ownerId,projectScopeId});
 assert.equal(found.ownerId,ownerId);assert.equal(project.authorized,true);
 assert.deepEqual(calls[0].values,[providerProjectId,languageId,ownerId,projectScopeId]);
 assert.deepEqual(calls[1].values,[providerProjectId,ownerId,projectScopeId]);
});
test("Neon task repository atomically claims completion and records private publication state",async()=>{
 const {pool,calls}=poolWith([{rows:[{claimed:true}]},{rows:[{changed:true}]}]);
 const repository=createNeonElevenLabsDubbingTaskRepository({pool});
 assert.equal((await repository.claimDubbingCompletion({projectId:providerProjectId,languageId,ownerId,projectScopeId})).claimed,true);
 await repository.markDubbingState({ownerId,projectId:providerProjectId,projectScopeId,languageId,state:"completed",assetId:assetId});
 assert.match(calls[0].sql,/claim_dubbing_completion_v1/);
 assert.match(calls[1].sql,/mark_dubbing_task_state_v1/);
});
test("Neon task repository resolves provider events without accepting browser-supplied tenant identity",async()=>{
 const {pool,calls}=poolWith([{rows:[{task} ]},{rows:[{changed:1} ]}]);
 const repository=createNeonElevenLabsDubbingTaskRepository({pool});
 assert.equal((await repository.findDubbingTaskByProviderIds({providerProjectId,languageId})).ownerId,ownerId);
 assert.equal(await repository.markDubbingProjectState({providerProjectId,state:"ready"}),1);
 assert.match(calls[0].sql,/find_dubbing_task_by_provider_ids_v1/);
 assert.match(calls[1].sql,/mark_dubbing_project_state_v1/);
});
test("Neon task repository maps reconciliation leases and fences their completion",async()=>{
 const row={task_id:taskId,provider:"elevenlabs",owner_id:ownerId,project_scope_id:projectScopeId,
  provider_project_id:providerProjectId,provider_language_id:languageId,source_asset_id:assetId,
  source_audio_seconds:"42",reservation_id:"reservation-1",operation:"dubbing.language.create",
  request_hash:requestHash,rate_card_version:"v1",state:"submitted",lease_token:leaseToken};
 const {pool,calls}=poolWith([{rows:[row]},{rows:[{changed:true}]}]);
 const repository=createNeonElevenLabsDubbingTaskRepository({pool});
 const tasks=await repository.claimDubbingReconciliationBatch({workerId:"dubbing-worker",limit:5,leaseSeconds:600});
 assert.equal(tasks.length,1);assert.equal(tasks[0].ownerId,ownerId);assert.equal(tasks[0].sourceAudioSeconds,42);
 assert.equal(await repository.finishDubbingReconciliationTask({taskId,workerId:"dubbing-worker",leaseToken,status:"completed"}),true);
 assert.match(calls[0].sql,/claim_dubbing_reconciliation_batch_v1/);
 assert.match(calls[1].sql,/finish_dubbing_reconciliation_task_v1/);
});
test("Neon task repository rejects noncanonical tenant scope before SQL",async()=>{
 const {pool,calls}=poolWith();
 const repository=createNeonElevenLabsDubbingTaskRepository({pool});
 await assert.rejects(()=>repository.getDubbingTask({projectId:providerProjectId,languageId,ownerId:"not-a-uuid",projectScopeId}));
 assert.equal(calls.length,0);
});
