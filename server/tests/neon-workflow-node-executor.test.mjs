import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowNodeExecutor} from "../neon-workflow-node-executor.mjs";

const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const assetId="323e4567-e89b-42d3-a456-426614174000";
const asset={id:assetId,ownerId,projectId,objectPath:ownerId+"/"+projectId+"/"+assetId+"/source.png",
 mediaType:"image/png",byteSize:12,sha256:"a".repeat(64),state:"ready"};
const job={owner_id:ownerId,project_id:projectId};
const run={ownerId,projectId};
const audioSubmission=(operation,model)=>({submissionState:"submitting",provider:"elevenlabs",operation,model,
 requestHash:"a".repeat(64),reservationId:"reservation-1",quoteId:"quote-1"});

test("evaluates prompt and text nodes without touching legacy SQLite",async()=>{
 const execute=createNeonWorkflowNodeExecutor();
 const output=await execute({node:{id:"prompt-1",kind:"prompt",config:{prompt:"A cinematic sunrise"},outputs:[{id:"text",type:"text"}]}});
 assert.deepEqual(output,{text:"A cinematic sunrise"});
});

test("maps dependency values by source and target ports for merge nodes",async()=>{
 const execute=createNeonWorkflowNodeExecutor();
 const output=await execute({node:{id:"merge-1",kind:"merge",inputs:[{id:"items",multiple:true}],outputs:[{id:"result"}]},
  dependencies:[
   {edge:{sourcePortId:"image",targetPortId:"items"},output:{image:"asset-a"}},
   {edge:{sourcePortId:"video",targetPortId:"items"},output:{video:"asset-b"}}
  ]});
 assert.deepEqual(output,{result:["asset-a","asset-b"],items:["asset-a","asset-b"]});
});

test("blocks provider and media nodes before any remote side effect",async()=>{
 const execute=createNeonWorkflowNodeExecutor();
 await assert.rejects(()=>execute({node:{id:"generate-1",kind:"video.generate",config:{model:"premium"}}}),
  error=>error.code==="WORKFLOW_NODE_ADAPTER_NOT_READY"&&error.blocked===true);
});

test("enforces lease checks around deterministic node evaluation",async()=>{
 const execute=createNeonWorkflowNodeExecutor();let checks=0;
 await execute({node:{id:"prompt-1",kind:"text",config:{text:"safe"}},assertLease:async()=>{checks++;}});
 assert.equal(checks,2);
});

test("rejects oversized prompt text",async()=>{
 const execute=createNeonWorkflowNodeExecutor();
 await assert.rejects(()=>execute({node:{id:"prompt-1",kind:"text",config:{text:"x".repeat(30001)}}}),
  error=>error.code==="WORKFLOW_TEXT_TOO_LARGE"&&error.blocked===true);
});

test("resolves private assets with the claimed job/run scope and verifies their bytes",async()=>{
 let lookup,verification;
 const execute=createNeonWorkflowNodeExecutor({
  assets:{async get(input){lookup=input;return asset;}},
  storage:{async verifyObject(path,options){verification={path,options};return{size:12,sha256:asset.sha256};}}
 });
 const output=await execute({node:{id:"reference-1",kind:"reference",config:{assetId},outputs:[{id:"image"}]},job,run});
 assert.deepEqual(lookup,{assetId,ownerId,projectId});
 assert.equal(verification.path,asset.objectPath);
 assert.equal(verification.options.expectedSha256,asset.sha256);
 assert.deepEqual(output,{image:assetId,asset:assetId,assetId,media:assetId,mediaType:"image/png",sha256:asset.sha256,byteSize:12});
});

test("blocks mismatched tenant scope before private asset lookup",async()=>{
 let lookups=0;
 const execute=createNeonWorkflowNodeExecutor({assets:{async get(){lookups++;}},storage:{async verifyObject(){}}});
 await assert.rejects(()=>execute({node:{id:"reference-1",kind:"reference",config:{assetId}},job,
  run:{ownerId,projectId:"423e4567-e89b-42d3-a456-426614174000"}}),
  error=>error.code==="WORKFLOW_TENANT_SCOPE_MISMATCH"&&error.blocked===true);
 assert.equal(lookups,0);
});

test("blocks an asset outside the claimed tenant without attempting object storage",async()=>{
 let storageReads=0;
 const execute=createNeonWorkflowNodeExecutor({assets:{async get(){return null;}},storage:{async verifyObject(){storageReads++;}}});
 await assert.rejects(()=>execute({node:{id:"reference-1",kind:"reference",config:{assetId}},job}),
  error=>error.code==="WORKFLOW_ASSET_NOT_FOUND"&&error.blocked===true);
 assert.equal(storageReads,0);
});

test("quarantines a private asset when verified bytes fail checksum validation",async()=>{
 let quarantine;
 const execute=createNeonWorkflowNodeExecutor({
  assets:{async get(){return asset;},async quarantine(input){quarantine=input;return true;}},
  storage:{async verifyObject(){throw Object.assign(new Error("checksum mismatch"),{code:"NEON_OBJECT_SHA256_MISMATCH"});}}
 });
 await assert.rejects(()=>execute({node:{id:"reference-1",kind:"reference",config:{assetId}},job}),
  error=>error.code==="WORKFLOW_ASSET_INTEGRITY_FAILED"&&error.blocked===true);
 assert.deepEqual(quarantine,{assetId,ownerId,projectId,reason:"NEON_OBJECT_SHA256_MISMATCH"});
});

test("runs governed speech generation and persists only a settled private asset reference",async()=>{
 const calls=[];const audioAdapter={provider:"elevenlabs",async generateSpeech(input){calls.push(input);await input.onSubmitting(audioSubmission("speech.generate","eleven_multilingual_v2"));return {provider:"elevenlabs",operation:"speech.generate",assetId,usage:{inputCharacters:11},settlement:{settled:true}};},
  async generateSoundEffect(){},async createDubbing(){},async transcribeAudio(){},async alignAudio(){}};
 let checks=0;
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 const output=await execute({node:{id:"speech-1",kind:"audio.speech.generate",config:{text:"Hello world",voiceId:"voice-1",estimate:{maximumUsd:0.02},settings:{stability:0.5}},outputs:[{id:"audio"}]},job,run,idempotencyKey:"workflow:run-1:speech-1",assertLease:async()=>{checks++;},persistCheckpoint:async value=>{assert.equal(value.nodeId,"speech-1");assert.equal(value.submissionState,"submitting");}});
 assert.equal(calls.length,1);
 assert.equal(calls[0].ownerId,ownerId);
 assert.equal(calls[0].projectId,projectId);
 assert.equal(calls[0].text,"Hello world");
 assert.equal(calls[0].idempotencyKey,"workflow:run-1:speech-1");
 assert.deepEqual(output,{audio:assetId,assetId,audio:assetId,mediaType:"audio",provider:"elevenlabs",operation:"speech.generate",usage:{inputCharacters:11},settled:true});
 assert.equal(checks,3);
});

test("does not submit audio when no governed provider adapter is registered",async()=>{
 const execute=createNeonWorkflowNodeExecutor();
 await assert.rejects(()=>execute({node:{id:"speech-1",kind:"audio.speech.generate",config:{text:"Hello",voiceId:"voice-1",estimate:{maximumUsd:1}}},job,run}),
  error=>error.code==="WORKFLOW_AUDIO_ADAPTER_NOT_READY"&&error.blocked===true);
});

test("blocks audio before adapter invocation when no durable submission checkpoint writer exists",async()=>{
 let calls=0;
 const audioAdapter={provider:"elevenlabs",async generateSpeech(){calls++;},async generateSoundEffect(){},async createDubbing(){},async transcribeAudio(){},async alignAudio(){}};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 await assert.rejects(()=>execute({node:{id:"speech-no-checkpoint",kind:"audio.speech.generate",
  config:{text:"Hello",voiceId:"voice-1",estimate:{maximumUsd:0.02}}},job,run}),
  error=>error.code==="WORKFLOW_CHECKPOINT_REQUIRED"&&error.blocked===true);
 assert.equal(calls,0);
});

test("rejects audio operations without an immutable cost estimate before invoking the provider",async()=>{
 let calls=0;const audioAdapter={provider:"elevenlabs",async generateSpeech(){calls++;},async generateSoundEffect(){},async createDubbing(){},async transcribeAudio(){},async alignAudio(){}};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 await assert.rejects(()=>execute({node:{id:"speech-1",kind:"audio.speech.generate",config:{text:"Hello",voiceId:"voice-1"}},job,run}),
  error=>error.code==="WORKFLOW_AUDIO_ESTIMATE_REQUIRED"&&error.blocked===true);
 assert.equal(calls,0);
});

test("rejects a provider adapter that returns without invoking its pre-submission checkpoint",async()=>{
 let calls=0;
 const audioAdapter={provider:"elevenlabs",async generateSpeech(){calls++;return {provider:"elevenlabs",operation:"speech.generate",assetId,settlement:{settled:true}};},
  async generateSoundEffect(){},async createDubbing(){},async transcribeAudio(){},async alignAudio(){}};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 await assert.rejects(()=>execute({node:{id:"speech-no-adapter-checkpoint",kind:"audio.speech.generate",
  config:{text:"Hello",voiceId:"voice-1",estimate:{maximumUsd:0.02}}},job,run,persistCheckpoint:async()=>true}),
  error=>error.code==="WORKFLOW_SUBMISSION_CHECKPOINT_REQUIRED"&&error.blocked===true);
 assert.equal(calls,1);
});

test("rejects an audio provider result without private asset and actual-cost settlement",async()=>{
 const audioAdapter={provider:"elevenlabs",async generateSpeech(input){await input.onSubmitting(audioSubmission("speech.generate","eleven_multilingual_v2"));return {provider:"elevenlabs",assetId,settlement:{settled:false}};},async generateSoundEffect(){},async createDubbing(){},async transcribeAudio(){},async alignAudio(){}};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 await assert.rejects(()=>execute({node:{id:"speech-1",kind:"audio.speech.generate",config:{text:"Hello",voiceId:"voice-1",estimate:{maximumUsd:1}}},job,run,persistCheckpoint:async()=>true}),
  error=>error.code==="WORKFLOW_AUDIO_RESULT_UNVERIFIED"&&error.blocked===true);
});

test("dubbing nodes require a durably journaled provider task handle",async()=>{
 let calls=0;const audioAdapter={provider:"elevenlabs",async generateSpeech(){},async generateSoundEffect(){},
  async createDubbing(input){calls++;assert.equal(input.sourceAssetId,assetId);await input.onSubmitting(audioSubmission("dubbing.create","dubbing_v2"));return {provider:"elevenlabs",status:"queued",projectId:"provider-project",languageId:"provider-language"};},async transcribeAudio(){},async alignAudio(){}};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 const output=await execute({node:{id:"dub-1",kind:"audio.dubbing.create",config:{sourceAssetId:assetId,targetLanguage:"fr-FR",estimate:{maximumUsd:2}},outputs:[{id:"task"}]},job,run,persistCheckpoint:async()=>true});
 assert.deepEqual(output,{task:{providerProjectId:"provider-project",languageId:"provider-language",targetLanguage:"fr-FR"},status:"queued",provider:"elevenlabs",providerProjectId:"provider-project",languageId:"provider-language",targetLanguage:"fr-FR",sourceAssetId:assetId});
 assert.equal(calls,1);
});

test("transcription workflow nodes persist word-level diarized transcript only after governed settlement",async()=>{
 const calls=[];const audioAdapter={provider:"elevenlabs",async generateSpeech(){},async generateSoundEffect(){},async createDubbing(){},
  async transcribeAudio(input){calls.push(input);await input.onSubmitting(audioSubmission("speech_to_text.transcribe","scribe_v3"));return {provider:"elevenlabs",operation:"speech_to_text.transcribe",transcript:"Hello world",languageCode:"en",words:[{text:"Hello",start:0,end:0.4,speakerId:"speaker_0"},{text:"world",start:0.5,end:0.9,speakerId:"speaker_0"}],usage:{audioSeconds:2},settlement:{settled:true}};},async alignAudio(){}};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 const output=await execute({node:{id:"transcribe-1",kind:"audio.transcribe",config:{sourceAssetId:assetId,estimate:{maximumUsd:0.01}}},job,run,idempotencyKey:"workflow:run-1:transcribe-1",persistCheckpoint:async()=>true});
 assert.equal(calls[0].ownerId,ownerId);assert.equal(calls[0].projectId,projectId);assert.equal(calls[0].sourceAssetId,assetId);
 assert.equal(output.transcript,"Hello world");assert.equal(output.words.length,2);assert.equal(output.segments.length,1);assert.equal(output.sourceAudio,assetId);assert.equal(output.language,"en");assert.equal(output.settled,true);
});
test("forced-alignment workflow nodes require a private source, transcript and settled word timings",async()=>{
 const calls=[];const audioAdapter={provider:"elevenlabs",async generateSpeech(){},async generateSoundEffect(){},async createDubbing(){},async transcribeAudio(){},
  async alignAudio(input){calls.push(input);await input.onSubmitting(audioSubmission("forced_alignment.create","forced-alignment"));return {provider:"elevenlabs",operation:"forced_alignment.create",words:[{text:"Hello",start:0,end:0.4,loss:0.01}],loss:0.01,usage:{audioSeconds:2},settlement:{settled:true}};}};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 const output=await execute({node:{id:"align-1",kind:"audio.align",config:{sourceAssetId:assetId,text:"Hello",estimate:{maximumUsd:0.01}}},job,run,persistCheckpoint:async()=>true});
 assert.equal(calls[0].text,"Hello");assert.equal(calls[0].sourceAssetId,assetId);assert.equal(output.words[0].text,"Hello");assert.equal(output.settled,true);
});
test("transcription is blocked when the provider result has no settlement receipt",async()=>{
 const audioAdapter={provider:"elevenlabs",async generateSpeech(){},async generateSoundEffect(){},async createDubbing(){},async alignAudio(){},async transcribeAudio(input){await input.onSubmitting(audioSubmission("speech_to_text.transcribe","scribe_v3"));return {provider:"elevenlabs",operation:"speech_to_text.transcribe",transcript:"Unsettled",words:[{text:"Unsettled",start:0,end:1}],settlement:{settled:false}};}};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 await assert.rejects(()=>execute({node:{id:"transcribe-1",kind:"audio.transcribe",config:{sourceAssetId:assetId,estimate:{maximumUsd:1}}},job,run,persistCheckpoint:async()=>true}),error=>error.code==="WORKFLOW_TRANSCRIPTION_RESULT_UNVERIFIED");
});
