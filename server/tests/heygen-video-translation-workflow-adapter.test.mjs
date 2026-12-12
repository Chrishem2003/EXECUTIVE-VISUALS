import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createHeyGenVideoTranslationWorkflowAdapter} from "../heygen-video-translation-workflow-adapter.mjs";

const ownerId="11111111-1111-4111-8111-111111111111",projectId="22222222-2222-4222-8222-222222222222";
const job={id:"job-1",owner_id:ownerId,project_id:projectId};
const run={id:"33333333-3333-4333-8333-333333333333",ownerId,projectId};
const node={id:"translate-1",kind:"video.translate",config:{mode:"precision",targetLanguages:["Spanish (Spain)","French (France)"],sourceDurationSeconds:60}};
const sourceAssetId="44444444-4444-4444-8444-444444444444";
const idempotencyKey="workflow:"+run.id+":"+node.id;
function requestHash(){
 return createHash("sha256").update(JSON.stringify({sourceAssetId,targetLanguages:node.config.targetLanguages,
  inputLanguage:null,mode:"precision",translateAudioOnly:false,speakerCount:null,brandGlossaryId:null,title:null,enableDynamicDuration:true,removeBackgroundMusic:false,enhanceSpeech:false,keepSameFormat:false,startTime:null,endTime:null,sourceDurationSeconds:60})).digest("hex");
}
function adapter(overrides={}){
 const events=[],tasks={};
 const gateway={createTranslation:async input=>{events.push("provider");assert.equal(input.videoUrl,"https://private.example.com/source.mp4?sig=short");return{
  provider:"heygen",status:"queued",translationIds:["translation_123456","translation_654321"],targetLanguages:node.config.targetLanguages
 };},createProofread:async()=>{},getTranslation:async()=>{},getProofread:async()=>{},getProofreadSrt:async()=>{},updateProofreadSrt:async()=>{},generateFromProofread:async()=>{}};
 const callbacks={
  authorizeJob:async()=>true,
  verifyEstimate:async input=>({verified:true,currency:"USD",maximumUsd:2,requestHash:input.requestHash}),
  beginOperation:async()=>({state:"new",reservationId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}),
  markSubmitting:async()=>{events.push("journal");return{recorded:true};},
  recordSubmission:async()=>({recorded:true,reservationId:"reservation-1"}),
  recordTranslationTasks:async input=>{events.push("task-journal");tasks.value=input;return{recorded:true,reservationId:"reservation-1",translationIds:input.translationIds};},
  getExistingTranslationTasks:async()=>null,
  resolveSourceAsset:async()=>({verified:true,url:"https://private.example.com/source.mp4?sig=short",durationSeconds:60,expiresAt:new Date(Date.now()+5*60*1000).toISOString()}),
  markTranslationReconciliation:async input=>{events.push("reconciliation");tasks.reconciliation=input;return true;}
 };
 const {gateway:gatewayOverrides,...callbackOverrides}=overrides;
 return {instance:createHeyGenVideoTranslationWorkflowAdapter({gateway:{...gateway,...gatewayOverrides},...callbacks,...callbackOverrides}),events,tasks};
}

test("HeyGen workflow reserves, journals before submit and durably records each target language",async()=>{
 const {instance,events,tasks}=adapter();
 const result=await instance.createTranslation({ownerId,projectId,job,run,node,sourceAssetId,
  targetLanguages:node.config.targetLanguages,mode:"precision",estimate:{},idempotencyKey});
 assert.deepEqual(events,["journal","provider","task-journal"]);
 assert.equal(result.status,"queued");
 assert.deepEqual(result.translationIds,["translation_123456","translation_654321"]);
 assert.equal(result.reservationId,"reservation-1");
 assert.equal(tasks.value.sourceAssetId,sourceAssetId);
 assert.equal(tasks.value.maximumUsd,2);
 assert.equal(tasks.value.translationIds.length,2);
});

test("HeyGen workflow blocks when exact immutable quote hash does not match the request",async()=>{
 let providerCalls=0;
 const {instance}=adapter({verifyEstimate:async input=>({verified:true,currency:"USD",maximumUsd:2,requestHash:"f".repeat(64)})});
 await assert.rejects(()=>instance.createTranslation({ownerId,projectId,job,run,node,sourceAssetId,
  targetLanguages:node.config.targetLanguages,estimate:{},idempotencyKey}),e=>e.code==="HEYGEN_TRANSLATION_QUOTE_UNVERIFIED");
 assert.equal(providerCalls,0);
});

test("HeyGen workflow rejects cross-tenant scope before quote or provider access",async()=>{
 let quoteCalls=0,providerCalls=0;
 const {instance}=adapter({verifyEstimate:async()=>{quoteCalls++;return{};},gateway:{createTranslation:async()=>{providerCalls++;}}});
 await assert.rejects(()=>instance.createTranslation({ownerId,projectId,job,run:{...run,projectId:"99999999-9999-4999-8999-999999999999"},
  node,sourceAssetId,targetLanguages:node.config.targetLanguages,estimate:{},idempotencyKey}),e=>e.code==="HEYGEN_TRANSLATION_SCOPE_INVALID");
 assert.equal(quoteCalls,0);assert.equal(providerCalls,0);
});

test("HeyGen workflow replays an exact existing task without a second provider request",async()=>{
 let providerCalls=0;
 const existing={provider:"heygen",ownerId,projectScopeId:projectId,requestHash:requestHash(),sourceAssetId,
  targetLanguages:node.config.targetLanguages,translationIds:["translation_123456","translation_654321"],state:"submitted"};
 const {instance}=adapter({getExistingTranslationTasks:async()=>existing,gateway:{createTranslation:async()=>{providerCalls++;}}});
 const result=await instance.createTranslation({ownerId,projectId,job,run,node,sourceAssetId,
  targetLanguages:node.config.targetLanguages,mode:"precision",estimate:{},idempotencyKey});
 assert.equal(result.replayed,true);assert.equal(providerCalls,0);
});

test("HeyGen workflow persists reconciliation when provider submission cannot be durably journaled",async()=>{
 const {instance,events,tasks}=adapter({recordSubmission:async()=>({recorded:false})});
 await assert.rejects(()=>instance.createTranslation({ownerId,projectId,job,run,node,sourceAssetId,
  targetLanguages:node.config.targetLanguages,estimate:{},idempotencyKey}),e=>e.code==="HEYGEN_TRANSLATION_RECEIPT_REQUIRED");
 assert.deepEqual(events,["journal","provider","reconciliation"]);
 assert.equal(tasks.reconciliation.translationIds.length,2);
});

test("HeyGen workflow blocks a missing provider source URL or unmeasured duration",async()=>{
 const {instance}=adapter({resolveSourceAsset:async()=>({verified:false,url:"https://attacker.example/source.mp4",durationSeconds:60,expiresAt:new Date(Date.now()+5*60*1000).toISOString()})});
 await assert.rejects(()=>instance.createTranslation({ownerId,projectId,job,run,node,sourceAssetId,
  targetLanguages:node.config.targetLanguages,estimate:{},idempotencyKey}),e=>e.code==="HEYGEN_TRANSLATION_SOURCE_INVALID");
});

test("workflow adapter can persist one durable task per language through the canonical Neon repository",async()=>{
 const registered=[];
 const repository={registerTask:async input=>{registered.push(input);return{recorded:true,taskId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"};},
  getTasksByNode:async()=>[]};
 const gateway={createTranslation:async()=>({translationIds:["translation_123456","translation_654321"]}),
  createProofread:async()=>{},getTranslation:async()=>{},getProofread:async()=>{},getProofreadSrt:async()=>{},
  updateProofreadSrt:async()=>{},generateFromProofread:async()=>{}};
 const instance=createHeyGenVideoTranslationWorkflowAdapter({gateway,repository,
  authorizeJob:async()=>true,verifyEstimate:async input=>({verified:true,currency:"USD",maximumUsd:2,requestHash:input.requestHash}),
  beginOperation:async()=>({state:"new"}),markSubmitting:async()=>({recorded:true}),recordSubmission:async()=>({recorded:true}),
  resolveSourceAsset:async()=>({verified:true,url:"https://private.example.com/source.mp4?sig=short",durationSeconds:60,
   expiresAt:new Date(Date.now()+5*60*1000).toISOString()}),markTranslationReconciliation:async()=>true});
 const result=await instance.createTranslation({ownerId,projectId,job,run,node,sourceAssetId,
  targetLanguages:node.config.targetLanguages,mode:"precision",estimate:{},idempotencyKey});
 assert.equal(result.status,"queued");
 assert.equal(registered.length,2);
 assert.deepEqual(registered.map(row=>row.targetLanguage),node.config.targetLanguages);
 assert.ok(registered.every(row=>row.providerTranslationId&&row.requestHash===requestHash()));
});

test("workflow adapter replays fully settled per-language task rows as private asset outputs",async()=>{
 const rows=node.config.targetLanguages.map((targetLanguage,index)=>({provider:"heygen",ownerId,projectScopeId:projectId,
  requestHash:requestHash(),sourceAssetId,targetLanguage,providerTranslationId:index===0?"translation_123456":"translation_654321",
  state:"completed",outputAssetId:index===0?"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  subtitleAssetId:null,evidenceId:"evidence-"+index,evidenceReference:"heygen:receipt:"+index,
  nodeSettlementId:"node-settlement-1",nodeSettlementReference:"ledger:node:1",nodeActualAmount:0.45}));
 let providerCalls=0;
 const gateway={createTranslation:async()=>{providerCalls++;},createProofread:async()=>{},getTranslation:async()=>{},getProofread:async()=>{},
  getProofreadSrt:async()=>{},updateProofreadSrt:async()=>{},generateFromProofread:async()=>{}};
 const instance=createHeyGenVideoTranslationWorkflowAdapter({gateway,
  repository:{registerTask:async()=>({recorded:true}),getTasksByNode:async()=>rows},
  authorizeJob:async()=>true,verifyEstimate:async input=>({verified:true,currency:"USD",maximumUsd:2,requestHash:input.requestHash}),
  beginOperation:async()=>({state:"new"}),markSubmitting:async()=>({recorded:true}),recordSubmission:async()=>({recorded:true}),
  resolveSourceAsset:async()=>({verified:true,url:"https://private.example.com/source.mp4?sig=short",durationSeconds:60,
   expiresAt:new Date(Date.now()+5*60*1000).toISOString()}),markTranslationReconciliation:async()=>true});
 const result=await instance.createTranslation({ownerId,projectId,job,run,node,sourceAssetId,
  targetLanguages:node.config.targetLanguages,mode:"precision",estimate:{},idempotencyKey});
 assert.equal(result.status,"completed");
 assert.deepEqual(result.assetIds,rows.map(row=>row.outputAssetId));
 assert.equal(result.settled,true);
 assert.equal(providerCalls,0);
});
