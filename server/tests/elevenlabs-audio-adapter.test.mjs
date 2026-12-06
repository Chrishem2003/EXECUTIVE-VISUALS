import test from "node:test";
import assert from "node:assert/strict";
import { createElevenLabsAudioAdapter } from "../elevenlabs-audio-adapter.mjs";

const OWNER="123e4567-e89b-42d3-a456-426614174000",PROJECT="123e4567-e89b-42d3-a456-426614174001";
const RATE={version:"elevenlabs-2026-12",sourceUrl:"https://elevenlabs.io/pricing"};
function governed(overrides={}){
 const calls={provider:[],journal:[],states:[],ingest:[],settle:[],release:[],voice:[],dubbing:[]};
 const adapter=createElevenLabsAudioAdapter({
  apiKey:"test-api-key",enabled:true,allowRemote:true,rateCard:RATE,
  fetchImpl:async(url,options)=>{calls.provider.push({url,options});return new Response(new Uint8Array([1,2,3,4]),{status:200,headers:{"content-type":"audio/mpeg"}});},
  authorizeAndReserve:async(input)=>{calls.reserve=input;return{approved:true,operation:input.operation,reservationId:"reservation-001",quoteId:"quote-001",customerCreditsReserved:true,providerBudgetReserved:true,providerCostCeilingUsd:0.5,commercialPolicySnapshot:{provider:"elevenlabs",model:input.input.modelId||(input.operation==="dubbing.create"?"dubbing_v2":"eleven_multilingual_v2"),operation:input.operation,targetGrossMargin:0.6,creditsPerUsd:1000}};},
  settleActualCost:async(input)=>{calls.settle.push(input);return{settled:true,customerCreditsSettled:true,providerBudgetSettled:true,reference:"settlement-001"};},
  releaseReservation:async(input)=>{calls.release.push(input);return{released:true};},
  resolveVoice:async(input)=>{calls.voice.push(input);return{authorized:true,consentVerified:true,voiceId:input.voiceId};},
  ingestPrivateAudio:async(input)=>{calls.ingest.push(input);return{assetId:"asset-001"};},
  recordAudioSubmission:async(input)=>{calls.journal.push(input);return{created:true,id:"audio-row-001"};},
  markAudioSubmission:async(input)=>{calls.states.push(input);return{state:input.state};},
  resolveAuthorizedAsset:async(input)=>({authorized:true,downloadUrl:"https://storage.googleapis.com/private-bucket/source.wav",durationSeconds:30,assetId:input.assetId}),
  recordDubbingSubmission:async(input)=>{calls.dubbing.push(input);return{created:true,id:"dubbing-row-001"};},
  persistDubbingTask:async(input)=>{calls.dubbing.push(input);return{state:"submitted"};},
  getDubbingTask:async()=>({provider:"elevenlabs",reservationId:"reservation-001",ownerId:OWNER,sourceAudioSeconds:30,sourceAssetId:"source-asset",requestHash:"a".repeat(64),providerCostCeilingUsd:0.5,state:"submitted"}),
  claimDubbingCompletion:async()=>({claimed:true}),
  markDubbingState:async(input)=>{calls.dubbing.push(input);return{state:input.state};},
  ...overrides
 });
 return{adapter,calls};
}

test("speech generation reserves both budgets, journals before provider call, ingests privately and settles actual usage",async()=>{
 const {adapter,calls}=governed();
 const result=await adapter.generateSpeech({ownerId:OWNER,projectId:PROJECT,text:"A short narrated line.",voiceId:"voice-001"});
 assert.equal(result.assetId,"asset-001");assert.equal(result.settlement.settled,true);
 assert.equal(calls.reserve.operation,"speech.generate");
 assert.equal(calls.reserve.input.ownerId,OWNER);assert.equal(calls.reserve.input.projectId,PROJECT);
 assert.equal(calls.journal.length,1);assert.equal(calls.journal[0].state,"submitting");
 assert.equal(calls.provider.length,1);assert.equal(calls.states[0].state,"processing");assert.equal(calls.states[1].state,"completed");
 assert.equal(calls.ingest[0].ownerId,OWNER);assert.equal(calls.ingest[0].projectId,PROJECT);
 assert.equal(calls.settle[0].providerCostCeilingUsd,0.5);assert.equal(calls.release.length,0);
});

test("speech generation fails before reservation when voice consent or project scope is missing",async()=>{
 const noConsent=governed({resolveVoice:async input=>({authorized:true,consentVerified:false,voiceId:input.voiceId})});
 await assert.rejects(()=>noConsent.adapter.generateSpeech({ownerId:OWNER,projectId:PROJECT,text:"Hello",voiceId:"voice-001"}),e=>e.code==="ELEVENLABS_VOICE_CONSENT_REQUIRED");
 assert.equal(noConsent.calls.provider.length,0);assert.equal(noConsent.calls.reserve,undefined);
 const invalidScope=governed();
 await assert.rejects(()=>invalidScope.adapter.generateSpeech({ownerId:OWNER,projectId:"not-a-uuid",text:"Hello",voiceId:"voice-001"}),e=>e.code==="ELEVENLABS_PROJECT_SCOPE_REQUIRED");
 assert.equal(invalidScope.calls.provider.length,0);
});

test("ambiguous network failure keeps the reservation and journals reconciliation",async()=>{
 const {adapter,calls}=governed({fetchImpl:async()=>{throw new Error("socket reset");}});
 await assert.rejects(()=>adapter.generateSpeech({ownerId:OWNER,projectId:PROJECT,text:"Hello",voiceId:"voice-001"}),e=>e.code==="ELEVENLABS_UNAVAILABLE");
 assert.equal(calls.release.length,0);
 assert.equal(calls.states.at(-1).state,"reconciliation_required");
});

test("provider 4xx rejection releases the reservation only after the journal is marked failed",async()=>{
 const {adapter,calls}=governed({fetchImpl:async()=>new Response("{}",{status:400})});
 await assert.rejects(()=>adapter.generateSpeech({ownerId:OWNER,projectId:PROJECT,text:"Hello",voiceId:"voice-001"}),e=>e.code==="ELEVENLABS_REQUEST_REJECTED");
 assert.equal(calls.states.at(-1).state,"failed");
 assert.equal(calls.release.length,1);
});

test("duplicate pre-submission journal prevents a second provider call and never releases the existing reservation",async()=>{
 const {adapter,calls}=governed({recordAudioSubmission:async()=>({created:false})});
 await assert.rejects(()=>adapter.generateSpeech({ownerId:OWNER,projectId:PROJECT,text:"Hello",voiceId:"voice-001"}),e=>e.code==="ELEVENLABS_SUBMISSION_REPLAY");
 assert.equal(calls.provider.length,0);assert.equal(calls.release.length,0);
});

test("sound-effect generation is project scoped and uses the same governed submission pipeline",async()=>{
 const {adapter,calls}=governed();
 const result=await adapter.generateSoundEffect({ownerId:OWNER,projectId:PROJECT,prompt:"Soft cinematic whoosh",durationSeconds:4});
 assert.equal(result.operation,"sound_effect.generate");assert.equal(result.assetId,"asset-001");
 assert.equal(calls.journal[0].operation,"sound_effect.generate");assert.equal(calls.ingest[0].projectId,PROJECT);
});

test("dubbing creation persists the exact provider cost ceiling before submission",async()=>{
 const {adapter,calls}=governed({fetchImpl:async(url,options)=>{
  calls.provider.push({url,options});
  return new Response(JSON.stringify({project_id:"dub-project-1",language_ids:["dub-language-1"]}),{status:200});
 }});
 const result=await adapter.createDubbing({ownerId:OWNER,projectId:PROJECT,sourceAssetId:"source-asset-1",targetLanguage:"fr"});
 assert.equal(result.status,"queued");assert.equal(result.projectId,"dub-project-1");
 assert.equal(calls.dubbing[0].providerCostCeilingUsd,0.5);
});

test("dubbing completion ingests private WAV output and settles within the stored cost ceiling",async()=>{
 const calls={};
 const {adapter}=governed({
  fetchImpl:async(url)=>{
   if(url.endsWith("/v1/dubbing/project/dub-project-1"))return new Response(JSON.stringify({status:"completed"}),{status:200});
   if(url.endsWith("/v1/dubbing/project/dub-project-1/language/dub-language-1"))return new Response(JSON.stringify({status:"completed",target_language:"fr",outputs:{lossless_audio:"https://storage.googleapis.com/private-bucket/dub.wav"}}),{status:200});
   return new Response(new Uint8Array([1,2,3]),{status:200});
  },
  getDubbingTask:async()=>({provider:"elevenlabs",reservationId:"reservation-001",ownerId:OWNER,sourceAudioSeconds:30,sourceAssetId:"source-asset-1",requestHash:"a".repeat(64),providerCostCeilingUsd:0.5,state:"submitted"}),
  ingestPrivateAudio:async input=>{calls.ingest=input;return{assetId:"dubbed-asset-1"};},
  settleActualCost:async input=>{calls.settle=input;return{settled:true,customerCreditsSettled:true,providerBudgetSettled:true};}
 });
 const result=await adapter.completeDubbing({ownerId:OWNER,projectScopeId:PROJECT,projectId:"dub-project-1",languageId:"dub-language-1"});
 assert.equal(result.status,"completed");assert.equal(result.assetId,"dubbed-asset-1");
 assert.equal(calls.ingest.ownerId,OWNER);assert.equal(calls.ingest.projectId,PROJECT);
 assert.equal(calls.settle.providerCostCeilingUsd,0.5);
});
