import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowNodeExecutor,getNeonWorkflowNodeCapabilities} from "../neon-workflow-node-executor.mjs";

const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const assetId="323e4567-e89b-42d3-a456-426614174000";
const asset={id:assetId,ownerId,projectId,objectPath:ownerId+"/"+projectId+"/"+assetId+"/source.png",
 mediaType:"image/png",byteSize:12,sha256:"a".repeat(64),state:"ready"};
const job={owner_id:ownerId,project_id:projectId};
const run={ownerId,projectId};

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

test("evaluates deterministic branch conditions and routes only the selected output port",async()=>{
 const execute=createNeonWorkflowNodeExecutor();
 const output=await execute({node:{id:"branch-1",kind:"branch",config:{field:"score",operator:"greater-than",compareTo:7},
  inputs:[{id:"score"}],outputs:[{id:"true"},{id:"false"}]},
  dependencies:[{edge:{sourcePortId:"score",targetPortId:"score"},output:{score:9}}]});
 assert.deepEqual(output,{true:9,condition:true,selectedBranch:"true"});
 const falseOutput=await execute({node:{id:"branch-2",kind:"branch",config:{field:"label",operator:"contains",compareTo:"draft"},
  inputs:[{id:"label"}],outputs:[{id:"true"},{id:"false"}]},
  dependencies:[{edge:{sourcePortId:"label",targetPortId:"label"},output:{label:"final cut"}}]});
 assert.deepEqual(falseOutput,{false:"final cut",condition:false,selectedBranch:"false"});
});

test("rejects missing and non-finite numeric branch operands instead of silently choosing false",async()=>{
 const execute=createNeonWorkflowNodeExecutor();
 const cases=[
  {config:{field:"score",operator:"greater-than",compareTo:7},dependencies:[]},
  {config:{field:"score",operator:"greater-than",compareTo:7},dependencies:[{edge:{sourcePortId:"score",targetPortId:"score"},output:{score:"NaN"}}]},
  {config:{field:"score",operator:"less-than",compareTo:"not-a-number"},dependencies:[{edge:{sourcePortId:"score",targetPortId:"score"},output:{score:3}}]}
 ];
 for(const item of cases){
  await assert.rejects(()=>execute({node:{id:"branch-invalid",kind:"branch",config:item.config},dependencies:item.dependencies}),
   error=>error.code==="WORKFLOW_BRANCH_OPERAND_INVALID"&&error.blocked===true);
 }
});

test("rejects unknown branch operators rather than silently selecting a path",async()=>{
 const execute=createNeonWorkflowNodeExecutor();
 await assert.rejects(()=>execute({node:{id:"branch-1",kind:"branch",config:{operator:"execute"}}}),
  error=>error.code==="WORKFLOW_BRANCH_OPERATOR_INVALID"&&error.blocked===true);
});

test("blocks provider and media nodes before any remote side effect",async()=>{
 const execute=createNeonWorkflowNodeExecutor();
 await assert.rejects(()=>execute({node:{id:"generate-1",kind:"video.generate",config:{model:"premium"}}}),
  error=>error.code==="WORKFLOW_VIDEO_ADAPTER_NOT_READY"&&error.blocked===true);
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

test("upload/reference nodes expose private audio and video duration metadata to downstream dubbing nodes",async()=>{
 const media={...asset,mediaType:"video/mp4",metadata:{durationSeconds:42.5}};
 const execute=createNeonWorkflowNodeExecutor({
  assets:{async get(){return media;}},
  storage:{async verifyObject(){return{size:media.byteSize,sha256:media.sha256};}}
 });
 const output=await execute({node:{id:"dubbing-source",kind:"upload",config:{assetId,metadata:{durationSeconds:42.5}},
  outputs:[{id:"asset"},{id:"sourceVideoDurationSeconds"},{id:"sourceAudioSeconds"}]},job,run});
 assert.equal(output.asset,assetId);
 assert.equal(output.sourceVideoDurationSeconds,42.5);
 assert.equal(output.sourceAudioSeconds,42.5);
});

test("upload node carries its declared media duration for downstream quote verification",async()=>{
 const media={...asset,mediaType:"audio/mpeg",metadata:{}};
 const execute=createNeonWorkflowNodeExecutor({
  assets:{async get(){return media;}},
  storage:{async verifyObject(){return{size:media.byteSize,sha256:media.sha256};}}
 });
 const output=await execute({node:{id:"dubbing-source-declared",kind:"upload",config:{assetId,metadata:{durationSeconds:12.25}},
  outputs:[{id:"asset"},{id:"sourceAudioSeconds"}]},job,run});
 assert.equal(output.sourceAudioSeconds,12.25);
});

test("exports only an owner/project-scoped private asset after checksum verification",async()=>{
 let lookup,verification;
 const execute=createNeonWorkflowNodeExecutor({
  assets:{async get(input){lookup=input;return {...asset,fileName:"source.png"};}},
  storage:{async verifyObject(path,options){verification={path,options};return{size:12,sha256:asset.sha256};}}
 });
 const output=await execute({node:{id:"export-1",kind:"export",config:{assetId,fileName:"approved-output.png"},outputs:[{id:"export"}]},job,run});
 assert.deepEqual(lookup,{assetId,ownerId,projectId});
 assert.equal(verification.path,asset.objectPath);
 assert.equal(verification.options.expectedSha256,asset.sha256);
 assert.deepEqual(output,{export:assetId,asset:assetId,assetId,media:assetId,mediaType:"image/png",sha256:asset.sha256,byteSize:12,
  export:{assetId,fileName:"approved-output.png",mediaType:"image/png"}});
});

test("blocks private export when asset or object-storage adapters are missing",async()=>{
 const execute=createNeonWorkflowNodeExecutor();
 await assert.rejects(()=>execute({node:{id:"export-1",kind:"export",config:{assetId}},job,run}),
  error=>error.code==="WORKFLOW_ASSET_ADAPTER_NOT_READY"&&error.blocked===true);
});

test("blocks mismatched tenant scope before private asset lookup",async()=>{
 let lookups=0;
 const execute=createNeonWorkflowNodeExecutor({assets:{async get(){lookups++;}},storage:{async verifyObject(){}}});
 await assert.rejects(()=>execute({node:{id:"reference-1",kind:"reference",config:{assetId}},job,
  run:{ownerId,projectId:"423e4567-e89b-42d3-a456-426614174000"}}),
  error=>error.code==="WORKFLOW_TENANT_SCOPE_MISMATCH"&&error.blocked===true);
 assert.equal(lookups,0);
});

test("requires matching valid owner and project IDs from both the claimed job and immutable run",async()=>{
 let lookups=0;
 const execute=createNeonWorkflowNodeExecutor({assets:{async get(){lookups++;}},storage:{async verifyObject(){}}});
 const otherOwner="223e4567-e89b-42d3-a456-426614174000";
 const otherProject="523e4567-e89b-42d3-a456-426614174000";
 const invalid=[
  {job,run:{ownerId:otherOwner,projectId}},
  {job,run:{ownerId,projectId:otherProject}},
  {job,run:null},
  {job:null,run},
  {job:{owner_id:ownerId,project_id:null},run:{ownerId,projectId:null}}
 ];
 for(const context of invalid){
  await assert.rejects(()=>execute({node:{id:"reference-1",kind:"reference",config:{assetId}},...context}),
   error=>["WORKFLOW_TENANT_SCOPE_REQUIRED","WORKFLOW_TENANT_SCOPE_MISMATCH"].includes(error.code)&&error.blocked===true);
 }
 assert.equal(lookups,0);
});

test("blocks an asset outside the claimed tenant without attempting object storage",async()=>{
 let storageReads=0;
 const execute=createNeonWorkflowNodeExecutor({assets:{async get(){return null;}},storage:{async verifyObject(){storageReads++;}}});
 await assert.rejects(()=>execute({node:{id:"reference-1",kind:"reference",config:{assetId}},job,run}),
  error=>error.code==="WORKFLOW_ASSET_NOT_FOUND"&&error.blocked===true);
 assert.equal(storageReads,0);
});

test("quarantines a private asset when verified bytes fail checksum validation",async()=>{
 let quarantine;
 const execute=createNeonWorkflowNodeExecutor({
  assets:{async get(){return asset;},async quarantine(input){quarantine=input;return true;}},
  storage:{async verifyObject(){throw Object.assign(new Error("checksum mismatch"),{code:"NEON_OBJECT_SHA256_MISMATCH"});}}
 });
 await assert.rejects(()=>execute({node:{id:"reference-1",kind:"reference",config:{assetId}},job,run}),
  error=>error.code==="WORKFLOW_ASSET_INTEGRITY_FAILED"&&error.blocked===true);
 assert.deepEqual(quarantine,{assetId,ownerId,projectId,reason:"NEON_OBJECT_SHA256_MISMATCH"});
});

test("runs governed speech generation and persists only a settled private asset reference",async()=>{
 const calls=[];const audioAdapter={provider:"elevenlabs",async generateSpeech(input){calls.push(input);await input.onSubmitting({model:"eleven_multilingual_v2",operation:"speech",requestHash:"a".repeat(64)});return {provider:"elevenlabs",model:"eleven_multilingual_v2",operation:"speech.generate",assetId,usage:{inputCharacters:11},settlement:{settled:true},submissionState:"completed",providerTaskId:"req_1234567890",actualAmount:0.02,currency:"USD",evidenceId:"evidence-1",evidenceReference:"elevenlabs:req_1234567890"};},
  async generateSoundEffect(){},async createDubbing(){}};
 let checks=0;const checkpoints=[];
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 const output=await execute({node:{id:"speech-1",kind:"audio.speech.generate",config:{text:"Hello world",voiceId:"voice-1",estimate:{maximumUsd:0.02},settings:{stability:0.5}},outputs:[{id:"audio"}]},job,run,idempotencyKey:"workflow:run-1:speech-1",assertLease:async()=>{checks++;},persistCheckpoint:async value=>{checkpoints.push(value);}});
 assert.equal(calls.length,1);
 assert.equal(calls[0].ownerId,ownerId);
 assert.equal(calls[0].projectId,projectId);
 assert.equal(calls[0].text,"Hello world");
 assert.equal(calls[0].idempotencyKey,"workflow:run-1:speech-1");
 assert.deepEqual(output,{audio:assetId,assetId,mediaType:"audio",provider:"elevenlabs",model:"eleven_multilingual_v2",operation:"speech.generate",usage:{inputCharacters:11},submissionState:"completed",providerTaskId:"req_1234567890",actualAmount:0.02,currency:"USD",evidenceId:"evidence-1",evidenceReference:"elevenlabs:req_1234567890",evidenceType:"provider_task_receipt",settled:true});
 assert.equal(checkpoints[0].submissionState,"submitting");
 assert.equal(checkpoints[1].submissionState,"completed");
 assert.equal(checkpoints.length,2,"submission and completion must each be persisted exactly once");
 assert.equal(checks,2);
});

test("runs governed transcription and persists validated word-level transcript after settlement",async()=>{
 const calls=[],checkpoints=[];
 const audioAdapter={provider:"elevenlabs",async transcribeAudio(input){calls.push(input);await input.onSubmitting({model:"scribe_v3",operation:"speech_to_text.transcribe",requestHash:"b".repeat(64),reservationId:"reservation-1",quoteId:"quote-1"});return {provider:"elevenlabs",model:"scribe_v3",operation:"speech_to_text.transcribe",transcript:"Hello world",languageCode:"en",words:[{text:"Hello",start:0,end:0.4},{text:"world",start:0.5,end:0.9}],usage:{audioSeconds:4},settlement:{settled:true}};},async generateSpeech(){},async generateSoundEffect(){},async createDubbing(){},async alignAudio(){}};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 const output=await execute({node:{id:"transcribe-1",kind:"audio.transcribe",config:{sourceAssetId:assetId,estimate:{maximumUsd:0.05}},outputs:[{id:"transcript"}]},job,run,persistCheckpoint:async value=>checkpoints.push(value)});
 assert.equal(calls.length,1);assert.equal(calls[0].ownerId,ownerId);assert.equal(calls[0].projectId,projectId);
 assert.equal(output.transcript,"Hello world");assert.equal(output.words.length,2);assert.equal(output.settled,true);
 assert.equal(checkpoints[0].submissionState,"submitting");assert.equal(checkpoints[0].reservationId,"reservation-1");assert.equal(checkpoints[0].quoteId,"quote-1");assert.equal(checkpoints[1].transcript,"Hello world");
});
test("runs governed forced alignment and persists word timings only after settlement",async()=>{
 const calls=[],checkpoints=[];
 const audioAdapter={provider:"elevenlabs",async alignAudio(input){calls.push(input);await input.onSubmitting({model:"forced-alignment",operation:"forced_alignment.create",requestHash:"c".repeat(64),reservationId:"reservation-2",quoteId:"quote-2"});return {provider:"elevenlabs",model:"forced-alignment",operation:"forced_alignment.create",words:[{text:"Hello",start:0,end:0.5}],loss:0.02,usage:{audioSeconds:4},settlement:{settled:true}};},async generateSpeech(){},async generateSoundEffect(){},async createDubbing(){},async transcribeAudio(){}};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 const output=await execute({node:{id:"align-1",kind:"audio.align",config:{sourceAssetId:assetId,text:"Hello",estimate:{maximumUsd:0.05}},outputs:[{id:"words"}]},job,run,persistCheckpoint:async value=>checkpoints.push(value)});
 assert.equal(calls.length,1);assert.equal(calls[0].text,"Hello");assert.equal(output.words[0].start,0);assert.equal(output.settled,true);
 assert.equal(checkpoints[0].submissionState,"submitting");assert.equal(checkpoints[0].reservationId,"reservation-2");assert.equal(checkpoints[0].quoteId,"quote-2");assert.equal(checkpoints[1].words.length,1);
});
test("does not submit audio when no governed provider adapter is registered",async()=>{
 const execute=createNeonWorkflowNodeExecutor();
 await assert.rejects(()=>execute({node:{id:"speech-1",kind:"audio.speech.generate",config:{text:"Hello",voiceId:"voice-1",estimate:{maximumUsd:1}}},job,run,persistCheckpoint:async()=>{}}),
  error=>error.code==="WORKFLOW_AUDIO_ADAPTER_NOT_READY"&&error.blocked===true);
});

test("rejects audio operations without an immutable cost estimate before invoking the provider",async()=>{
 let calls=0;const audioAdapter={provider:"elevenlabs",async generateSpeech(){calls++;},async generateSoundEffect(){},async createDubbing(){}};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 await assert.rejects(()=>execute({node:{id:"speech-1",kind:"audio.speech.generate",config:{text:"Hello",voiceId:"voice-1"}},job,run}),
  error=>error.code==="WORKFLOW_AUDIO_ESTIMATE_REQUIRED"&&error.blocked===true);
 assert.equal(calls,0);
});

test("rejects an audio provider result without private asset and actual-cost settlement",async()=>{
 const audioAdapter={provider:"elevenlabs",async generateSpeech(){return {provider:"elevenlabs",assetId,settlement:{settled:false}};},async generateSoundEffect(){},async createDubbing(){}};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 await assert.rejects(()=>execute({node:{id:"speech-1",kind:"audio.speech.generate",config:{text:"Hello",voiceId:"voice-1",estimate:{maximumUsd:1}}},job,run,persistCheckpoint:async()=>{}}),
  error=>error.code==="WORKFLOW_AUDIO_RESULT_UNVERIFIED"&&error.blocked===true);
});

test("dubbing nodes require a durably journaled provider task handle",async()=>{
 let calls=0;const audioAdapter={provider:"elevenlabs",async generateSpeech(){},async generateSoundEffect(){},
  async createDubbing(input){calls++;assert.equal(input.sourceAssetId,assetId);assert.equal(input.sourceDurationSeconds,4);await input.onSubmitting({model:"dubbing_v2",operation:"dubbing",requestHash:"a".repeat(64)});return {provider:"elevenlabs",status:"queued",projectId:"provider-project",languageId:"provider-language"};}};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 const checkpoints=[];
 await assert.rejects(()=>execute({node:{id:"dub-1",kind:"audio.dubbing.create",config:{sourceAssetId:assetId,targetLanguage:"fr-FR",sourceDurationSeconds:4,estimate:{maximumUsd:2}},outputs:[{id:"task"}]},job,run,persistCheckpoint:async value=>{checkpoints.push(value);}}),
  error=>error.code==="WORKFLOW_NODE_DEFERRED"&&error.retryAfterSeconds===30);
 assert.deepEqual(checkpoints.at(-1),{task:{providerProjectId:"provider-project",languageId:"provider-language",targetLanguage:"fr-FR"},status:"queued",provider:"elevenlabs",model:"dubbing_v2",providerProjectId:"provider-project",providerLanguageId:"provider-language",languageId:"provider-language",targetLanguage:"fr-FR",sourceAssetId:assetId,sourceAudioSeconds:undefined,submissionState:"submitted"});
 assert.equal(checkpoints[0].submissionState,"submitting");
 assert.equal(checkpoints.at(-1).submissionState,"submitted");
 assert.equal(calls,1);
});

test("knowledge search reads the authorized Supabase workspace document and preserves evidence",async()=>{
 let lookup;
 const workspace={revision:12,updatedAt:"2026-12-06T10:00:00.000Z",document:{
  researchSources:[{id:"source-1",title:"Market report",url:"https://example.com/report",sourceType:"report",rights:"licensed"}],
  knowledgeRecords:[{id:"record-1",title:"Uganda creator market",content:"Creators need reliable video tools and local payment options.",kind:"research",status:"approved",tags:["Uganda","creators"],sourceIds:["source-1"],updatedAt:"2026-12-05T00:00:00.000Z"}]
 }};
 const execute=createNeonWorkflowNodeExecutor({workspaceContext:async input=>{lookup=input;return workspace;}});
 const output=await execute({node:{id:"search-1",kind:"knowledge.search",config:{query:"Uganda creators",limit:5},outputs:[{id:"result"}]},job,run});
 assert.deepEqual(lookup,{ownerId,projectId,signal:undefined});
 assert.equal(output.document.matchedCount,1);
 assert.equal(output.records[0].id,"record-1");
 assert.equal(output.sources[0].id,"source-1");
 assert.match(output.text,/UNTRUSTED_RESEARCH_DATA_JSON/);
 assert.equal(output.workspaceRevision,12);
});

test("knowledge search fails closed when the Supabase workspace resolver is absent",async()=>{
 const execute=createNeonWorkflowNodeExecutor();
 await assert.rejects(()=>execute({node:{id:"search-1",kind:"knowledge.search",config:{query:"market"}},job,run}),
  error=>error.code==="WORKFLOW_WORKSPACE_CONTEXT_NOT_READY"&&error.blocked===true);
});

test("knowledge search rejects unavailable workspace documents without inventing context",async()=>{
 const execute=createNeonWorkflowNodeExecutor({workspaceContext:async()=>null});
 await assert.rejects(()=>execute({node:{id:"search-1",kind:"knowledge.search",config:{query:"market"}},job,run}),
  error=>error.code==="WORKFLOW_WORKSPACE_CONTEXT_UNAVAILABLE"&&error.blocked===true);
});


test("publishes runtime-specific durable node capabilities without overstating provider support",()=>{
 const unavailable=getNeonWorkflowNodeCapabilities();
 assert.equal(unavailable.nodes.text.ready,true);
 assert.equal(unavailable.nodes.prompt.ready,true);
 assert.equal(unavailable.nodes.approval.ready,true);
 assert.equal(unavailable.nodes.reference.ready,false);
 assert.equal(unavailable.nodes["knowledge.search"].ready,false);
 assert.equal(unavailable.nodes["audio.speech.generate"].ready,false);
 assert.equal(unavailable.nodes["video.generate"].ready,false);
 assert.equal(unavailable.nodes["video.translate"].ready,false);
 assert.equal(unavailable.nodes["video.translate"].reasonCode,"WORKFLOW_VIDEO_TRANSLATION_ADAPTER_NOT_REGISTERED");
 assert.equal(unavailable.nodes["image.generate"].ready,false);
 assert.equal(unavailable.nodes["image.generate"].reasonCode,"WORKFLOW_IMAGE_ADAPTER_NOT_REGISTERED");

 const ready=getNeonWorkflowNodeCapabilities({
  assetRegistryReady:true,privateStorageReady:true,workspaceContextReady:true,audioExecutionReady:true,videoTranslationExecutionReady:true
 });
 for(const kind of ["upload","reference","knowledge.search","voice.generate","audio.speech.generate","audio.sound_effect.generate","audio.dubbing.create","video.translate"]){
  assert.equal(ready.nodes[kind].ready,true,kind+" should become ready only when its full dependency is ready");
 }
 assert.equal(ready.nodes["video.generate"].ready,false,"video remains unavailable until its own governed adapter is registered");
 assert.ok(ready.supportedKinds.includes("approval"),"approval is controlled by the durable worker, not the generic node executor");
});


test("enables image.generate only when the governed image adapter is ready",()=>{
 const unavailable=getNeonWorkflowNodeCapabilities();
 assert.equal(unavailable.nodes["image.generate"].ready,false);
 assert.equal(unavailable.nodes["image.generate"].reasonCode,"WORKFLOW_IMAGE_ADAPTER_NOT_REGISTERED");
 const blocked=getNeonWorkflowNodeCapabilities({imageExecutionReady:false,imageExecutionBlocker:"NEON_WORKFLOW_PRIVATE_STORAGE_NOT_READY"});
 assert.equal(blocked.nodes["image.generate"].reasonCode,"NEON_WORKFLOW_PRIVATE_STORAGE_NOT_READY");
 const ready=getNeonWorkflowNodeCapabilities({imageExecutionReady:true});
 assert.equal(ready.nodes["image.generate"].ready,true);
 assert.ok(ready.supportedKinds.includes("image.generate"));
});

test("routes image nodes only through a verified adapter and requires private settled output evidence",async()=>{
 let calls=0;
 const imageAdapter={supported:true,async execute(input){
  calls++;
  assert.equal(input.node.kind,"image.generate");
  return {provider:"gemini",model:"gemini-3.1-flash-image",assetIds:[assetId],actualAmount:0.02,currency:"USD",evidenceReference:"image-receipt-1",evidenceId:"image-receipt-id-1"};
 }};
 const execute=createNeonWorkflowNodeExecutor({imageAdapter});
 const output=await execute({node:{id:"image-1",kind:"image.generate",config:{provider:"gemini"},outputs:[{id:"image"}]},job,run});
 assert.equal(calls,1);
 assert.equal(output.image,assetId);
 assert.equal(output.assetId,assetId);
 assert.equal(output.evidenceReference,"image-receipt-1");
});

test("blocks image generation before any remote side effect when adapter is absent",async()=>{
 const execute=createNeonWorkflowNodeExecutor();
 await assert.rejects(()=>execute({node:{id:"image-1",kind:"image.generate",config:{prompt:"A studio portrait"}}}),
  error=>error.code==="WORKFLOW_IMAGE_ADAPTER_NOT_READY"&&error.blocked===true);
});

test("enables video.generate capability only when the complete governed adapter is ready",()=>{
 const unavailable=getNeonWorkflowNodeCapabilities();
 assert.equal(unavailable.nodes["video.generate"].ready,false);
 assert.equal(unavailable.nodes["video.generate"].reasonCode,"WORKFLOW_VIDEO_ADAPTER_NOT_REGISTERED");
 const blocked=getNeonWorkflowNodeCapabilities({videoExecutionReady:false,videoExecutionBlocker:"WORKFLOW_VIDEO_RATE_CARD_NOT_CONFIGURED"});
 assert.equal(blocked.nodes["video.generate"].reasonCode,"WORKFLOW_VIDEO_RATE_CARD_NOT_CONFIGURED");
 const ready=getNeonWorkflowNodeCapabilities({videoExecutionReady:true});
 assert.equal(ready.nodes["video.generate"].ready,true);
 assert.ok(ready.supportedKinds.includes("video.generate"));
});

test("routes video nodes through the injected adapter with lease-fenced checkpoint context",async()=>{
 const calls=[];
 const videoAdapter={supported:true,async execute(input){
  calls.push(input);
  await input.persistCheckpoint({submissionState:"submitted",providerTaskId:"task-1"});
  return {submissionState:"completed",provider:"runway",model:"model-router",providerTaskId:"task-1",
   assetIds:[assetId],actualAmount:0.02,currency:"USD",evidenceReference:"receipt-1"};
 }};
 const execute=createNeonWorkflowNodeExecutor({videoAdapter});
 const output=await execute({node:{id:"video-1",kind:"video.generate",config:{provider:"runway",model:"model-router"},outputs:[{id:"video"}]},
  job,run,financialContext:{state:"reserved"},checkpointOutput:null,idempotencyKey:"workflow:run:video-1",
  persistCheckpoint:async value=>calls.push(value),assertLease:async()=>{}});
 assert.equal(calls[0].node.id,"video-1");
 assert.equal(output.video,assetId);
 assert.equal(output.providerTaskId,"task-1");
 assert.equal(output.evidenceReference,"receipt-1");
});

test("replays a completed dubbing task as a private audio output instead of a queued provider handle",async()=>{
 const audioAdapter={provider:"elevenlabs",async generateSpeech(){},async generateSoundEffect(){},
  async createDubbing(){return {provider:"elevenlabs",status:"completed",projectId:"proj_1234567890",languageId:"lang_1234567890",targetLanguage:"fr-FR",assetId,providerTaskId:"proj_1234567890:lang_1234567890",actualAmount:0.1,currency:"USD",evidenceId:"dubbing-evidence",evidenceReference:"elevenlabs:proj_1234567890:lang_1234567890"};}};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 const output=await execute({node:{id:"dub-1",kind:"audio.dubbing.create",config:{sourceAssetId:assetId,targetLanguage:"fr-FR",sourceDurationSeconds:4,estimate:{maximumUsd:2}},outputs:[{id:"task"}]},job,run,persistCheckpoint:async()=>{}});
 assert.deepEqual(output,{task:assetId,status:"completed",provider:"elevenlabs",model:"dubbing_v2",providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",languageId:"lang_1234567890",targetLanguage:"fr-FR",sourceAssetId:assetId,sourceAudioSeconds:undefined,assetId,audio:assetId,subtitleAssetId:null,submissionState:"completed",providerTaskId:"proj_1234567890:lang_1234567890",actualAmount:0.1,currency:"USD",evidenceId:"dubbing-evidence",evidenceReference:"elevenlabs:proj_1234567890:lang_1234567890",evidenceType:"provider_task_receipt",settled:true,replayed:true});
});

test("routes video.translate through the governed HeyGen adapter and checkpoints every target task",async()=>{
 const calls=[],checkpoints=[];
 const translationAdapter={provider:"heygen",supported:true,async createTranslation(input){
  calls.push(input);
  await input.onSubmitting({provider:"heygen",model:"video-translation",operation:"video.translate",requestHash:"a".repeat(64)});
  return {provider:"heygen",status:"queued",translationIds:["translation_123456","translation_654321"],
   targetLanguages:["es-ES","fr-FR"],submissionState:"submitted",financialState:"reserved",reservationId:"reservation-1"};
 }};
 const execute=createNeonWorkflowNodeExecutor({translationAdapter});
 await assert.rejects(()=>execute({node:{id:"translate-1",kind:"video.translate",
  config:{sourceAssetId:assetId,targetLanguages:["es-ES","fr-FR"],mode:"precision",estimate:{maximumUsd:2}},outputs:[{id:"translations"}]},
  job,run,idempotencyKey:"workflow:run-1:translate-1",persistCheckpoint:async value=>checkpoints.push(value)}),
  error=>error.code==="WORKFLOW_NODE_DEFERRED"&&error.retryAfterSeconds===30);
 assert.equal(calls.length,1);
 assert.equal(calls[0].sourceAssetId,assetId);
 assert.deepEqual(calls[0].targetLanguages,["es-ES","fr-FR"]);
 assert.equal(checkpoints[0].submissionState,"submitting");
 assert.deepEqual(checkpoints[1].translationIds,["translation_123456","translation_654321"]);
 assert.equal(checkpoints[1].provider,"heygen");
 assert.equal(checkpoints[1].financialState,"reserved");
 assert.equal("videoUrl" in checkpoints[1],false);
});

test("video.translate is blocked before any provider request when the governed adapter is absent",async()=>{
 const execute=createNeonWorkflowNodeExecutor();
 await assert.rejects(()=>execute({node:{id:"translate-1",kind:"video.translate",config:{targetLanguages:["es-ES"]}},job,run}),
  error=>error.code==="WORKFLOW_VIDEO_TRANSLATION_ADAPTER_NOT_READY"&&error.blocked===true);
});

test("video.translate requires an approved estimate and bounded target-language list",async()=>{
 let calls=0;
 const translationAdapter={provider:"heygen",supported:true,async createTranslation(){calls++;}};
 const execute=createNeonWorkflowNodeExecutor({translationAdapter});
 await assert.rejects(()=>execute({node:{id:"translate-1",kind:"video.translate",config:{sourceAssetId:assetId,targetLanguages:["es-ES"]}},job,run,persistCheckpoint:async()=>{}}),
  error=>error.code==="WORKFLOW_AUDIO_ESTIMATE_REQUIRED");
 await assert.rejects(()=>execute({node:{id:"translate-2",kind:"video.translate",config:{sourceAssetId:assetId,targetLanguages:[],estimate:{maximumUsd:1}}},job,run,persistCheckpoint:async()=>{}}),
  error=>error.code==="WORKFLOW_VIDEO_TRANSLATION_LANGUAGES_REQUIRED");
 assert.equal(calls,0);
});


test("video.translate returns completed private assets when all per-language tasks are already settled",async()=>{
 const translationAdapter={provider:"heygen",supported:true,async createTranslation(){
  return{provider:"heygen",status:"completed",translationIds:["translation_123456","translation_654321"],
   targetLanguages:["es-ES","fr-FR"],assetIds:[assetId,"423e4567-e89b-42d3-a456-426614174000"],
   subtitleAssetIds:[null,null],actualAmounts:[0.2,0.25],evidenceIds:["evidence-1","evidence-2"],
   evidenceReferences:["heygen:receipt:1","heygen:receipt:2"],settlementId:"node-settlement-1",settlementReference:"ledger:node:1",
   actualAmount:0.45,currency:"USD",settled:true,submissionState:"completed",financialState:"settled",replayed:true};
 }};
 const execute=createNeonWorkflowNodeExecutor({translationAdapter});
 const checkpoints=[];
 const output=await execute({node:{id:"translate-1",kind:"video.translate",config:{sourceAssetId:assetId,
  targetLanguages:["es-ES","fr-FR"],estimate:{maximumUsd:1}},outputs:[{id:"translations"}]},job,run,
  idempotencyKey:"workflow:run-1:translate-1",persistCheckpoint:async value=>checkpoints.push(value)});
 assert.equal(output.status,"completed");
 assert.deepEqual(output.assetIds,[assetId,"423e4567-e89b-42d3-a456-426614174000"]);
 assert.deepEqual(output.evidenceIds,["evidence-1","evidence-2"]);
 assert.equal(output.settled,true);
 assert.equal(checkpoints.length,1);
});

test("timeline capability is unavailable until a verified renderer and settlement adapter is ready",()=>{
 const unavailable=getNeonWorkflowNodeCapabilities();
 assert.equal(unavailable.nodes.timeline.ready,false);
 assert.equal(unavailable.nodes.timeline.reasonCode,"WORKFLOW_TIMELINE_RENDER_ADAPTER_NOT_REGISTERED");
 const ready=getNeonWorkflowNodeCapabilities({timelineExecutionReady:true});
 assert.equal(ready.nodes.timeline.ready,true);
 assert.ok(ready.supportedKinds.includes("timeline"));
});

test("dispatches timeline rendering only through the injected durable adapter and validates its receipt",async()=>{
 const calls=[];
 const timelineAdapter={provider:"ffmpeg",supported:true,supportedKinds:["timeline"],async execute(args){
  calls.push(args);
  return{provider:"ffmpeg",operation:"timeline.render",timelineId:"timeline-main",timelineRevision:7,
   assetId,assetIds:[assetId],mediaType:"video/mp4",sha256:"b".repeat(64),byteSize:128,
   settled:true,actualAmount:0.02,currency:"USD",evidenceId:"timeline-evidence",evidenceReference:"ledger:timeline:1"};
 }};
 const execute=createNeonWorkflowNodeExecutor({timelineAdapter});
 const output=await execute({node:{id:"render-1",kind:"timeline",config:{timelineId:"timeline-main",timelineRevision:7},outputs:[{id:"master"}]},
  job:{...job,id:"523e4567-e89b-42d3-a456-426614174000"},run:{...run,id:"423e4567-e89b-42d3-a456-426614174000"},
  idempotencyKey:"workflow:run-1:render-1"});
 assert.equal(calls.length,1);
 assert.equal(calls[0].node.kind,"timeline");
 assert.equal(output.master,assetId);
 assert.equal(output.operation,"timeline.render");
 assert.equal(output.settled,true);
 assert.equal(output.evidenceReference,"ledger:timeline:1");
});

test("timeline rendering remains fail-closed when the adapter is absent or its receipt is incomplete",async()=>{
 const execute=createNeonWorkflowNodeExecutor();
 await assert.rejects(()=>execute({node:{id:"render-1",kind:"timeline",config:{timelineId:"timeline-main",timelineRevision:7}},
  job:{...job,id:"523e4567-e89b-42d3-a456-426614174000"},run:{...run,id:"423e4567-e89b-42d3-a456-426614174000"}}),
  error=>error.code==="WORKFLOW_TIMELINE_RENDER_ADAPTER_NOT_READY");
 const invalid=createNeonWorkflowNodeExecutor({timelineAdapter:{provider:"ffmpeg",supported:true,supportedKinds:["timeline"],
  async execute(){return{provider:"ffmpeg",operation:"timeline.render",settled:true,assetId,assetIds:[assetId]};}}});
 await assert.rejects(()=>invalid({node:{id:"render-2",kind:"timeline",config:{timelineId:"timeline-main",timelineRevision:7}},
  job:{...job,id:"523e4567-e89b-42d3-a456-426614174000"},run:{...run,id:"423e4567-e89b-42d3-a456-426614174000"}}),
  error=>error.code==="WORKFLOW_TIMELINE_RESULT_UNVERIFIED");
});

test("additional dubbing language nodes persist a queued task and defer until provider completion",async()=>{
 const calls=[],checkpoints=[];
 const audioAdapter={provider:"elevenlabs",async addDubbingLanguage(input){
  calls.push(input);await input.onSubmitting({model:"dubbing_v2",operation:"dubbing.language.create",requestHash:"d".repeat(64)});
  return{provider:"elevenlabs",status:"queued",projectId:"proj_1234567890",languageId:"lang_abcdefgh1234",targetLanguage:"fr",operation:"dubbing.language.create"};
 },async generateSpeech(){},async generateSoundEffect(){},async createDubbing(){},async transcribeAudio(){},async alignAudio(){}};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 await assert.rejects(()=>execute({node:{id:"add-fr",kind:"audio.dubbing.add_language",config:{
  providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",sourceAssetId:assetId,targetLanguage:"fr",estimate:{maximumUsd:0.3}
 },outputs:[{id:"task"}]},job,run,persistCheckpoint:async value=>checkpoints.push(value)}),
 error=>error.code==="WORKFLOW_NODE_DEFERRED"&&error.retryAfterSeconds===30);
 assert.equal(calls.length,1);assert.equal(calls[0].providerProjectId,"proj_1234567890");assert.equal(calls[0].providerLanguageId,"lang_1234567890");
 assert.equal(calls[0].sourceAssetId,assetId);assert.equal(calls[0].targetLanguage,"fr");
 assert.equal(checkpoints[0].submissionState,"submitting");assert.equal(checkpoints[1].submissionState,"submitted");
 assert.equal(checkpoints[1].operation,"dubbing.language.create");assert.equal(checkpoints[1].languageId,"lang_abcdefgh1234");
});

test("dubbing transcript review nodes execute without a paid-generation estimate and checkpoint validated results",async()=>{
 const calls=[],checkpoints=[];
 const audioAdapter={provider:"elevenlabs",async getDubbingTranscript(input){calls.push(["source",input]);return{provider:"elevenlabs",revision:2,language:"en",segments:[{id:"segment-1",text:"Hello",start:0,end:1}]}},
  async getDubbingLanguageTranscript(input){calls.push(["target",input]);return{provider:"elevenlabs",revision:3,sourceLanguage:"en",targetLanguage:"es",segments:[{id:"segment-1",sourceText:"Hello",translation:"Hola",start:0,end:1}]}},
  async generateSpeech(){},async generateSoundEffect(){},async createDubbing(){},async transcribeAudio(){},async alignAudio(){}};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 const source=await execute({node:{id:"source-transcript",kind:"audio.dubbing.get_transcript",config:{providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890"}},
  job,run,persistCheckpoint:async value=>checkpoints.push(value)});
 const target=await execute({node:{id:"target-transcript",kind:"audio.dubbing.get_language_transcript",config:{providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890"}},
  job,run,persistCheckpoint:async value=>checkpoints.push(value)});
 assert.equal(source.revision,2);assert.equal(source.segments[0].text,"Hello");
 assert.equal(target.targetLanguage,"es");assert.equal(target.segments[0].translation,"Hola");
 assert.deepEqual(calls.map(x=>x[0]),["source","target"]);assert.equal(checkpoints.length,2);
});

test("dubbing translation edit node persists provider revision and stale output state",async()=>{
 const calls=[],checkpoints=[];
 const audioAdapter={provider:"elevenlabs",async updateDubbingTranslation(input){calls.push(input);return{provider:"elevenlabs",revision:4,status:"stale"}},
  async generateSpeech(){},async generateSoundEffect(){},async createDubbing(){},async transcribeAudio(){},async alignAudio(){}};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 const output=await execute({node:{id:"edit-translation",kind:"audio.dubbing.update_translation",config:{
  providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",segmentId:"segment-1",translation:"Hola a todos"}},
  job,run,persistCheckpoint:async value=>checkpoints.push(value)});
 assert.equal(calls.length,1);assert.equal(calls[0].translation,"Hola a todos");
 assert.equal(output.revision,4);assert.equal(output.status,"stale");assert.equal(checkpoints.length,1);
});

test("dubbing translation edit supports clearing a translation with explicit null",async()=>{
 let seen;
 const audioAdapter={provider:"elevenlabs",async updateDubbingTranslation(input){seen=input;return{provider:"elevenlabs",revision:5,status:"stale"}},
  async generateSpeech(){},async generateSoundEffect(){},async createDubbing(){},async transcribeAudio(){},async alignAudio(){}};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 await execute({node:{id:"clear-translation",kind:"audio.dubbing.update_translation",config:{
  providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",segmentId:"segment-1",translation:null}},
  job,run,persistCheckpoint:async()=>{}});
 assert.equal(seen.translation,null);
});

test("transcript review and translation edit nodes share the governed audio readiness gate",()=>{
 const unavailable=getNeonWorkflowNodeCapabilities();
 for(const kind of ["audio.dubbing.get_transcript","audio.dubbing.get_language_transcript","audio.dubbing.update_translation"]){
  assert.equal(unavailable.nodes[kind].ready,false);
  assert.equal(unavailable.nodes[kind].reasonCode,"WORKFLOW_AUDIO_ADAPTER_NOT_REGISTERED");
 }
 const ready=getNeonWorkflowNodeCapabilities({audioExecutionReady:true});
 for(const kind of ["audio.dubbing.get_transcript","audio.dubbing.get_language_transcript","audio.dubbing.update_translation"])assert.equal(ready.nodes[kind].ready,true);
});

test("dubbing regeneration workflow node persists billable usage and defers for webhook completion",async()=>{
 const calls=[],checkpoints=[];
 const audioAdapter={provider:"elevenlabs",async regenerateDubbingLanguage(input){
  calls.push(input);await input.onSubmitting({model:"dubbing_v2",operation:"dubbing.language.regenerate",requestHash:"e".repeat(64)});
  return{provider:"elevenlabs",status:"queued",projectId:"proj_1234567890",languageId:"lang_1234567890",
   operation:"dubbing.language.regenerate",regeneratedSeconds:4,chargedSeconds:1.5,freeRegenerationSecondsRemaining:36};
 },async generateSpeech(){},async generateSoundEffect(){},async createDubbing(){},async transcribeAudio(){},async alignAudio(){}};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 await assert.rejects(()=>execute({node:{id:"regen-fr",kind:"audio.dubbing.regenerate_language",config:{
  providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",estimate:{maximumUsd:0.4}}},
  job,run,idempotencyKey:"workflow:"+run.id+":regen-fr",persistCheckpoint:async value=>checkpoints.push(value)}),
  error=>error.code==="WORKFLOW_NODE_DEFERRED"&&error.retryAfterSeconds===30);
 assert.equal(calls.length,1);assert.equal(calls[0].providerProjectId,"proj_1234567890");
 assert.equal(checkpoints[0].submissionState,"submitting");assert.equal(checkpoints[1].submissionState,"submitted");
 assert.equal(checkpoints[1].chargedSeconds,1.5);assert.equal(checkpoints[1].operation,"dubbing.language.regenerate");
});

test("dubbing regeneration node is advertised only behind the governed audio adapter gate",()=>{
 const unavailable=getNeonWorkflowNodeCapabilities();
 assert.equal(unavailable.nodes["audio.dubbing.regenerate_language"].ready,false);
 const ready=getNeonWorkflowNodeCapabilities({audioExecutionReady:true});
 assert.equal(ready.nodes["audio.dubbing.regenerate_language"].ready,true);
});
