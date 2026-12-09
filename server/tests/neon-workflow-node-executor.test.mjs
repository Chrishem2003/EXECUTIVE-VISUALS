import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowNodeExecutor,getNeonWorkflowNodeCapabilities} from "../neon-workflow-node-executor.mjs";

const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const assetId="323e4567-e89b-42d3-a456-426614174000";
const asset={id:assetId,ownerId,projectId,objectPath:ownerId+"/"+projectId+"/"+assetId+"/source.png",
 mediaType:"image/png",byteSize:12,sha256:"a".repeat(64),state:"ready"};
const job={id:"423e4567-e89b-42d3-a456-426614174000",owner_id:ownerId,project_id:projectId};
const run={id:"523e4567-e89b-42d3-a456-426614174000",ownerId,projectId,snapshotHash:"c".repeat(64)};
const reservationContext=(nodeId,provider,model,requestHash)=>({
 state:"reserved",runId:run.id,jobId:job.id,ownerId,projectId,snapshotHash:run.snapshotHash,
 quoteHash:"f".repeat(64),currency:"USD",reservedCredits:10,providerBudgetReservations:[],
 providerReservations:[{nodeId,provider,model,requestHash,approvalId:"623e4567-e89b-42d3-a456-426614174000",currency:"USD",reservedAmount:"0.020000"}],
 quoteSnapshot:{providerLines:[{nodeId,provider,model,requestHash,approvalId:"623e4567-e89b-42d3-a456-426614174000",currency:"USD",reservedAmount:"0.020000"}]}
});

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
 const output=await execute({node:{id:"speech-1",kind:"audio.speech.generate",config:{text:"Hello world",voiceId:"voice-1",estimate:{maximumUsd:0.02},settings:{stability:0.5}},outputs:[{id:"audio"}]},job,run,idempotencyKey:"workflow:run-1:speech-1",financialContext:reservationContext("speech-1","elevenlabs","eleven_multilingual_v2","a".repeat(64)),assertLease:async()=>{checks++;},persistCheckpoint:async value=>{checkpoints.push(value);}});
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


test("blocks provider execution when the actual request hash, model or provider differs from the reserved quote",async()=>{
 const cases=[
  {name:"request hash",context:reservationContext("speech-reservation","elevenlabs","eleven_multilingual_v2","a".repeat(64)),
   detail:{model:"eleven_multilingual_v2",operation:"speech.generate",requestHash:"b".repeat(64)}},
  {name:"model",context:reservationContext("speech-reservation","elevenlabs","approved-model","a".repeat(64)),
   detail:{model:"eleven_multilingual_v2",operation:"speech.generate",requestHash:"a".repeat(64)}},
  {name:"provider",context:reservationContext("speech-reservation","runway","eleven_multilingual_v2","a".repeat(64)),
   detail:{model:"eleven_multilingual_v2",operation:"speech.generate",requestHash:"a".repeat(64)}}
 ];
 for(const scenario of cases){
  let providerCalls=0,checkpointCalls=0;
  const audioAdapter={provider:"elevenlabs",async generateSpeech(input){
   await input.onSubmitting(scenario.detail);
   providerCalls++;
   return {provider:"elevenlabs",model:"eleven_multilingual_v2",operation:"speech.generate",assetId,
    submissionState:"completed",providerTaskId:"req_1234567890",actualAmount:0.02,currency:"USD",
    evidenceId:"evidence-1",evidenceReference:"elevenlabs:req_1234567890"};
  },async generateSoundEffect(){},async createDubbing(){}};
  const execute=createNeonWorkflowNodeExecutor({audioAdapter});
  await assert.rejects(()=>execute({node:{id:"speech-reservation",kind:"audio.speech.generate",
   config:{text:"Hello",voiceId:"voice-1",estimate:{maximumUsd:1}}},job,run,
   financialContext:scenario.context,persistCheckpoint:async()=>{checkpointCalls++;}}),
   error=>error.code==="WORKFLOW_FINANCIAL_CONTEXT_MISMATCH"&&error.blocked===true,
   scenario.name);
  assert.equal(providerCalls,0,scenario.name+" provider must not be invoked after rejected preflight");
  assert.equal(checkpointCalls,0,scenario.name+" invalid submission must not be persisted");
 }
});

test("binds provider submission checkpoints to exact job, tenant, snapshot, approval and reserved amount",async()=>{
 const nodeId="speech-reservation";
 const detail={model:"eleven_multilingual_v2",operation:"speech.generate",requestHash:"a".repeat(64)};
 const base=reservationContext(nodeId,"elevenlabs","eleven_multilingual_v2",detail.requestHash);
 const scenarios=[
  {name:"reservation no longer active",patch:{state:"released"}},
  {name:"wrong job",patch:{jobId:"723e4567-e89b-42d3-a456-426614174000"}},
  {name:"wrong run",patch:{runId:"723e4567-e89b-42d3-a456-426614174000"}},
  {name:"wrong owner",patch:{ownerId:"723e4567-e89b-42d3-a456-426614174000"}},
  {name:"wrong project",patch:{projectId:"723e4567-e89b-42d3-a456-426614174000"}},
  {name:"wrong workflow snapshot",patch:{snapshotHash:"b".repeat(64)}},
  {name:"malformed quote identity",patch:{quoteHash:"not-a-hash"}},
  {name:"approval mismatch",patch:{providerReservations:[{...base.providerReservations[0],approvalId:"823e4567-e89b-42d3-a456-426614174000"}]}},
  {name:"reserved amount mismatch",patch:{providerReservations:[{...base.providerReservations[0],reservedAmount:"0.030000"}]}},
  {name:"currency mismatch",patch:{providerReservations:[{...base.providerReservations[0],currency:"EUR"}]}},
  {name:"duplicate reservation",patch:{providerReservations:[...base.providerReservations,...base.providerReservations]}}
 ];
 for(const scenario of scenarios){
  let remoteCalls=0,checkpointCalls=0;
  const context={...base,...scenario.patch};
  const audioAdapter={provider:"elevenlabs",async generateSpeech(input){
   await input.onSubmitting(detail);
   remoteCalls++;
   return {provider:"elevenlabs",model:"eleven_multilingual_v2",operation:"speech.generate",assetId,
    submissionState:"completed",providerTaskId:"req_1234567890",actualAmount:0.02,currency:"USD",
    evidenceId:"evidence-1",evidenceReference:"elevenlabs:req_1234567890",settlement:{settled:true}};
  },async generateSoundEffect(){},async createDubbing(){}};
  const execute=createNeonWorkflowNodeExecutor({audioAdapter});
  await assert.rejects(()=>execute({node:{id:nodeId,kind:"audio.speech.generate",
   config:{text:"Hello",voiceId:"voice-1",estimate:{maximumUsd:1}}},job,run,financialContext:context,
   persistCheckpoint:async()=>{checkpointCalls++;}}),
   error=>error.code==="WORKFLOW_FINANCIAL_CONTEXT_MISMATCH"||error.code==="WORKFLOW_PROVIDER_RESERVATION_REQUIRED",
   scenario.name);
  assert.equal(remoteCalls,0,scenario.name+" must block remote submission");
  assert.equal(checkpointCalls,0,scenario.name+" must not persist an invalid submission checkpoint");
 }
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
 await assert.rejects(()=>execute({node:{id:"dub-1",kind:"audio.dubbing.create",config:{sourceAssetId:assetId,targetLanguage:"fr-FR",sourceDurationSeconds:4,estimate:{maximumUsd:2}},outputs:[{id:"task"}]},job,run,financialContext:reservationContext("dub-1","elevenlabs","dubbing_v2","a".repeat(64)),persistCheckpoint:async value=>{checkpoints.push(value);}}),
  error=>error.code==="WORKFLOW_NODE_DEFERRED"&&error.retryAfterSeconds===30);
 assert.deepEqual(checkpoints.at(-1),{task:{providerProjectId:"provider-project",languageId:"provider-language",targetLanguage:"fr-FR"},status:"queued",provider:"elevenlabs",model:"dubbing_v2",providerProjectId:"provider-project",languageId:"provider-language",targetLanguage:"fr-FR",sourceAssetId:assetId,submissionState:"submitted"});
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
  assert.equal(input.node.kind,"image.generate");
  await input.persistCheckpoint({submissionState:"submitting",provider:"gemini",model:"gemini-3.1-flash-image",requestHash:"a".repeat(64)});
  calls++;
  return {provider:"gemini",model:"gemini-3.1-flash-image",assetIds:[assetId],actualAmount:0.02,currency:"USD",evidenceReference:"image-receipt-1",evidenceId:"image-receipt-id-1"};
 }};
 const execute=createNeonWorkflowNodeExecutor({imageAdapter});
 const output=await execute({node:{id:"image-1",kind:"image.generate",config:{provider:"gemini"},outputs:[{id:"image"}]},job,run,
  financialContext:reservationContext("image-1","gemini","gemini-3.1-flash-image","a".repeat(64)),
  persistCheckpoint:async()=>{}});
 assert.equal(calls,1);
 assert.equal(output.image,assetId);
 assert.equal(output.assetId,assetId);
 assert.equal(output.evidenceReference,"image-receipt-1");
});

test("rejects image and video adapter results that omit the pre-submission checkpoint",async()=>{
 const image=createNeonWorkflowNodeExecutor({imageAdapter:{supported:true,async execute(){
  return {provider:"gemini",model:"image-model",assetIds:[assetId],actualAmount:0.01,currency:"USD",evidenceReference:"receipt",evidenceId:"evidence"};
 }}});
 await assert.rejects(()=>image({node:{id:"image-no-checkpoint",kind:"image.generate"},job,run,
  financialContext:reservationContext("image-no-checkpoint","gemini","image-model","e".repeat(64))}),
  error=>error.code==="WORKFLOW_PROVIDER_SUBMISSION_CHECKPOINT_REQUIRED"&&error.blocked===true);
 const video=createNeonWorkflowNodeExecutor({videoAdapter:{supported:true,async execute(){
  return {provider:"runway",model:"video-model",assetIds:[assetId],providerTaskId:"task-1",actualAmount:0.01,currency:"USD",evidenceReference:"receipt"};
 }}});
 await assert.rejects(()=>video({node:{id:"video-no-checkpoint",kind:"video.generate"},job,run,
  financialContext:reservationContext("video-no-checkpoint","runway","video-model","f".repeat(64))}),
  error=>error.code==="WORKFLOW_PROVIDER_SUBMISSION_CHECKPOINT_REQUIRED"&&error.blocked===true);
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
  await input.persistCheckpoint({submissionState:"submitting",provider:"runway",model:"model-router",requestHash:"d".repeat(64)});
  await input.persistCheckpoint({submissionState:"submitted",providerTaskId:"task-1"});
  return {submissionState:"completed",provider:"runway",model:"model-router",providerTaskId:"task-1",
   assetIds:[assetId],actualAmount:0.02,currency:"USD",evidenceReference:"receipt-1"};
 }};
 const execute=createNeonWorkflowNodeExecutor({videoAdapter});
 const output=await execute({node:{id:"video-1",kind:"video.generate",config:{provider:"runway",model:"model-router"},outputs:[{id:"video"}]},
  job,run,financialContext:reservationContext("video-1","runway","model-router","d".repeat(64)),checkpointOutput:null,idempotencyKey:"workflow:run:video-1",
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
 assert.deepEqual(output,{task:assetId,status:"completed",provider:"elevenlabs",model:"dubbing_v2",providerProjectId:"proj_1234567890",languageId:"lang_1234567890",targetLanguage:"fr-FR",sourceAssetId:assetId,assetId,audio:assetId,subtitleAssetId:null,submissionState:"completed",providerTaskId:"proj_1234567890:lang_1234567890",actualAmount:0.1,currency:"USD",evidenceId:"dubbing-evidence",evidenceReference:"elevenlabs:proj_1234567890:lang_1234567890",evidenceType:"provider_task_receipt",settled:true,replayed:true});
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
  job,run,idempotencyKey:"workflow:run-1:translate-1",financialContext:reservationContext("translate-1","heygen","video-translation","a".repeat(64)),persistCheckpoint:async value=>checkpoints.push(value)}),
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


test("enforces Supabase identity consent for image, video and voice generation before provider execution",async()=>{
 const profile={id:"character-1",consent:{kind:"authorized",scopes:["likeness","face-animation","voice"],evidenceReference:"signed-release-2026",expiresAt:"2099-01-01"}};
 const workspaceCalls=[],providerCalls=[];
 const workspaceContext=async input=>{workspaceCalls.push(input);return{revision:3,document:{characters:[profile]}};};
 const imageAdapter={supported:true,async execute(input){await input.persistCheckpoint({submissionState:"submitting",provider:"gemini",model:"gemini-3.1-flash-image",requestHash:"a".repeat(64)});providerCalls.push("image");return{provider:"gemini",model:"gemini-3.1-flash-image",assetIds:[assetId],actualAmount:0.02,currency:"USD",evidenceReference:"image-receipt",evidenceId:"image-evidence"};}};
 const videoAdapter={supported:true,async execute(input){await input.persistCheckpoint({submissionState:"submitting",provider:"runway",model:"model-router",requestHash:"b".repeat(64)});providerCalls.push("video");return{provider:"runway",model:"model-router",providerTaskId:"task-1",assetIds:[assetId],actualAmount:0.02,currency:"USD",evidenceReference:"video-receipt"};}};
 const audioAdapter={provider:"elevenlabs",async generateSpeech(input){await input.onSubmitting({model:"eleven_multilingual_v2",operation:"speech.generate",requestHash:"c".repeat(64)});providerCalls.push("voice");return{provider:"elevenlabs",model:"eleven_multilingual_v2",operation:"speech.generate",assetId,usage:{inputCharacters:5},settlement:{settled:true},submissionState:"completed",providerTaskId:"req_1234567890",actualAmount:0.02,currency:"USD",evidenceId:"voice-evidence",evidenceReference:"elevenlabs:req_1234567890"};},async generateSoundEffect(){},async createDubbing(){}};
 const execute=createNeonWorkflowNodeExecutor({workspaceContext,imageAdapter,videoAdapter,audioAdapter});
 await execute({node:{id:"image-consent",kind:"image.generate",config:{identityProfileId:"character-1",provider:"gemini"},outputs:[{id:"image"}]},job,run,financialContext:reservationContext("image-consent","gemini","gemini-3.1-flash-image","a".repeat(64)),persistCheckpoint:async()=>{}});
 await execute({node:{id:"video-consent",kind:"video.generate",config:{identityProfileId:"character-1",provider:"runway",model:"model-router"},outputs:[{id:"video"}]},job,run,financialContext:reservationContext("video-consent","runway","model-router","b".repeat(64)),idempotencyKey:"workflow:run-1:video-consent",persistCheckpoint:async()=>{},assertLease:async()=>{}});
 await execute({node:{id:"voice-consent",kind:"audio.speech.generate",config:{identityProfileId:"character-1",text:"Hello",voiceId:"voice-1",estimate:{maximumUsd:1}},outputs:[{id:"audio"}]},job,run,financialContext:reservationContext("voice-consent","elevenlabs","eleven_multilingual_v2","c".repeat(64)),persistCheckpoint:async()=>{}});
 assert.deepEqual(providerCalls,["image","video","voice"]);
 assert.deepEqual(workspaceCalls.map(call=>({ownerId:call.ownerId,projectId:call.projectId})),[{ownerId,projectId},{ownerId,projectId},{ownerId,projectId}]);
});

test("fails closed on missing workspace context or missing identity profile before image provider execution",async()=>{
 let calls=0;
 const imageAdapter={supported:true,async execute(){calls++;return{provider:"gemini",model:"model",assetIds:[assetId],actualAmount:0,currency:"USD",evidenceReference:"receipt",evidenceId:"evidence"};}};
 const node={id:"image-consent",kind:"image.generate",config:{identityProfileId:"character-1"},outputs:[{id:"image"}]};
 const missingResolver=createNeonWorkflowNodeExecutor({imageAdapter});
 await assert.rejects(()=>missingResolver({node,job,run}),error=>error.code==="WORKFLOW_WORKSPACE_CONTEXT_NOT_READY"&&error.blocked===true);
 const missingProfile=createNeonWorkflowNodeExecutor({imageAdapter,workspaceContext:async()=>({document:{characters:[]}})});
 await assert.rejects(()=>missingProfile({node,job,run}),error=>error.code==="IDENTITY_PROFILE_NOT_FOUND"&&error.blocked===true);
 assert.equal(calls,0);
});

test("rejects identity use when recorded consent does not cover the requested workflow scope",async()=>{
 let calls=0;
 const imageAdapter={supported:true,async execute(){calls++;return{provider:"gemini",model:"model",assetIds:[assetId],actualAmount:0,currency:"USD",evidenceReference:"receipt",evidenceId:"evidence"};}};
 const execute=createNeonWorkflowNodeExecutor({imageAdapter,workspaceContext:async()=>({document:{characters:[
  {id:"character-1",consent:{kind:"authorized",scopes:["voice"],evidenceReference:"release",expiresAt:"2099-01-01"}}
 ]}})});
 await assert.rejects(()=>execute({node:{id:"image-consent",kind:"image.generate",config:{identityProfileId:"character-1"}},job,run}),error=>error.code==="IDENTITY_PERMISSION_REQUIRED"&&error.blocked===true);
 assert.equal(calls,0);
});


test("video identity execution enforces every explicitly declared consent scope before provider invocation",async()=>{
 const providerCalls=[];
 const imageProfile={id:"character-1",consent:{kind:"authorized",scopes:["face-animation","lip-sync"],
  evidenceReference:"signed-release-2026",expiresAt:"2099-01-01"}};
 const videoAdapter={supported:true,async execute(input){await input.persistCheckpoint({submissionState:"submitting",provider:"runway",model:"model-router",requestHash:"d".repeat(64)});providerCalls.push("video");return{
  provider:"runway",model:"model-router",providerTaskId:"task-512",assetIds:[assetId],
  actualAmount:0.02,currency:"USD",evidenceReference:"video-receipt"};}};
 const execute=createNeonWorkflowNodeExecutor({videoAdapter,
  workspaceContext:async()=>({document:{characters:[imageProfile]}})});
 const node={id:"video-multiscope",kind:"video.generate",
  config:{identityProfileId:"character-1",identityUseScopes:["face-animation","lip-sync"]},outputs:[{id:"video"}]};
 await execute({node,job,run,financialContext:reservationContext("video-multiscope","runway","model-router","d".repeat(64)),
  idempotencyKey:"workflow:run-1:video-multiscope",persistCheckpoint:async()=>{},assertLease:async()=>{}});
 assert.deepEqual(providerCalls,["video"]);
});

test("video identity execution blocks when any declared consent scope is missing or malformed",async()=>{
 let calls=0;
 const profile={id:"character-1",consent:{kind:"authorized",scopes:["face-animation"],
  evidenceReference:"signed-release-2026",expiresAt:"2099-01-01"}};
 const videoAdapter={supported:true,async execute(){calls++;return{
  provider:"runway",model:"model-router",providerTaskId:"task-512",assetIds:[assetId],
  actualAmount:0.02,currency:"USD",evidenceReference:"video-receipt"};}};
 const execute=createNeonWorkflowNodeExecutor({videoAdapter,
  workspaceContext:async()=>({document:{characters:[profile]}})});
 const baseNode={id:"video-multiscope",kind:"video.generate",
  config:{identityProfileId:"character-1",identityUseScopes:["face-animation","lip-sync"]}};
 await assert.rejects(()=>execute({node:baseNode,job,run,financialContext:{state:"reserved"},
  idempotencyKey:"workflow:run-1:video-multiscope",persistCheckpoint:async()=>{},assertLease:async()=>{}}),
  error=>error.code==="IDENTITY_PERMISSION_REQUIRED"&&error.blocked===true);
 await assert.rejects(()=>execute({node:{...baseNode,config:{...baseNode.config,identityUseScopes:"lip-sync"}},
  job,run,financialContext:{state:"reserved"},idempotencyKey:"workflow:run-1:video-malformed",
  persistCheckpoint:async()=>{},assertLease:async()=>{}}),
  error=>error.code==="IDENTITY_SCOPE_INVALID"&&error.blocked===true);
 assert.equal(calls,0);
});


test("blocks identity-use scope declarations that omit a selected identity profile before provider execution",async()=>{
 let calls=0;
 const videoAdapter={supported:true,async execute(){calls++;return{
  provider:"runway",model:"model-router",providerTaskId:"task-513",assetIds:[assetId],
  actualAmount:0.02,currency:"USD",evidenceReference:"video-receipt"};}};
 const execute=createNeonWorkflowNodeExecutor({videoAdapter});
 await assert.rejects(()=>execute({node:{id:"video-no-profile",kind:"video.generate",
  config:{identityUseScopes:["face-animation"]}},job,run,financialContext:{state:"reserved"},
  idempotencyKey:"workflow:run-1:video-no-profile",persistCheckpoint:async()=>{},assertLease:async()=>{}}),
  error=>error.code==="IDENTITY_PROFILE_REQUIRED"&&error.blocked===true);
 await assert.rejects(()=>execute({node:{id:"video-invalid-profile",kind:"video.generate",
  config:{identityProfileId:{id:"character-1"}}},job,run,financialContext:{state:"reserved"},
  idempotencyKey:"workflow:run-1:video-invalid-profile",persistCheckpoint:async()=>{},assertLease:async()=>{}}),
  error=>error.code==="IDENTITY_PROFILE_INVALID"&&error.blocked===true);
 assert.equal(calls,0);
});

test("resolves a blank configured identity profile from the connected identity input",async()=>{
 const calls=[];
 const profile={id:"character-1",consent:{kind:"authorized",scopes:["face-animation"],
  evidenceReference:"signed-release-2026",expiresAt:"2099-01-01"}};
 const videoAdapter={supported:true,async execute(input){await input.persistCheckpoint({submissionState:"submitting",provider:"runway",model:"model-router",requestHash:"e".repeat(64)});calls.push("video");return{
  provider:"runway",model:"model-router",providerTaskId:"task-513",assetIds:[assetId],
  actualAmount:0.02,currency:"USD",evidenceReference:"video-receipt"};}};
 const execute=createNeonWorkflowNodeExecutor({videoAdapter,
  workspaceContext:async()=>({document:{characters:[profile]}})});
 await execute({node:{id:"video-connected-profile",kind:"video.generate",
  config:{identityProfileId:"",provider:"runway",model:"model-router"}},
  dependencies:[{edge:{targetPortId:"identityProfileId",sourcePortId:"identity"},
   output:{identity:"character-1"}}],job,run,financialContext:reservationContext("video-connected-profile","runway","model-router","e".repeat(64)),
  idempotencyKey:"workflow:run-1:video-connected-profile",persistCheckpoint:async()=>{},assertLease:async()=>{}});
 assert.deepEqual(calls,["video"]);
});


test("audio dubbing requires voice consent before the ElevenLabs dubbing adapter is invoked",async()=>{
 let calls=0;
 const profile={id:"character-1",consent:{kind:"authorized",scopes:["likeness"],
  evidenceReference:"signed-release-2026",expiresAt:"2099-01-01"}};
 const audioAdapter={provider:"elevenlabs",async generateSpeech(){},async generateSoundEffect(){},
  async createDubbing(){calls++;return{provider:"elevenlabs",projectId:"dub-project",languageId:"en",
   status:"queued"};}};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter,
  workspaceContext:async()=>({document:{characters:[profile]}})});
 await assert.rejects(()=>execute({node:{id:"dubbing-consent",kind:"audio.dubbing.create",
  config:{identityProfileId:"character-1",sourceAssetId:assetId,targetLanguage:"en",estimate:{maximumUsd:1}}},
  job,run,persistCheckpoint:async()=>{}}),
  error=>error.code==="IDENTITY_PERMISSION_REQUIRED"&&error.blocked===true);
 assert.equal(calls,0);
});

test("video translation requires face-animation and voice consent before HeyGen submission",async()=>{
 let calls=0;
 const profile={id:"character-1",consent:{kind:"authorized",scopes:["voice"],
  evidenceReference:"signed-release-2026",expiresAt:"2099-01-01"}};
 const translationAdapter={supported:true,provider:"heygen",async createTranslation(){calls++;return{};}};
 const execute=createNeonWorkflowNodeExecutor({translationAdapter,
  workspaceContext:async()=>({document:{characters:[profile]}})});
 await assert.rejects(()=>execute({node:{id:"translation-consent",kind:"video.translate",
  config:{identityProfileId:"character-1",sourceAssetId:assetId,targetLanguages:["fr"],estimate:{maximumUsd:1}}},
  job,run,persistCheckpoint:async()=>{}}),
  error=>error.code==="IDENTITY_PERMISSION_REQUIRED"&&error.blocked===true);
 assert.equal(calls,0);
});


test("image identity authorization keeps likeness mandatory and enforces every additional declared scope",async()=>{
 let calls=0;
 const imageAdapter={supported:true,async execute(){calls++;return{
  provider:"gemini",model:"model",assetIds:[assetId],actualAmount:0.02,currency:"USD",
  evidenceReference:"image-receipt",evidenceId:"image-evidence"};}};
 const execute=createNeonWorkflowNodeExecutor({imageAdapter,
  workspaceContext:async()=>({document:{characters:[{id:"character-1",consent:{
   kind:"authorized",scopes:["likeness"],evidenceReference:"release",expiresAt:"2099-01-01"}}]}})});
 await assert.rejects(()=>execute({node:{id:"image-extra-scope",kind:"image.generate",
  config:{identityProfileId:"character-1",identityUseScopes:["voice"]}},job,run}),
  error=>error.code==="IDENTITY_PERMISSION_REQUIRED"&&error.blocked===true);
 assert.equal(calls,0);
});

test("video identity authorization cannot replace mandatory face-animation with optional scopes",async()=>{
 let calls=0;
 const videoAdapter={supported:true,async execute(){calls++;return{
  provider:"runway",model:"model-router",providerTaskId:"task-515",assetIds:[assetId],
  actualAmount:0.02,currency:"USD",evidenceReference:"video-receipt"};}};
 const execute=createNeonWorkflowNodeExecutor({videoAdapter,
  workspaceContext:async()=>({document:{characters:[{id:"character-1",consent:{
   kind:"authorized",scopes:["lip-sync"],evidenceReference:"release",expiresAt:"2099-01-01"}}]}})});
 await assert.rejects(()=>execute({node:{id:"video-mandatory-scope",kind:"video.generate",
  config:{identityProfileId:"character-1",identityUseScopes:["lip-sync"]}},job,run,
  financialContext:{state:"reserved"},idempotencyKey:"workflow:run-1:video-mandatory-scope",
  persistCheckpoint:async()=>{},assertLease:async()=>{}}),
  error=>error.code==="IDENTITY_PERMISSION_REQUIRED"&&error.blocked===true);
 assert.equal(calls,0);
});

test("identity scope declarations must be arrays and are rejected for non-identity sound effects",async()=>{
 let calls=0;
 const audioAdapter={provider:"elevenlabs",async generateSpeech(){},async generateSoundEffect(){calls++;return{
  provider:"elevenlabs",model:"sound",operation:"sound_effect.generate",assetId,usage:{},
  settlement:{settled:true},submissionState:"completed",providerTaskId:"req_1234567890",
  actualAmount:0.02,currency:"USD",evidenceId:"sound-evidence",evidenceReference:"sound-receipt"};},
  async createDubbing(){return{};}};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 await assert.rejects(()=>execute({node:{id:"sound-identity-scope",kind:"audio.sound_effect.generate",
  config:{prompt:"rain",estimate:{maximumUsd:1},identityUseScopes:["voice"]}},job,run,
  persistCheckpoint:async()=>{}}),
  error=>error.code==="IDENTITY_SCOPE_NOT_APPLICABLE"&&error.blocked===true);
 assert.equal(calls,0);
});


test("rejects conflicting configured and connected identity profiles before workspace access or provider execution",async()=>{
 let workspaceCalls=0,providerCalls=0;
 const imageAdapter={supported:true,async execute(){providerCalls++;return{
  provider:"gemini",model:"model",assetIds:[assetId],actualAmount:0.02,currency:"USD",
  evidenceReference:"image-receipt",evidenceId:"image-evidence"};}};
 const execute=createNeonWorkflowNodeExecutor({imageAdapter,workspaceContext:async()=>{
  workspaceCalls++;return{document:{characters:[
   {id:"character-a",consent:{kind:"fictional"}},
   {id:"character-b",consent:{kind:"fictional"}}
  ]}};
 }});
 await assert.rejects(()=>execute({node:{id:"image-conflicting-identity",kind:"image.generate",
  config:{identityProfileId:"character-a"}},dependencies:[{edge:{targetPortId:"identityProfileId",sourcePortId:"identity"},
   output:{identity:"character-b"}}],job,run}),
  error=>error.code==="IDENTITY_PROFILE_CONFLICT"&&error.blocked===true);
 assert.equal(workspaceCalls,0);
 assert.equal(providerCalls,0);
});


test("malformed identity profile record IDs are blocked before provider execution",async()=>{
 let providerCalls=0;
 const imageAdapter={supported:true,async execute(){providerCalls++;return{
  provider:"gemini",model:"model",assetIds:[assetId],actualAmount:0.02,currency:"USD",
  evidenceReference:"image-receipt",evidenceId:"image-evidence"};}};
 const execute=createNeonWorkflowNodeExecutor({imageAdapter,
  workspaceContext:async()=>({document:{characters:[{id:123,consent:{kind:"fictional"}}]}})});
 await assert.rejects(()=>execute({node:{id:"image-malformed-profile-id",kind:"image.generate",
  config:{identityProfileId:"123"}},job,run}),
  error=>error.code==="IDENTITY_PROFILE_INVALID"&&error.blocked===true);
 assert.equal(providerCalls,0);
});


test("duplicate project identity profile IDs are rejected as ambiguous before provider execution",async()=>{
 let providerCalls=0,workspaceCalls=0;
 const imageAdapter={supported:true,async execute(){providerCalls++;return{
  provider:"gemini",model:"model",assetIds:[assetId],actualAmount:0.02,currency:"USD",
  evidenceReference:"image-receipt",evidenceId:"image-evidence"};}};
 const execute=createNeonWorkflowNodeExecutor({imageAdapter,workspaceContext:async()=>{
  workspaceCalls++;
  return{document:{characters:[
   {id:"character-duplicate",consent:{kind:"fictional"}},
   {id:" character-duplicate ",consent:{kind:"fictional"}}
  ]}};
 }});
 await assert.rejects(()=>execute({node:{id:"image-ambiguous-identity",kind:"image.generate",
  config:{identityProfileId:"character-duplicate"}},job,run}),
  error=>error.code==="IDENTITY_PROFILE_NOT_FOUND"&&error.blocked===true);
 assert.equal(workspaceCalls,1);
 assert.equal(providerCalls,0);
});


test("malformed consent evidence metadata blocks executor before image provider invocation",async()=>{
 let providerCalls=0;
 const imageAdapter={supported:true,async execute(){providerCalls++;return{
  provider:"gemini",model:"model",assetIds:[assetId],actualAmount:0.02,currency:"USD",
  evidenceReference:"image-receipt",evidenceId:"image-evidence"};}};
 const execute=createNeonWorkflowNodeExecutor({imageAdapter,workspaceContext:async()=>({
  document:{characters:[{id:"character-invalid-consent",consent:{
   kind:"authorized",scopes:["likeness"],evidenceReference:{toString:()=>"forged-reference"},
   expiresAt:"2099-01-01"}}]}
 })});
 await assert.rejects(()=>execute({node:{id:"image-invalid-consent-record",kind:"image.generate",
  config:{identityProfileId:"character-invalid-consent"}},job,run}),
  error=>error.code==="IDENTITY_CONSENT_INVALID"&&error.blocked===true);
 assert.equal(providerCalls,0);
});


test("image identity consent is durably checkpointed before provider invocation and included in final output",async()=>{
 const checkpoints=[];
 const expected=[{profileId:"character-a",scope:"likeness",basis:"fictional"}];
 let providerCalls=0;
 const imageAdapter={supported:true,async execute(input){
  providerCalls++;
  assert.deepEqual(input.identityConsent,expected);
  assert.deepEqual(checkpoints[0].identityConsent,expected);
  assert.equal(checkpoints[0].identityConsentState,"verified");
  await input.persistCheckpoint({submissionState:"submitting",provider:"gemini",model:"image-model",requestHash:"a".repeat(64)});
  await input.persistCheckpoint({providerTaskId:"gemini-task-522"});
  return{provider:"gemini",model:"image-model",assetIds:[assetId],actualAmount:0.02,currency:"USD",
   evidenceReference:"image-receipt",evidenceId:"image-evidence"};
 }};
 const execute=createNeonWorkflowNodeExecutor({imageAdapter,workspaceContext:async()=>({document:{
  characters:[{id:"character-a",consent:{kind:"fictional"}}]
 }})});
 const output=await execute({node:{id:"image-consent-audit",kind:"image.generate",config:{identityProfileId:"character-a"}},
  job,run,idempotencyKey:"workflow:"+run.ownerId+":image-consent-audit",
  financialContext:reservationContext("image-consent-audit","gemini","image-model","a".repeat(64)),
  persistCheckpoint:async value=>{checkpoints.push(value);}});
 assert.equal(providerCalls,1);
 assert.deepEqual(output.identityConsent,expected);
 assert.equal(checkpoints.at(-1).identityConsentState,"verified");
 assert.equal(checkpoints.length,3,"consent preflight and two incremental provider receipts are persisted");
 assert.equal(checkpoints[2].submissionState,"submitting","incremental checkpoints must preserve prior submission state");
 assert.equal(checkpoints[2].provider,"gemini");
 assert.equal(checkpoints[2].providerTaskId,"gemini-task-522");
});

test("identity-based image generation blocks before provider submission when consent audit cannot be checkpointed",async()=>{
 let providerCalls=0;
 const imageAdapter={supported:true,async execute(){providerCalls++;return{};}};
 const execute=createNeonWorkflowNodeExecutor({imageAdapter,workspaceContext:async()=>({document:{
  characters:[{id:"character-a",consent:{kind:"fictional"}}]
 }})});
 await assert.rejects(()=>execute({node:{id:"image-no-audit",kind:"image.generate",config:{identityProfileId:"character-a"}},job,run}),
  error=>error.code==="IDENTITY_AUDIT_CHECKPOINT_REQUIRED"&&error.blocked===true);
 assert.equal(providerCalls,0);
});

test("video translation carries verified identity consent through submission and queued checkpoints",async()=>{
 const checkpoints=[];
 const expected=[
  {profileId:"character-a",scope:"face-animation",basis:"fictional"},
  {profileId:"character-a",scope:"voice",basis:"fictional"}
 ];
 let providerCalls=0;
 const translationAdapter={supported:true,provider:"heygen",async createTranslation(input){
  providerCalls++;
  assert.deepEqual(input.identityConsent,expected);
  await input.onSubmitting({provider:"heygen",model:"video-translation",requestHash:"a".repeat(64)});
  return{provider:"heygen",translationIds:["translation-1"],targetLanguages:["fr"],status:"queued",
   submissionState:"submitted",financialState:"reserved",reservationId:"reservation-1"};
 }};
 const execute=createNeonWorkflowNodeExecutor({translationAdapter,workspaceContext:async()=>({document:{
  characters:[{id:"character-a",consent:{kind:"fictional"}}]
 }})});
 await assert.rejects(()=>execute({node:{id:"translate-consent-audit",kind:"video.translate",config:{
  identityProfileId:"character-a",sourceAssetId:assetId,targetLanguages:["fr"],estimate:{maximumUsd:1}
 }},job,run,idempotencyKey:"workflow:"+run.ownerId+":translate-consent-audit",
  financialContext:reservationContext("translate-consent-audit","heygen","video-translation","a".repeat(64)),
  persistCheckpoint:async value=>{checkpoints.push(value);}}),
  error=>error.code==="WORKFLOW_NODE_DEFERRED");
 assert.equal(providerCalls,1);
 assert.equal(checkpoints.length,3);
 for(const checkpoint of checkpoints){
  assert.deepEqual(checkpoint.identityConsent,expected);
  assert.equal(checkpoint.identityConsentState,"verified");
 }
});

test("speech generation preserves voice consent evidence across preflight, submission and settled output",async()=>{
 const checkpoints=[];
 const expected=[{profileId:"character-a",scope:"voice",basis:"fictional"}];
 let providerCalls=0;
 const audioAdapter={provider:"elevenlabs",
  async generateSpeech(input){
   providerCalls++;
   assert.deepEqual(input.identityConsent,expected);
   await input.onSubmitting({model:"eleven_multilingual_v2",operation:"speech.generate",requestHash:"b".repeat(64)});
   return{provider:"elevenlabs",model:"eleven_multilingual_v2",operation:"speech.generate",assetId,
    usage:{inputCharacters:5},settlement:{settled:true},submissionState:"completed",
    providerTaskId:"req_1234567890",actualAmount:0.02,currency:"USD",
    evidenceId:"speech-evidence",evidenceReference:"elevenlabs:req_1234567890"};
  },
  async generateSoundEffect(){return{};},async createDubbing(){return{};}
 };
 const execute=createNeonWorkflowNodeExecutor({audioAdapter,workspaceContext:async()=>({document:{
  characters:[{id:"character-a",consent:{kind:"fictional"}}]
 }})});
 const output=await execute({node:{id:"speech-consent-audit",kind:"audio.speech.generate",config:{
  identityProfileId:"character-a",text:"Hello",voiceId:"voice-1",estimate:{maximumUsd:1}
 }},job,run,idempotencyKey:"workflow:"+run.ownerId+":speech-consent-audit",
  financialContext:reservationContext("speech-consent-audit","elevenlabs","eleven_multilingual_v2","b".repeat(64)),
  persistCheckpoint:async value=>{checkpoints.push(value);}});
 assert.equal(providerCalls,1);
 assert.deepEqual(output.identityConsent,expected);
 assert.equal(checkpoints.length,3);
 for(const checkpoint of checkpoints){
  assert.deepEqual(checkpoint.identityConsent,expected);
  assert.equal(checkpoint.identityConsentState,"verified");
 }
});


test("video generation passes the verified consent audit into the adapter and final durable output",async()=>{
 const checkpoints=[];
 const expected=[{profileId:"character-a",scope:"face-animation",basis:"fictional"}];
 let providerCalls=0;
 const videoAdapter={supported:true,async execute(input){
  assert.deepEqual(input.identityConsent,expected);
  assert.deepEqual(checkpoints[0].identityConsent,expected);
  await input.persistCheckpoint({submissionState:"submitting",provider:"runway",model:"model-router",requestHash:"f".repeat(64)});
  providerCalls++;
  return{provider:"runway",model:"model-router",providerTaskId:"runway-task-522",
   assetIds:[assetId],actualAmount:0.02,currency:"USD",evidenceReference:"runway:task-522"};
 }};
 const execute=createNeonWorkflowNodeExecutor({videoAdapter,workspaceContext:async()=>({document:{
  characters:[{id:"character-a",consent:{kind:"fictional"}}]
 }})});
 const output=await execute({node:{id:"video-consent-audit",kind:"video.generate",config:{identityProfileId:"character-a"}},
  job,run,financialContext:reservationContext("video-consent-audit","runway","model-router","f".repeat(64)),idempotencyKey:"workflow:"+run.ownerId+":video-consent-audit",
  persistCheckpoint:async value=>{checkpoints.push(value);}});
 assert.equal(providerCalls,1);
 assert.deepEqual(output.identityConsent,expected);
 assert.equal(checkpoints[0].identityConsentState,"verified");
});

test("dubbing consent remains attached to the durable asynchronous provider task receipt",async()=>{
 const checkpoints=[];
 const expected=[{profileId:"character-a",scope:"voice",basis:"fictional"}];
 let providerCalls=0;
 const audioAdapter={provider:"elevenlabs",
  async generateSpeech(){return{};},async generateSoundEffect(){return{};},
  async createDubbing(input){
   providerCalls++;
   assert.deepEqual(input.identityConsent,expected);
   await input.onSubmitting({model:"dubbing_v2",operation:"dubbing",requestHash:"c".repeat(64)});
   return{provider:"elevenlabs",status:"queued",projectId:"provider-project-1",languageId:"provider-language-1"};
  }
 };
 const execute=createNeonWorkflowNodeExecutor({audioAdapter,workspaceContext:async()=>({document:{
  characters:[{id:"character-a",consent:{kind:"fictional"}}]
 }})});
 await assert.rejects(()=>execute({node:{id:"dubbing-consent-audit",kind:"audio.dubbing.create",config:{
  identityProfileId:"character-a",sourceAssetId:assetId,targetLanguage:"fr",sourceDurationSeconds:4,estimate:{maximumUsd:2}
 }},job,run,idempotencyKey:"workflow:"+run.ownerId+":dubbing-consent-audit",
  financialContext:reservationContext("dubbing-consent-audit","elevenlabs","dubbing_v2","c".repeat(64)),
  persistCheckpoint:async value=>{checkpoints.push(value);}}),error=>error.code==="WORKFLOW_NODE_DEFERRED");
 assert.equal(providerCalls,1);
 assert.equal(checkpoints.length,3);
 for(const checkpoint of checkpoints){
  assert.deepEqual(checkpoint.identityConsent,expected);
  assert.equal(checkpoint.identityConsentState,"verified");
 }
});
