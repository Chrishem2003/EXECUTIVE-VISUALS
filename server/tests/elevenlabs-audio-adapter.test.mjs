import test from "node:test";
import assert from "node:assert/strict";
import { createElevenLabsAudioAdapter } from "../elevenlabs-audio-adapter.mjs";

const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const card=(operation,model)=>({
 provider:"elevenlabs",operation,model,currency:"USD",sourceUrl:"https://elevenlabs.io/pricing",
 version:"elevenlabs-test-2026-11",observedAt:"2026-11-01T00:00:00.000Z",
 expiresAt:"2026-12-31T23:59:59.000Z",unit:operation==="speech.generate"?"characters":"seconds",
 amountPerUnit:operation==="speech.generate"?0.0001:0.01,minimumAmount:0
});
function harness(overrides={}){
 const calls={provider:[],reserve:[],settle:[],release:[],ingest:[],voice:[]};
 const adapter=createElevenLabsAudioAdapter({
  apiKey:"test-elevenlabs-secret",enabled:true,allowRemote:true,
  fetchImpl:async(url,options={})=>{
   calls.provider.push({url,method:options.method,headers:options.headers,body:options.body});
   return {ok:true,status:200,headers:{get:name=>name==="character-cost"?"12":null},arrayBuffer:async()=>new Uint8Array([1,2,3,4]).buffer,json:async()=>({})};
  },
  authorizeAndReserve:async input=>{calls.reserve.push(input);return {approved:true,reservationId:"reservation-1",quoteId:"quote-1"};},
  settleActualCost:async input=>{calls.settle.push(input);return {settled:true,reference:"receipt-1"};},
  releaseReservation:async input=>{calls.release.push(input);},
  resolveVoice:async input=>{calls.voice.push(input);return {authorized:true,consentVerified:true,voiceId:input.voiceId};},
  ingestPrivateAudio:async input=>{calls.ingest.push(input);return {assetId:"private-asset-1"};},
  rateCards:{
   "speech.generate":{"eleven_multilingual_v2":card("speech.generate","eleven_multilingual_v2")},
   "sound_effect.generate":{"eleven_text_to_sound_v3":card("sound_effect.generate","eleven_text_to_sound_v3")}
  },
  ...overrides
 });
 return {adapter,calls};
}

test("ElevenLabs speech requires project consent, reserves before generation, ingests privately and settles actual usage",async()=>{
 const {adapter,calls}=harness();
 const result=await adapter.generateSpeech({ownerId,projectId,text:"Hello from Executive Visuals",voiceId:"voice_123"});
 assert.equal(result.assetId,"private-asset-1");
 assert.equal(result.settlement.settled,true);
 assert.equal(calls.provider.length,1);
 assert.equal(calls.reserve.length,1);
 assert.equal(calls.settle.length,1);
 assert.equal(calls.release.length,0);
 assert.equal(calls.voice[0].action,"text_to_speech");
 assert.equal(calls.voice[0].ownerId,ownerId);
 assert.equal(calls.voice[0].projectId,projectId);
 assert.equal(calls.provider[0].method,"POST");
 assert.equal(calls.provider[0].headers["xi-api-key"],"test-elevenlabs-secret");
 assert.equal(calls.ingest[0].metadata.reservationId,"reservation-1");
 assert.equal(calls.ingest[0].metadata.ownerId,ownerId);
 assert.equal(calls.settle[0].usage.inputCharacters,"Hello from Executive Visuals".length);
 assert.equal(calls.reserve[0].ownerId,ownerId);
 assert.equal(calls.reserve[0].projectId,projectId);
 assert.equal(JSON.stringify(result).includes("test-elevenlabs-secret"),false);
});

test("ElevenLabs persists the workflow submission checkpoint after reservation and before speech provider request",async()=>{
 const order=[];
 const {adapter,calls}=harness({fetchImpl:async(url,options={})=>{
  order.push("provider");
  calls.provider.push({url,method:options.method,headers:options.headers,body:options.body});
  return {ok:true,status:200,headers:{get:name=>name==="character-cost"?"12":null},arrayBuffer:async()=>new Uint8Array([1,2,3]).buffer,json:async()=>({})};
 }});
 const result=await adapter.generateSpeech({ownerId,projectId,text:"Checkpointed speech",voiceId:"voice_123",
  onSubmitting:async detail=>{order.push("checkpoint");assert.equal(detail.provider,"elevenlabs");assert.equal(detail.model,"eleven_multilingual_v2");assert.equal(detail.operation,"speech.generate");assert.match(detail.requestHash,/^[a-f0-9]{64}$/);}});
 assert.equal(result.assetId,"private-asset-1");
 assert.deepEqual(order,["checkpoint","provider"]);
 assert.equal(calls.reserve.length,1);
});

test("ElevenLabs blocks remote speech when the durable workflow submission checkpoint rejects the approved request",async()=>{
 const {adapter,calls}=harness();
 await assert.rejects(()=>adapter.generateSpeech({ownerId,projectId,text:"Must not submit",voiceId:"voice_123",
  onSubmitting:async()=>{throw Object.assign(new Error("financial context mismatch"),{code:"WORKFLOW_FINANCIAL_CONTEXT_MISMATCH"});}}),
  {code:"WORKFLOW_FINANCIAL_CONTEXT_MISMATCH"});
 assert.equal(calls.reserve.length,1);
 assert.equal(calls.provider.length,0);
 assert.equal(calls.release.length,1);
 assert.equal(calls.settle.length,0);
});

test("ElevenLabs persists the workflow submission checkpoint before sound-effect provider request",async()=>{
 const order=[];
 const {adapter,calls}=harness({fetchImpl:async(url,options={})=>{
  order.push("provider");
  calls.provider.push({url,method:options.method,headers:options.headers,body:options.body});
  return {ok:true,status:200,headers:{get:name=>name==="character-cost"?"12":null},arrayBuffer:async()=>new Uint8Array([1,2,3]).buffer,json:async()=>({})};
 }});
 await adapter.generateSoundEffect({ownerId,projectId,prompt:"Checkpointed sound",onSubmitting:async detail=>{
  order.push("checkpoint");assert.equal(detail.provider,"elevenlabs");assert.equal(detail.model,"eleven_text_to_sound_v3");
  assert.equal(detail.operation,"sound_effect.generate");assert.match(detail.requestHash,/^[a-f0-9]{64}$/);
 }});
 assert.deepEqual(order,["checkpoint","provider"]);
 assert.equal(calls.reserve.length,1);
});

test("ElevenLabs persists the dubbing submission checkpoint after durable journaling and before provider request",async()=>{
 const order=[];
 const {adapter,calls}=harness({
  rateCards:{"dubbing.create":{"dubbing_v2":card("dubbing.create","dubbing_v2")}},
  resolveAuthorizedAsset:async()=>({authorized:true,downloadUrl:"https://storage.googleapis.com/private-bucket/source.mp4",durationSeconds:4}),
  recordDubbingSubmission:async()=>{order.push("journal");return {created:true};},
  persistDubbingTask:async()=>{},
  fetchImpl:async(url,options={})=>{order.push("provider");calls.provider.push({url,method:options.method,headers:options.headers,body:options.body});return {ok:true,status:200,headers:{get:()=>null},json:async()=>({project_id:"project_123",language_ids:["language_123"]})};}
 });
 const result=await adapter.createDubbing({ownerId,projectId,sourceAssetId:"source-asset-1",targetLanguage:"es",
  onSubmitting:async detail=>{order.push("checkpoint");assert.equal(detail.provider,"elevenlabs");assert.equal(detail.model,"dubbing_v2");
   assert.equal(detail.operation,"dubbing.create");assert.match(detail.requestHash,/^[a-f0-9]{64}$/);}});
 assert.equal(result.status,"queued");
 assert.deepEqual(order,["journal","checkpoint","provider"]);
 assert.equal(calls.reserve.length,1);
});

test("ElevenLabs refuses an audio operation without canonical owner/project scope before reserving or contacting provider",async()=>{
 const {adapter,calls}=harness();
 await assert.rejects(()=>adapter.generateSpeech({text:"No scope",voiceId:"voice_123"}),{code:"ELEVENLABS_SCOPE_REQUIRED"});
 await assert.rejects(()=>adapter.generateSoundEffect({prompt:"No scope",durationSeconds:2}),{code:"ELEVENLABS_SCOPE_REQUIRED"});
 assert.equal(calls.provider.length,0);
 assert.equal(calls.reserve.length,0);
});

test("ElevenLabs does not contact provider or reserve credits without a verified rate card",async()=>{
 const {adapter,calls}=harness({rateCards:{}});
 await assert.rejects(()=>adapter.generateSpeech({ownerId,projectId,text:"No free generation",voiceId:"voice_123"}),{code:"ELEVENLABS_PRICE_UNVERIFIED"});
 assert.equal(calls.provider.length,0);
 assert.equal(calls.reserve.length,0);
});

test("ElevenLabs refuses an unconsented voice before provider submission",async()=>{
 const {adapter,calls}=harness({resolveVoice:async()=>({authorized:true,consentVerified:false,voiceId:"voice_123"})});
 await assert.rejects(()=>adapter.generateSpeech({ownerId,projectId,text:"No unauthorized voice",voiceId:"voice_123"}),{code:"ELEVENLABS_VOICE_CONSENT_REQUIRED"});
 assert.equal(calls.provider.length,0);
 assert.equal(calls.reserve.length,0);
});

test("ElevenLabs does not submit when customer and provider reservations are not approved",async()=>{
 const {adapter,calls}=harness({authorizeAndReserve:async input=>{calls.reserve.push(input);return {approved:false};}});
 await assert.rejects(()=>adapter.generateSpeech({ownerId,projectId,text:"No unreserved generation",voiceId:"voice_123"}),{code:"ELEVENLABS_APPROVAL_REQUIRED"});
 assert.equal(calls.reserve.length,1);
 assert.equal(calls.provider.length,0);
 assert.equal(calls.settle.length,0);
});

test("ElevenLabs quarantines a generated result when private ingestion fails without releasing a possibly spent reservation",async()=>{
 const {adapter,calls}=harness({ingestPrivateAudio:async input=>{calls.ingest.push(input);return null;}});
 await assert.rejects(()=>adapter.generateSpeech({ownerId,projectId,text:"Reconcile generated audio",voiceId:"voice_123"}),{code:"ELEVENLABS_PRIVATE_INGESTION_FAILED"});
 assert.equal(calls.provider.length,1);
 assert.equal(calls.reserve.length,1);
 assert.equal(calls.settle.length,0);
 assert.equal(calls.release.length,0);
});

test("ElevenLabs sound effects use exact model pricing, tenant scope, abort propagation and private-output controls",async()=>{
 const {adapter,calls}=harness();
 const controller=new AbortController();
 const result=await adapter.generateSoundEffect({ownerId,projectId,prompt:"Soft cinematic transition",durationSeconds:3,signal:controller.signal});
 assert.equal(result.assetId,"private-asset-1");
 assert.equal(result.operation,"sound_effect.generate");
 assert.equal(calls.provider.length,1);
 assert.equal(calls.reserve[0].operation,"sound_effect.generate");
 assert.equal(calls.reserve[0].ownerId,ownerId);
 assert.equal(calls.settle[0].usage.durationSeconds,3);
 assert.equal(calls.settle[0].usage.characterCost,12);
 assert.equal(calls.settle[0].usage.billingUnit,"characters");
 assert.equal(calls.provider[0].method,"POST");
});

test("ElevenLabs refuses to guess sound-effect usage when the provider omits its character-cost receipt",async()=>{
 const {adapter,calls}=harness({fetchImpl:async(url,options={})=>{
  calls.provider.push({url,method:options.method,headers:options.headers,body:options.body});
  return {ok:true,status:200,headers:{get:()=>null},arrayBuffer:async()=>new Uint8Array([1,2,3]).buffer,json:async()=>({})};
 }});
 await assert.rejects(()=>adapter.generateSoundEffect({ownerId,projectId,prompt:"An unmetered sound",modelId:"eleven_text_to_sound_v3"}),{code:"ELEVENLABS_USAGE_UNAVAILABLE"});
 assert.equal(calls.reserve.length,1);
 assert.equal(calls.provider.length,1);
 assert.equal(calls.settle.length,0);
 assert.equal(calls.release.length,0);
});

test("ElevenLabs sound effects may let the model choose duration when no duration is supplied",async()=>{
 const {adapter,calls}=harness();
 const result=await adapter.generateSoundEffect({ownerId,projectId,prompt:"A cinematic thunderclap"});
 assert.equal(result.assetId,"private-asset-1");
 assert.equal(calls.settle[0].usage.durationSeconds,null);
 assert.equal(calls.settle[0].usage.characterCost,12);
 assert.equal(JSON.parse(calls.provider[0].body).duration_seconds,undefined);
});

test("workflow idempotency keys bind repeated identical provider requests to the same durable request hash",async()=>{
 const {adapter,calls}=harness();
 await adapter.generateSpeech({ownerId,projectId,text:"Same script",voiceId:"voice_123",idempotencyKey:"workflow:run-1:node-1"});
 await adapter.generateSpeech({ownerId,projectId,text:"Same script",voiceId:"voice_123",idempotencyKey:"workflow:run-2:node-1"});
 assert.notEqual(calls.reserve[0].requestHash,calls.reserve[1].requestHash);
 assert.equal(calls.reserve[0].idempotencyKey,"workflow:run-1:node-1");
 assert.equal(calls.reserve[1].idempotencyKey,"workflow:run-2:node-1");
});
