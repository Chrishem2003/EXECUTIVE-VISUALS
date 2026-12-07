import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowHeyGenTranslationRepository} from "../neon-workflow-heygen-translation-repository.mjs";

const ownerId="11111111-1111-4111-8111-111111111111",projectId="22222222-2222-4222-8222-222222222222";
const id="33333333-3333-4333-8333-333333333333",token="44444444-4444-4444-8444-444444444444";

test("registers a language task through the tenant and reservation-scoped Neon RPC",async()=>{
 let call;
 const repository=createNeonWorkflowHeyGenTranslationRepository({pool:{async query(sql,values){call={sql,values};return{rows:[{task_id:id,replayed:false}]};}}});
 const result=await repository.registerTask({runId:id,jobId:id,nodeId:"translate-1",ownerId,projectId,sourceAssetId:id,reservationId:id,
  providerTranslationId:"translation_123456",targetLanguage:"Spanish (Spain)",targetLanguageCount:1,sourceVideoSeconds:60,requestHash:"a".repeat(64),maximumUsd:2});
 assert.deepEqual(result,{recorded:true,taskId:id,replayed:false});
 assert.match(call.sql,/register_workflow_video_translation_task_v1/);
 assert.equal(call.values[3],ownerId);assert.equal(call.values[6],id);assert.equal(call.values[7],"translation_123456");
 assert.equal(call.values[9],1);assert.equal(call.values[12],2);
});

test("reads the per-language task list for one immutable workflow node",async()=>{
 let call;
 const tasks=[{provider:"heygen",providerTranslationId:"translation_123456",targetLanguage:"es-ES"}];
 const repository=createNeonWorkflowHeyGenTranslationRepository({pool:{async query(sql,values){call={sql,values};return{rows:[{tasks}]};}}});
 assert.deepEqual(await repository.getTasksByNode({runId:id,nodeId:"translate-1",ownerId,projectId}),tasks);
 assert.match(call.sql,/get_workflow_video_translation_tasks_by_node_v1/);
 assert.deepEqual(call.values,[id,"translate-1",ownerId,projectId]);
});

test("claims and renews a tenant-scoped translation completion lease",async()=>{
 let index=0,calls=[];
 const repository=createNeonWorkflowHeyGenTranslationRepository({pool:{async query(sql,values){calls.push({sql,values});index++;
  return{rows:index===1?[{task_id:id,provider_translation_id:"translation_123456",owner_id:ownerId,project_id:projectId,
   claim_token:token,attempt_count:2}]:[{renewed:true}]};}}});
 const claim=await repository.claimNextCompletion("worker-1",90);
 assert.equal(claim.taskId,id);assert.equal(claim.claimToken,token);assert.equal(claim.attemptCount,2);
 assert.equal(await repository.renewCompletion({...claim,workerId:"worker-1",leaseSeconds:90}),true);
 assert.match(calls[0].sql,/claim_next_workflow_video_translation_completion_v1/);
 assert.match(calls[1].sql,/renew_workflow_video_translation_completion_v1/);
});

test("output checkpoint and settlement fail closed when lease RPCs reject",async()=>{
 const repository=createNeonWorkflowHeyGenTranslationRepository({pool:{async query(){return{rows:[{checkpointed:false,updated:false}]};}}});
 await assert.rejects(()=>repository.checkpointOutput({taskId:id,ownerId,projectScopeId:projectId,workerId:"worker-1",claimToken:token,assetId:id}),
  e=>e.code==="WORKFLOW_VIDEO_TRANSLATION_CHECKPOINT_REJECTED");
 await assert.rejects(()=>repository.finishCompletion({taskId:id,ownerId,projectScopeId:projectId,workerId:"worker-1",claimToken:token,state:"completed"}),
  e=>e.code==="WORKFLOW_VIDEO_TRANSLATION_FINISH_REJECTED");
});

test("readiness requires every HeyGen translation task and completion RPC",async()=>{
 const repository=createNeonWorkflowHeyGenTranslationRepository({pool:{async query(){return{rows:[{
  tasks_ready:true,register_ready:true,node_lookup_ready:true,lookup_ready:true,claim_ready:true,renew_ready:true,checkpoint_ready:true,finish_ready:true,node_settlement_ready:true
 }]};}}});
 assert.equal((await repository.checkReadiness()).ready,true);
});

test("records one atomic settlement for the full multilingual node",async()=>{
 let call;
 const repository=createNeonWorkflowHeyGenTranslationRepository({pool:{async query(sql,values){call={sql,values};return{rows:[{settled:true}]};}}});
 assert.equal(await repository.finishNodeSettlement({runId:id,nodeId:"translate-1",ownerId,projectId,
  settlementId:"settlement-1",settlementReference:"ledger:node:1",actualAmount:1.25,currency:"USD"}),true);
 assert.match(call.sql,/finish_workflow_video_translation_node_settlement_v1/);
 assert.deepEqual(call.values,[id,"translate-1",ownerId,projectId,"settlement-1","ledger:node:1",1.25,"USD"]);
});
