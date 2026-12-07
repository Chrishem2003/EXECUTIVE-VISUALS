import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowHeyGenTranslationLifecycle} from "../neon-workflow-heygen-translation-lifecycle.mjs";

const ownerId="11111111-1111-4111-8111-111111111111",projectId="22222222-2222-4222-8222-222222222222";
const taskId="33333333-3333-4333-8333-333333333333",assetId="44444444-4444-4444-8444-444444444444";
const subtitleAssetId="55555555-5555-4555-8555-555555555555",claimToken="66666666-6666-4666-8666-666666666666";
const task={id:taskId,provider:"heygen",providerTranslationId:"translation_123456",ownerId,projectScopeId:projectId,
 runId:"77777777-7777-4777-8777-777777777777",jobId:"88888888-8888-4888-8888-888888888888",nodeId:"translate-1",
 sourceAssetId:"99999999-9999-4999-8999-999999999999",reservationId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
 targetLanguage:"Spanish (Spain)",targetLanguageCount:1,sourceVideoSeconds:60,requestHash:"a".repeat(64),maximumUsd:2,state:"processing"};
const lease={taskId,providerTranslationId:task.providerTranslationId,ownerId,projectScopeId:projectId,claimToken,attemptCount:1};
function lifecycle({providerTask={status:"completed",videoUrl:"https://cdn.heygen.com/result.mp4",captionUrl:"https://cdn.heygen.com/result.srt"},actualAmount=1,taskOverride={},tasksOverride=null,settlementResult={settled:true,evidenceId:"node-settlement-1",evidenceReference:"ledger:node:1"}}={}){
 const events=[],finishes=[],checkpoints=[],nodeSettlements=[];
 const repository={
  getTask:async()=>({...task,...taskOverride}),
  getTasksByNode:async()=>tasksOverride||[{...task,state:"output_ingested",outputAssetId:assetId,subtitleAssetId,actualAmount,evidenceId:"evidence-1",
   evidenceReference:"heygen:receipt:1",currency:"USD"}],
  checkpointOutput:async input=>{checkpoints.push(input);return true;},
  finishCompletion:async input=>{finishes.push(input);return true;},
  finishNodeSettlement:async input=>{nodeSettlements.push(input);return true;},
  renewCompletion:async()=>true
 };
 const gateway={getTranslation:async()=>providerTask,downloadTranslationCaption:async()=>({buffer:Buffer.from(["1","00:00:00,000 --> 00:00:01,000","Hola",""].join(String.fromCharCode(10))),mediaType:"application/x-subrip"})};
 const instance=createNeonWorkflowHeyGenTranslationLifecycle({gateway,repository,
  ingestVideoOutput:async input=>{events.push(["video",input]);return{assetId};},
  publishTranslationSubtitle:async input=>{events.push(["subtitle",input]);return{assetId:subtitleAssetId};},
  resolveActualCost:async input=>{events.push(["cost",input]);return{amount:actualAmount,currency:"USD",evidenceId:"evidence-1",evidenceReference:"heygen:receipt:1"};},
  settleOperation:async input=>{events.push(["settle",input]);return settlementResult;}
 });
 return{instance,events,finishes,checkpoints,nodeSettlements};
}

test("completed HeyGen translations are privately ingested, captioned and settled under the original reservation",async()=>{
 const {instance,events,finishes,checkpoints,nodeSettlements}=lifecycle();
 const result=await instance.completeClaimedTranslation({lease,workerId:"translation-worker-1"});
 assert.equal(result.status,"completed");
 assert.equal(result.assetIds[0],assetId);
 assert.equal(result.subtitleAssetIds[0],subtitleAssetId);
 assert.equal(result.settled,true);
 assert.equal(events[0][0],"video");
 assert.equal(events[0][1].ownerId,ownerId);
 assert.equal(events[1][0],"subtitle");
 assert.equal(events[2][0],"cost");
 assert.equal(events[2][1].reservationId,task.reservationId);
 assert.equal(events[3][0],"settle");
 assert.equal(events[3][1].idempotencyKey,"workflow:"+task.runId+":"+task.nodeId);
 assert.equal(checkpoints.length,1);
 assert.equal(checkpoints[0].assetId,assetId);
 assert.equal(finishes.at(-1).state,"output_ingested");
 assert.equal(finishes.at(-1).evidenceId,"evidence-1");
 assert.equal(nodeSettlements.length,1);
 assert.equal(nodeSettlements[0].settlementId,"node-settlement-1");
});

test("pending HeyGen translation releases its lease without downloading or settling output",async()=>{
 const {instance,events,finishes}=lifecycle({providerTask:{status:"processing",videoUrl:null}});
 const result=await instance.completeClaimedTranslation({lease,workerId:"translation-worker-1"});
 assert.equal(result.status,"processing");
 assert.equal(finishes.at(-1).state,"processing");
 assert.equal(events.length,0);
});

test("failed HeyGen translation is held for financial reconciliation",async()=>{
 const {instance,events,finishes}=lifecycle({providerTask:{status:"failed",failureCode:"provider_failed"}});
 const result=await instance.completeClaimedTranslation({lease,workerId:"translation-worker-1"});
 assert.equal(result.status,"failed");
 assert.equal(finishes.at(-1).state,"reconciliation_required");
 assert.equal(finishes.at(-1).errorCode,"provider_failed");
 assert.equal(events.length,0);
});

test("completed provider tasks without an output URL cannot be marked completed",async()=>{
 const {instance,events,finishes}=lifecycle({providerTask:{status:"completed",videoUrl:null}});
 const result=await instance.completeClaimedTranslation({lease,workerId:"translation-worker-1"});
 assert.equal(result.status,"reconciliation_required");
 assert.equal(finishes.at(-1).errorCode,"HEYGEN_TRANSLATION_OUTPUT_URL_MISSING");
 assert.equal(events.length,0);
});

test("actual provider cost above the approved ceiling cannot settle a translation",async()=>{
 const {instance,events,finishes}=lifecycle({actualAmount:2.5});
 await assert.rejects(()=>instance.completeClaimedTranslation({lease,workerId:"translation-worker-1"}),
  error=>error.code==="HEYGEN_TRANSLATION_COST_EVIDENCE_INVALID");
 assert.equal(events.some(item=>item[0]==="settle"),false);
 assert.equal(finishes.at(-1).state,"reconciliation_required");
});

test("completed HeyGen translation replay returns its settled private asset without provider calls",async()=>{
 let providerCalls=0;

 const gatewayOnly={getTranslation:async()=>{providerCalls++;},downloadTranslationCaption:async()=>({buffer:Buffer.from(""),mediaType:"application/x-subrip"})};
 const replay=createNeonWorkflowHeyGenTranslationLifecycle({gateway:gatewayOnly,
  repository:{getTask:async()=>({...task,state:"completed",outputAssetId:assetId,subtitleAssetId,actualAmount:0.4,
   currency:"USD",evidenceId:"evidence-1",evidenceReference:"heygen:receipt:1",nodeSettlementId:"node-settlement-1",
   nodeSettlementReference:"ledger:node:1",nodeActualAmount:0.4}),
   getTasksByNode:async()=>[],checkpointOutput:async()=>true,finishCompletion:async()=>true,
   finishNodeSettlement:async()=>true,renewCompletion:async()=>true},
  ingestVideoOutput:async()=>{throw new Error("replay must not ingest");},
  resolveActualCost:async()=>({}),settleOperation:async()=>({settled:true})});
 const result=await replay.completeClaimedTranslation({lease,workerId:"translation-worker-1"});
 assert.equal(result.replayed,true);
 assert.equal(result.assetId,assetId);
 assert.equal(providerCalls,0);
});

test("multilingual node waits for every language output before charging the shared reservation",async()=>{
 const tasks=[{...task,targetLanguageCount:2,state:"output_ingested",outputAssetId:assetId,actualAmount:1,
  evidenceId:"evidence-1",evidenceReference:"receipt:1",currency:"USD"},
  {...task,providerTranslationId:"translation_654321",targetLanguage:"French (France)",targetLanguageCount:2,state:"processing",
   outputAssetId:null,actualAmount:null,evidenceId:null,evidenceReference:null}];
 const {instance,events,finishes}=lifecycle({taskOverride:{targetLanguageCount:2},tasksOverride:tasks});
 const result=await instance.completeClaimedTranslation({lease,workerId:"translation-worker-1"});
 assert.equal(result.status,"output_ingested");
 assert.equal(events.some(item=>item[0]==="settle"),false);
 assert.equal(finishes.at(-1).state,"output_ingested");
});

test("multilingual node refuses aggregate actual costs above its single approved reservation",async()=>{
 const tasks=[{...task,targetLanguageCount:2,state:"output_ingested",outputAssetId:assetId,actualAmount:1.2,
  evidenceId:"evidence-1",evidenceReference:"receipt:1",currency:"USD"},
  {...task,providerTranslationId:"translation_654321",targetLanguage:"French (France)",targetLanguageCount:2,state:"output_ingested",
   outputAssetId:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",actualAmount:1.2,evidenceId:"evidence-2",
   evidenceReference:"receipt:2",currency:"USD"}];
 const {instance,events}=lifecycle({actualAmount:1.2,taskOverride:{targetLanguageCount:2},tasksOverride:tasks});
 await assert.rejects(()=>instance.completeClaimedTranslation({lease,workerId:"translation-worker-1"}),
  error=>error.code==="HEYGEN_TRANSLATION_NODE_COST_EXCEEDS_RESERVATION");
 assert.equal(events.some(item=>item[0]==="settle"),false);
});
