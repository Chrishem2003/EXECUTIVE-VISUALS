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
 const calls={provider:[],reserve:[],settle:[],release:[],ingest:[],voice:[],journal:[],persist:[],projectLookup:[],taskLookup:[],completionClaims:[],completionRenewals:[],checkpoints:[],states:[],submissionFailures:[]};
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
  resolveAuthorizedAsset:async input=>({authorized:true,ownerId:input.ownerId,projectId:input.projectId,durationSeconds:4,mediaType:"audio/mpeg",downloadUrl:"https://storage.googleapis.com/private-bucket/audio.mp3"}),
  readPrivateAudio:async input=>({bytes:Buffer.from([0x49,0x44,0x33,0x04]),mimeType:"audio/mpeg",filename:"source.mp3"}),
  resolveDubbingProject:async input=>{calls.projectLookup.push(input);return {authorized:true,ownerId:input.ownerId,projectScopeId:input.projectScopeId,providerProjectId:input.providerProjectId,sourceAssetId:"private-source",sourceAudioSeconds:4,state:"ready"};},
  hasDubbingEnterpriseEntitlement:async()=>true,
  getDubbingTask:async input=>{calls.taskLookup.push(input);return {provider:"elevenlabs",ownerId:input.ownerId,projectScopeId:input.projectScopeId,sourceAssetId:"private-source",sourceAudioSeconds:4,reservationId:"reservation-1",state:"submitted",operation:"dubbing.language.create"};},
  recordDubbingSubmission:async input=>{calls.journal.push(input);return {created:true};},
  persistDubbingTask:async input=>{calls.persist.push(input);return {persisted:true};},
  claimDubbingCompletion:async input=>{calls.completionClaims.push(input);return {claimed:true,claimToken:"523e4567-e89b-42d3-a456-426614174000",attemptCount:1,checkpoint:"none",outputAssetId:null};},
  renewDubbingCompletion:async input=>{calls.completionRenewals.push(input);return true;},
  checkpointDubbingOutput:async input=>{calls.checkpoints.push(input);return {assetId:input.assetId};},
  markDubbingState:async input=>{calls.states.push(input);return {updated:true};},
  markDubbingSubmissionFailure:async input=>{calls.submissionFailures.push(input);return {state:input.state};},
  rateCards:{
   "speech.generate":{"eleven_multilingual_v2":card("speech.generate","eleven_multilingual_v2")},
   "sound_effect.generate":{"eleven_text_to_sound_v3":card("sound_effect.generate","eleven_text_to_sound_v3")},
   "speech_to_text.transcribe":{"scribe_v3":card("speech_to_text.transcribe","scribe_v3")},
   "forced_alignment.create":{"forced-alignment":card("forced_alignment.create","forced-alignment")},
   "dubbing.create":{"dubbing_v2":card("dubbing.create","dubbing_v2")},
   "dubbing.language.create":{"dubbing_v2":card("dubbing.language.create","dubbing_v2")},
   "dubbing.language.regenerate":{"dubbing_v2":card("dubbing.language.regenerate","dubbing_v2")}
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

test("ElevenLabs transcription reads only an authorized private source, returns word timings and settles duration usage",async()=>{
 const {adapter,calls}=harness({fetchImpl:async(url,options={})=>{
  calls.provider.push({url,method:options.method,headers:options.headers,body:options.body});
  return {ok:true,status:200,headers:{get:()=>null},json:async()=>({text:"Hello world",language_code:"en",language_probability:0.99,words:[{text:"Hello",start:0,end:0.4,speaker_id:"speaker_0"},{text:"world",start:0.5,end:0.9,speaker_id:"speaker_0"}]})};
 }});
 const result=await adapter.transcribeAudio({ownerId,projectId,sourceAssetId:"private-source",modelId:"scribe_v3",diarize:true});
 assert.equal(result.transcript,"Hello world");assert.equal(result.words.length,2);assert.equal(result.settlement.settled,true);
 assert.equal(calls.reserve[0].operation,"speech_to_text.transcribe");assert.equal(calls.settle[0].usage.audioSeconds,4);
 assert.match(calls.provider[0].url,/speech-to-text$/);assert.equal(calls.provider[0].method,"POST");
});
test("ElevenLabs forced alignment returns validated word timing and settles source duration",async()=>{
 const {adapter,calls}=harness({fetchImpl:async(url,options={})=>{
  calls.provider.push({url,method:options.method,headers:options.headers,body:options.body});
  return {ok:true,status:200,headers:{get:()=>null},json:async()=>({words:[{text:"Hello",start:0,end:0.5,loss:0.02}],loss:0.02})};
 }});
 const result=await adapter.alignAudio({ownerId,projectId,sourceAssetId:"private-source",text:"Hello"});
 assert.equal(result.words[0].text,"Hello");assert.equal(result.settlement.settled,true);
 assert.equal(calls.reserve[0].operation,"forced_alignment.create");assert.equal(calls.settle[0].usage.audioSeconds,4);
 assert.match(calls.provider[0].url,/forced-alignment$/);
});
test("ElevenLabs transcription refuses a source asset that is not tenant-authorized",async()=>{
 const {adapter,calls}=harness({resolveAuthorizedAsset:async()=>({authorized:false,durationSeconds:4})});
 await assert.rejects(()=>adapter.transcribeAudio({ownerId,projectId,sourceAssetId:"private-source"}),{code:"ELEVENLABS_SOURCE_ASSET_REQUIRED"});
 assert.equal(calls.provider.length,0);assert.equal(calls.reserve.length,0);
});
test("ElevenLabs transcription requires a verified rate card before provider request",async()=>{
 const {adapter,calls}=harness({rateCards:{}});
 await assert.rejects(()=>adapter.transcribeAudio({ownerId,projectId,sourceAssetId:"private-source"}),{code:"ELEVENLABS_PRICE_UNVERIFIED"});
 assert.equal(calls.provider.length,0);assert.equal(calls.reserve.length,0);
});


test("additional dubbing language targets are tenant-scoped, separately quoted, journaled and settled after completion",async()=>{
 const {adapter,calls}=harness({fetchImpl:async(url,options={})=>{
  calls.provider.push({url,method:options.method,headers:options.headers,body:options.body});
  return {ok:true,status:201,headers:{get:()=>null},json:async()=>({language_id:"lang_123456",status:"queued",target_language:"fr"})};
 }});
 const result=await adapter.addDubbingLanguage({providerProjectId:"proj_123456",sourceAssetId:"private-source",targetLanguage:"fr",ownerId,projectId,estimate:{maximumUsd:0.05},idempotencyKey:"dub:fr"});
 assert.equal(result.status,"queued");assert.equal(result.languageId,"lang_123456");
 assert.equal(calls.reserve[0].operation,"dubbing.language.create");
 assert.equal(calls.reserve[0].ownerId,ownerId);assert.equal(calls.reserve[0].projectId,projectId);
 assert.equal(calls.journal[0].reservationId,"reservation-1");
 assert.equal(calls.persist[0].operation,"dubbing.language.create");
 assert.match(calls.provider[0].url,/dubbing\/project\/proj_123456\/language$/);
 assert.deepEqual(JSON.parse(calls.provider[0].body),{target_language:"fr"});
});
test("additional dubbing language refuses unapproved or cross-tenant provider projects before reservation",async()=>{
 const {adapter,calls}=harness({resolveDubbingProject:async()=>({authorized:true,ownerId:"other-owner",projectScopeId:projectId,providerProjectId:"proj_123456",sourceAssetId:"private-source",sourceAudioSeconds:4,state:"ready"})});
 await assert.rejects(()=>adapter.addDubbingLanguage({providerProjectId:"proj_123456",sourceAssetId:"private-source",targetLanguage:"es",ownerId,projectId}),{code:"ELEVENLABS_DUBBING_PROJECT_FORBIDDEN"});
 assert.equal(calls.provider.length,0);assert.equal(calls.reserve.length,0);
});
test("dubbing source transcript access is scoped and validates segment timing",async()=>{
 const {adapter,calls}=harness({fetchImpl:async(url,options={})=>{
  calls.provider.push({url,method:options.method});
  return {ok:true,status:200,headers:{get:()=>null},json:async()=>({language:"en",revision:2,segments:[{id:"segment_123",text:"Hello",speaker_id:"speaker_0",start_s:0,end_s:1}]})};
 }});
 const result=await adapter.getDubbingTranscript({providerProjectId:"proj_123456",ownerId,projectScopeId:projectId});
 assert.equal(result.revision,2);assert.equal(result.segments[0].text,"Hello");
 assert.equal(calls.projectLookup.length,1);assert.match(calls.provider[0].url,/\/transcript$/);
});
test("dubbing translation editing is Enterprise-entitlement gated before provider mutation",async()=>{
 const {adapter,calls}=harness({hasDubbingEnterpriseEntitlement:async()=>false});
 await assert.rejects(()=>adapter.updateDubbingTranslation({projectId:"proj_123456",languageId:"lang_123456",segmentId:"segment_123",translation:"Bonjour",ownerId,projectScopeId:projectId}),{code:"ELEVENLABS_ENTERPRISE_REQUIRED"});
 assert.equal(calls.provider.length,0);
});
test("dubbing translation editing records the provider revision and returns stale output state",async()=>{
 const {adapter,calls}=harness({fetchImpl:async(url,options={})=>{
  calls.provider.push({url,method:options.method,body:options.body});
  return {ok:true,status:200,headers:{get:()=>null},json:async()=>({revision:3})};
 }});
 const result=await adapter.updateDubbingTranslation({projectId:"proj_123456",languageId:"lang_123456",segmentId:"segment_123",translation:"Bonjour",ownerId,projectScopeId:projectId});
 assert.equal(result.revision,3);assert.equal(result.status,"stale");
 assert.deepEqual(JSON.parse(calls.provider[0].body),{translation:"Bonjour"});
});
test("dubbing regeneration requires a settled target, approved fresh quote and durable journal",async()=>{
 const {adapter,calls}=harness({fetchImpl:async(url,options={})=>{
  calls.provider.push({url,method:options.method});
  return {ok:true,status:options.method==="POST"?202:200,headers:{get:()=>null},json:async()=>options.method==="POST"?({status:"queued",revision:2,output_revision:1}):({status:"stale",target_language:"fr",revision:2,output_revision:1})};
 }});
 const result=await adapter.regenerateDubbingLanguage({projectId:"proj_123456",languageId:"lang_123456",sourceAssetId:"private-source",ownerId,projectScopeId:projectId,estimate:{maximumUsd:0.05},idempotencyKey:"dub:regen:2"});
 assert.equal(result.status,"queued");assert.equal(result.revision,2);
 assert.equal(calls.reserve[0].operation,"dubbing.language.regenerate");
 assert.equal(calls.journal[0].operation,"dubbing.language.regenerate");
 assert.equal(calls.persist[0].reservationId,"reservation-1");
 assert.match(calls.provider[1].url,/transcript\/regenerate$/);
});
test("dubbing status refuses unowned provider identifiers before provider lookup",async()=>{
 const {adapter,calls}=harness({getDubbingTask:async()=>null});
 await assert.rejects(()=>adapter.getDubbingStatus("proj_123456","lang_123456",{ownerId,projectScopeId:projectId}),{code:"ELEVENLABS_TASK_FORBIDDEN"});
 assert.equal(calls.provider.length,0);
});


test("initial Dubbing v2 project creation reserves the prepaid first language and persists the provider handles",async()=>{
 const {adapter,calls}=harness({fetchImpl:async(url,options={})=>{
  calls.provider.push({url,method:options.method,body:options.body});
  return {ok:true,status:201,headers:{get:()=>null},json:async()=>({project_id:"proj_123456",language_ids:["lang_123456"],status:"queued"})};
 }});
 const result=await adapter.createDubbing({ownerId,projectId,sourceAssetId:"private-source",targetLanguage:"fr",sourceLanguage:"en",estimate:{maximumUsd:0.1},idempotencyKey:"dub:first:fr"});
 assert.equal(result.status,"queued");assert.equal(result.projectId,"proj_123456");assert.equal(result.languageId,"lang_123456");
 assert.equal(calls.reserve[0].operation,"dubbing.create");assert.equal(calls.journal[0].operation,"dubbing.create");
 assert.equal(calls.persist[0].reservationId,"reservation-1");assert.equal(calls.provider.length,1);
 assert.match(calls.provider[0].url,/\/v1\/dubbing\/project$/);
});
test("initial Dubbing v2 creation rejects a source asset from another tenant before reservation",async()=>{
 const {adapter,calls}=harness({resolveAuthorizedAsset:async()=>({authorized:true,ownerId:"other-owner",projectId,durationSeconds:4,mediaType:"audio/mpeg",downloadUrl:"https://storage.googleapis.com/private-bucket/audio.mp3"})});
 await assert.rejects(()=>adapter.createDubbing({ownerId,projectId,sourceAssetId:"private-source",targetLanguage:"fr"}),{code:"ELEVENLABS_SOURCE_ASSET_REQUIRED"});
 assert.equal(calls.provider.length,0);assert.equal(calls.reserve.length,0);
});


test("language transcript reads return source/translation pairs and preserve provider revisions",async()=>{
 const {adapter,calls}=harness({fetchImpl:async(url,options={})=>{
  calls.provider.push({url,method:options.method});
  return {ok:true,status:200,headers:{get:()=>null},json:async()=>({source_language:"en",target_language:"fr",revision:4,segments:[{id:"segment_123",speaker_id:"speaker_0",start_s:0,end_s:1,source_text:"Hello",translation:"Bonjour"}]})};
 }});
 const result=await adapter.getDubbingLanguageTranscript({projectId:"proj_123456",languageId:"lang_123456",ownerId,projectScopeId:projectId});
 assert.equal(result.revision,4);assert.equal(result.segments[0].sourceText,"Hello");assert.equal(result.segments[0].translation,"Bonjour");
 assert.match(calls.provider[0].url,/language\/lang_123456\/transcript$/);
});
test("dubbing completion privately ingests final audio and settles the exact additional-language operation",async()=>{
 const {adapter,calls}=harness({fetchImpl:async(url,options={})=>{
  calls.provider.push({url,method:options.method});
  if(String(url).includes("storage.googleapis.com"))return {ok:true,status:200,arrayBuffer:async()=>new Uint8Array([1,2,3,4]).buffer};
  if(String(url).includes("/language/"))return {ok:true,status:200,headers:{get:()=>null},json:async()=>({status:"completed",target_language:"fr",outputs:{lossless_audio:"https://storage.googleapis.com/dubbing/output.wav"}})};
  return {ok:true,status:200,headers:{get:()=>null},json:async()=>({status:"ready"})};
 }});
 let registeredLease=null;
 const result=await adapter.completeDubbing({projectId:"proj_123456",languageId:"lang_123456",ownerId,projectScopeId:projectId,workerId:"dubbing-worker-test",onLease:lease=>{registeredLease=lease;}});
 assert.equal(result.status,"completed");assert.equal(result.assetId,"private-asset-1");assert.equal(result.settled,true);
 assert.equal(calls.completionClaims.length,1);assert.equal(calls.completionClaims[0].workerId,"dubbing-worker-test");assert.equal(registeredLease.claimToken,"523e4567-e89b-42d3-a456-426614174000");assert.equal(calls.ingest[0].operation,"dubbing.complete");assert.equal(calls.ingest[0].ownerId,ownerId);assert.equal(calls.ingest[0].projectId,projectId);assert.equal(calls.ingest[0].mimeType,"audio/wav");assert.equal(calls.ingest[0].filename,"dubbed-fr.wav");assert.match(calls.ingest[0].idempotencyKey,/^elevenlabs:dubbing:output:/);assert.equal(calls.checkpoints.length,1);assert.equal(calls.checkpoints[0].assetId,"private-asset-1");
 assert.equal(calls.settle[0].operation,"dubbing.language.create");assert.equal(calls.states.at(-1).state,"completed");assert.equal(calls.states.at(-1).workerId,"dubbing-worker-test");assert.equal(calls.settle[0].idempotencyKey,"elevenlabs:dubbing:settlement:reservation-1");
});


test("dubbing regeneration is blocked without a verified Enterprise entitlement before provider requests or reservations",async()=>{
 const {adapter,calls}=harness({hasDubbingEnterpriseEntitlement:async()=>false});
 await assert.rejects(()=>adapter.regenerateDubbingLanguage({projectId:"proj_123456",languageId:"lang_123456",sourceAssetId:"private-source",ownerId,projectScopeId:projectId,estimate:{maximumUsd:0.05}}),{code:"ELEVENLABS_ENTERPRISE_REQUIRED"});
 assert.equal(calls.provider.length,0);assert.equal(calls.reserve.length,0);
});


test("Dubbing v2 creation subscribes to no more than three explicitly configured workspace webhook IDs",async()=>{
 const {adapter,calls}=harness({
  dubbingWebhookIds:["webhook_primary","webhook_backup"],
  fetchImpl:async(url,options={})=>{
   calls.provider.push({url,method:options.method,body:options.body});
   return {ok:true,status:201,headers:{get:()=>null},json:async()=>({project_id:"proj_123456",language_ids:["lang_123456"],status:"queued"})};
  }
 });
 const result=await adapter.createDubbing({ownerId,projectId,sourceAssetId:"private-source",targetLanguage:"fr",estimate:{maximumUsd:0.1}});
 assert.equal(result.status,"queued");
 assert.deepEqual(JSON.parse(calls.provider[0].body.get("webhook_ids")),["webhook_primary","webhook_backup"]);
});
test("Dubbing webhook configuration rejects more than three workspace IDs before adapter creation",()=>{
 assert.throws(()=>harness({dubbingWebhookIds:["a","b","c","d"]}),{code:"ELEVENLABS_WEBHOOK_CONFIGURATION_INVALID"});
});
test("confirmed provider language failure releases the held customer reservation exactly once",async()=>{
 const {adapter,calls}=harness({fetchImpl:async(url,options={})=>{
  calls.provider.push({url,method:options.method});
  const payload=String(url).includes("/language/")?{status:"failed",target_language:"fr",error:{code:"provider_failure"}}:{status:"ready"};
  return {ok:true,status:200,headers:{get:()=>null},json:async()=>payload};
 }});
 const result=await adapter.completeDubbing({projectId:"proj_123456",languageId:"lang_123456",ownerId,projectScopeId:projectId,workerId:"dubbing-worker-test"});
 assert.equal(result.status,"failed");assert.equal(result.reservationReleased,true);
 assert.equal(calls.release.length,1);assert.equal(calls.release[0].reservationId,"reservation-1");
 assert.equal(calls.states.at(-1).state,"failed");assert.equal(calls.ingest.length,0);assert.equal(calls.settle.length,0);
});


test("dubbing completion resumes from its durable private-output checkpoint without downloading or ingesting twice",async()=>{
 const {adapter,calls}=harness({
  getDubbingTask:async input=>({provider:"elevenlabs",ownerId:input.ownerId,projectScopeId:input.projectScopeId,sourceAssetId:"private-source",sourceAudioSeconds:4,reservationId:"reservation-1",requestHash:"a".repeat(64),state:"processing",completionCheckpoint:"output_ingested",outputAssetId:"623e4567-e89b-42d3-a456-426614174000",operation:"dubbing.language.create"}),
  claimDubbingCompletion:async input=>{calls.completionClaims.push(input);return {claimed:true,claimToken:"523e4567-e89b-42d3-a456-426614174000",attemptCount:2,checkpoint:"output_ingested",outputAssetId:"623e4567-e89b-42d3-a456-426614174000"};},
  fetchImpl:async url=>{calls.provider.push({url});return {ok:true,status:200,headers:{get:()=>null},json:async()=>String(url).includes("/language/")?{status:"completed",target_language:"fr",outputs:{lossless_audio:"https://storage.googleapis.com/dubbing/output.wav"}}:{status:"ready"}};}
 });
 const result=await adapter.completeDubbing({projectId:"proj_123456",languageId:"lang_123456",ownerId,projectScopeId:projectId,workerId:"dubbing-worker-resume"});
 assert.equal(result.status,"completed");
 assert.equal(result.assetId,"623e4567-e89b-42d3-a456-426614174000");
 assert.equal(calls.ingest.length,0);
 assert.equal(calls.checkpoints.length,0);
 assert.equal(calls.settle.length,1);
 assert.equal(calls.states.at(-1).state,"completed");
});

test("dubbing completion does not call ElevenLabs while another worker owns an unexpired task lease",async()=>{
 const {adapter,calls}=harness({
  claimDubbingCompletion:async input=>{calls.completionClaims.push(input);return {claimed:false,reason:"active_lease_or_terminal"};}
 });
 const result=await adapter.completeDubbing({projectId:"proj_123456",languageId:"lang_123456",ownerId,projectScopeId:projectId,workerId:"dubbing-worker-b"});
 assert.equal(result.status,"processing");
 assert.equal(calls.provider.length,0);
 assert.equal(calls.ingest.length,0);
 assert.equal(calls.settle.length,0);
});


test("Dubbing v2 FLAC output is preserved as FLAC instead of being mislabeled WAV",async()=>{
 const {adapter,calls}=harness({fetchImpl:async(url,options={})=>{
  calls.provider.push({url,method:options.method});
  if(String(url).includes("storage.googleapis.com"))return{ok:true,status:200,arrayBuffer:async()=>new Uint8Array([1,2,3,4]).buffer};
  if(String(url).includes("/language/"))return{ok:true,status:200,headers:{get:()=>null},json:async()=>({status:"completed",target_language:"fr-CA",revision:3,output_revision:3,outputs:{lossless_audio:"https://storage.googleapis.com/dubbing/output.flac?signature=temporary"}})};
  return{ok:true,status:200,headers:{get:()=>null},json:async()=>({status:"ready"})};
 }});
 const result=await adapter.completeDubbing({projectId:"proj_123456",languageId:"lang_123456",ownerId,projectScopeId:projectId,workerId:"dubbing-worker-flac"});
 assert.equal(result.status,"completed");
 assert.equal(calls.ingest[0].mimeType,"audio/flac");
 assert.equal(calls.ingest[0].filename,"dubbed-fr-CA.flac");
 assert.equal(calls.ingest[0].metadata.targetLanguage,"fr-CA");
});

test("Dubbing completion refuses stale provider output revisions before downloading or ingesting",async()=>{
 const {adapter,calls}=harness({fetchImpl:async(url,options={})=>{
  calls.provider.push({url,method:options.method});
  if(String(url).includes("/language/"))return{ok:true,status:200,headers:{get:()=>null},json:async()=>({status:"completed",target_language:"fr",revision:4,output_revision:3,outputs:{lossless_audio:"https://storage.googleapis.com/dubbing/stale.flac"}})};
  return{ok:true,status:200,headers:{get:()=>null},json:async()=>({status:"ready"})};
 }});
 const result=await adapter.completeDubbing({projectId:"proj_123456",languageId:"lang_123456",ownerId,projectScopeId:projectId,workerId:"dubbing-worker-stale"});
 assert.equal(result.status,"stale");
 assert.equal(result.revision,4);
 assert.equal(result.outputRevision,3);
 assert.equal(calls.provider.filter(call=>String(call.url).includes("storage.googleapis.com")).length,0);
 assert.equal(calls.ingest.length,0);
 assert.equal(calls.settle.length,0);
});

test("Dubbing completion rejects unsupported output extensions before private download",async()=>{
 const {adapter,calls}=harness({fetchImpl:async(url,options={})=>{
  calls.provider.push({url,method:options.method});
  if(String(url).includes("/language/"))return{ok:true,status:200,headers:{get:()=>null},json:async()=>({status:"completed",target_language:"fr",revision:1,output_revision:1,outputs:{lossless_audio:"https://storage.googleapis.com/dubbing/output.mp3"}})};
  return{ok:true,status:200,headers:{get:()=>null},json:async()=>({status:"ready"})};
 }});
 await assert.rejects(adapter.completeDubbing({projectId:"proj_123456",languageId:"lang_123456",ownerId,projectScopeId:projectId,workerId:"dubbing-worker-unsupported"}),{code:"ELEVENLABS_OUTPUT_FORMAT_UNSUPPORTED"});
 assert.equal(calls.provider.filter(call=>String(call.url).includes("storage.googleapis.com")).length,0);
 assert.equal(calls.ingest.length,0);
});


test("failed prepaid first language keeps its reservation available for retry",async()=>{
 const {adapter,calls}=harness({
  getDubbingTask:async input=>({provider:"elevenlabs",ownerId:input.ownerId,projectScopeId:input.projectScopeId,
   sourceAssetId:"private-source",sourceAudioSeconds:4,reservationId:"reservation-1",quoteId:"quote-1",
   requestHash:"a".repeat(64),state:"submitted",operation:"dubbing.create"}),
  fetchImpl:async(url,options={})=>{
   calls.provider.push({url,method:options.method});
   const payload=String(url).includes("/language/")?{status:"failed",target_language:"fr",error:{code:"provider_failure"}}:{status:"ready"};
   return{ok:true,status:200,headers:{get:()=>null},json:async()=>payload};
  }
 });
 const result=await adapter.completeDubbing({projectId:"proj_123456",languageId:"lang_123456",ownerId,projectScopeId:projectId,workerId:"dubbing-worker-prepaid"});
 assert.equal(result.status,"failed_retry_available");
 assert.equal(result.retryAvailable,true);
 assert.equal(result.reservationHeld,true);
 assert.equal(result.reservationReleased,false);
 assert.equal(calls.release.length,0);
 assert.equal(calls.settle.length,0);
 assert.equal(calls.states.at(-1).errorCode,"ELEVENLABS_FIRST_LANGUAGE_PREPAYMENT_RETAINED");
});

test("failed project preparation releases the first-language prepayment",async()=>{
 const {adapter,calls}=harness({
  getDubbingTask:async input=>({provider:"elevenlabs",ownerId:input.ownerId,projectScopeId:input.projectScopeId,
   sourceAssetId:"private-source",sourceAudioSeconds:4,reservationId:"reservation-1",requestHash:"a".repeat(64),
   state:"submitted",operation:"dubbing.create"}),
  fetchImpl:async(url,options={})=>{
   calls.provider.push({url,method:options.method});
   return{ok:true,status:200,headers:{get:()=>null},json:async()=>String(url).includes("/language/")?
    {status:"failed",target_language:"fr"}:{status:"failed"}};
  }
 });
 const result=await adapter.completeDubbing({projectId:"proj_123456",languageId:"lang_123456",ownerId,projectScopeId:projectId,workerId:"dubbing-worker-project-failed"});
 assert.equal(result.status,"project_failed");
 assert.equal(result.reservationReleased,true);
 assert.equal(calls.release.length,1);
 assert.equal(calls.release[0].reasonCode,"ELEVENLABS_PROJECT_PREPARATION_FAILED");
});

test("prepaid first-language retry reuses the original reservation and never creates a second quote",async()=>{
 const {adapter,calls}=harness({
  resolveDubbingProject:async input=>{calls.projectLookup.push(input);return{
   authorized:true,ownerId:input.ownerId,projectScopeId:input.projectScopeId,providerProjectId:input.providerProjectId,
   sourceAssetId:"private-source",sourceAudioSeconds:4,targetLanguage:"fr",sourceLanguage:"en",
   reservationId:"reservation-1",quoteId:"quote-1",requestHash:"a".repeat(64),
   rateCardVersion:"elevenlabs-test-2026-11",operation:"dubbing.create",state:"failed"
  };},
  fetchImpl:async(url,options={})=>{
   calls.provider.push({url,method:options.method,body:options.body});
   return{ok:true,status:options.method==="POST"?201:200,headers:{get:()=>null},json:async()=>String(url).endsWith("/language")?
    {language_id:"lang_retry_123",status:"queued"}:{status:"ready"}};
  }
 });
 const result=await adapter.retryDubbingLanguage({providerProjectId:"proj_123456",sourceAssetId:"private-source",
  targetLanguage:"fr",ownerId,projectId,idempotencyKey:"retry-first-language-1"});
 assert.equal(result.status,"queued");
 assert.equal(result.reusedPrepaidReservation,true);
 assert.equal(result.operation,"dubbing.language.retry");
 assert.equal(calls.reserve.length,0);
 assert.equal(calls.release.length,0);
 assert.equal(calls.journal[0].operation,"dubbing.language.retry");
 assert.equal(calls.journal[0].reservationId,"reservation-1");
 assert.equal(calls.persist[0].reservationId,"reservation-1");
 assert.equal(calls.persist[0].languageId,"lang_retry_123");
});

test("prepaid retry rejects a different target language and does not reserve",async()=>{
 const {adapter,calls}=harness({resolveDubbingProject:async input=>({
  authorized:true,ownerId:input.ownerId,projectScopeId:input.projectScopeId,providerProjectId:input.providerProjectId,
  sourceAssetId:"private-source",sourceAudioSeconds:4,targetLanguage:"fr",reservationId:"reservation-1",
  quoteId:"quote-1",rateCardVersion:"elevenlabs-test-2026-11",operation:"dubbing.create",state:"failed"
 })});
 await assert.rejects(adapter.retryDubbingLanguage({providerProjectId:"proj_123456",sourceAssetId:"private-source",
  targetLanguage:"de",ownerId,projectId,idempotencyKey:"retry-wrong-language"}),{code:"ELEVENLABS_PREPAID_RETRY_NOT_AVAILABLE"});
 assert.equal(calls.reserve.length,0);
 assert.equal(calls.provider.length,0);
});
