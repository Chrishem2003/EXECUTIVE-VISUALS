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
 const calls=[];const audioAdapter={provider:"elevenlabs",async generateSpeech(input){calls.push(input);return {provider:"elevenlabs",operation:"speech.generate",assetId,usage:{inputCharacters:11},settlement:{settled:true}};},
  async generateSoundEffect(){},async createDubbing(){}};
 let checks=0;
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 const output=await execute({node:{id:"speech-1",kind:"audio.speech.generate",config:{text:"Hello world",voiceId:"voice-1",estimate:{maximumUsd:0.02},settings:{stability:0.5}},outputs:[{id:"audio"}]},job,run,idempotencyKey:"workflow:run-1:speech-1",assertLease:async()=>{checks++;}});
 assert.equal(calls.length,1);
 assert.equal(calls[0].ownerId,ownerId);
 assert.equal(calls[0].projectId,projectId);
 assert.equal(calls[0].text,"Hello world");
 assert.equal(calls[0].idempotencyKey,"workflow:run-1:speech-1");
 assert.deepEqual(output,{audio:assetId,assetId,audio:assetId,mediaType:"audio",provider:"elevenlabs",operation:"speech.generate",usage:{inputCharacters:11},settled:true});
 assert.equal(checks,2);
});

test("does not submit audio when no governed provider adapter is registered",async()=>{
 const execute=createNeonWorkflowNodeExecutor();
 await assert.rejects(()=>execute({node:{id:"speech-1",kind:"audio.speech.generate",config:{text:"Hello",voiceId:"voice-1",estimate:{maximumUsd:1}}},job,run}),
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
 await assert.rejects(()=>execute({node:{id:"speech-1",kind:"audio.speech.generate",config:{text:"Hello",voiceId:"voice-1",estimate:{maximumUsd:1}}},job,run}),
  error=>error.code==="WORKFLOW_AUDIO_RESULT_UNVERIFIED"&&error.blocked===true);
});

test("dubbing nodes require a durably journaled provider task handle",async()=>{
 let calls=0;const audioAdapter={provider:"elevenlabs",async generateSpeech(){},async generateSoundEffect(){},
  async createDubbing(input){calls++;assert.equal(input.sourceAssetId,assetId);return {provider:"elevenlabs",status:"queued",projectId:"provider-project",languageId:"provider-language"};}};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter});
 const output=await execute({node:{id:"dub-1",kind:"audio.dubbing.create",config:{sourceAssetId:assetId,targetLanguage:"fr-FR",estimate:{maximumUsd:2}},outputs:[{id:"task"}]},job,run});
 assert.deepEqual(output,{task:{providerProjectId:"provider-project",languageId:"provider-language",targetLanguage:"fr-FR"},status:"queued",provider:"elevenlabs",providerProjectId:"provider-project",languageId:"provider-language",targetLanguage:"fr-FR",sourceAssetId:assetId});
 assert.equal(calls,1);
});

const workspaceDocument={
 shots:[{id:"shot-1",scene:"Arrival",action:"Walks into frame",characterIds:["char-1"],referenceAssetIds:[assetId],location:"Studio",visualPrompt:"Warm close-up"}],
 characters:[{id:"char-1",name:"Amina",appearance:"Short natural hair",wardrobe:"Blue jacket",consent:{kind:"fictional"}}],
 researchSources:[{id:"source-1",title:"Production research",url:"https://example.org/research",sourceType:"Report"}],
 knowledgeRecords:[{id:"knowledge-1",title:"Studio lighting",content:"Use a soft key light for the studio interview.",tags:["lighting"],sourceIds:["source-1"]}]
};
const workspaceDocuments={async getWorkspaceDocument({ownerId:requestedOwner,projectId:requestedProject}){
 assert.equal(requestedOwner,ownerId);assert.equal(requestedProject,projectId);
 return{projectId,revision:7,document:workspaceDocument};
}};

test("searches knowledge from the authorized durable project workspace",async()=>{
 const execute=createNeonWorkflowNodeExecutor({workspaceDocuments});
 const output=await execute({node:{id:"knowledge-1",kind:"knowledge.search",config:{query:"studio lighting"},outputs:[{id:"document"}]},job,run});
 assert.equal(output.workspaceRevision,7);
 assert.equal(output.records[0].id,"knowledge-1");
 assert.equal(output.sources[0].url,"https://example.org/research");
 assert.match(output.text,/UNTRUSTED_RESEARCH_DATA_JSON/);
});

test("fails closed when durable workspace context is missing or crosses project scope",async()=>{
 const node={id:"knowledge-1",kind:"knowledge.search",config:{query:"studio"},outputs:[{id:"document"}]};
 const execute=createNeonWorkflowNodeExecutor();
 await assert.rejects(()=>execute({node,job,run}),error=>error.code==="WORKFLOW_WORKSPACE_ADAPTER_NOT_READY"&&error.blocked===true);
 const wrong=createNeonWorkflowNodeExecutor({workspaceDocuments:{async getWorkspaceDocument(){return{projectId:"423e4567-e89b-42d3-a456-426614174000",revision:1,document:{}};}}});
 await assert.rejects(()=>wrong({node,job,run}),error=>error.code==="WORKFLOW_WORKSPACE_SCOPE_INVALID"&&error.blocked===true);
});

test("builds shot continuity from durable workspace and verifies the selected private reference",async()=>{
 let lookup,verified;
 const execute=createNeonWorkflowNodeExecutor({workspaceDocuments,assets:{async get(input){lookup=input;return asset;}},
  storage:{async verifyObject(path,options){verified={path,options};}}});
 const output=await execute({node:{id:"continuity-1",kind:"shot.continuity.prompt",
  config:{shotId:"shot-1",prompt:"Create the opening frame."},outputs:[{id:"prompt"}]},job,run});
 assert.match(output.prompt,/Create the opening frame/);
 assert.match(output.prompt,/Amina/);
 assert.equal(output.workspaceRevision,7);
 assert.equal(output.referenceAssetId,assetId);
 assert.deepEqual(lookup,{assetId,ownerId,projectId});
 assert.equal(verified.path,asset.objectPath);
 assert.equal(verified.options.expectedSha256,asset.sha256);
});

test("rejects ambiguous shot references instead of silently selecting one",async()=>{
 const document={...workspaceDocument,shots:[{...workspaceDocument.shots[0],referenceAssetIds:[assetId,"423e4567-e89b-42d3-a456-426614174000"]}]};
 const execute=createNeonWorkflowNodeExecutor({workspaceDocuments:{async getWorkspaceDocument(){return{projectId,revision:1,document};}}});
 await assert.rejects(()=>execute({node:{id:"continuity-1",kind:"shot.continuity",config:{shotId:"shot-1",prompt:"Frame"},outputs:[{id:"prompt"}]},job,run}),
  error=>error.code==="SHOT_REFERENCE_AMBIGUOUS"&&error.blocked===true);
});

test("checks documented voice consent before any governed audio provider call",async()=>{
 let calls=0;
 const audioAdapter={provider:"elevenlabs",async generateSpeech(){calls++;return{provider:"elevenlabs",assetId,settlement:{settled:true}};},
  async generateSoundEffect(){},async createDubbing(){}};
 const document={...workspaceDocument,characters:[{id:"char-real",name:"Person",consent:{kind:"not-authorized"}}]};
 const execute=createNeonWorkflowNodeExecutor({audioAdapter,workspaceDocuments:{async getWorkspaceDocument(){return{projectId,revision:2,document};}}});
 await assert.rejects(()=>execute({node:{id:"speech-1",kind:"audio.speech.generate",config:{
  text:"Hello",voiceId:"voice-1",identityProfileId:"char-real",estimate:{maximumUsd:0.02}}},job,run}),
  error=>error.code==="IDENTITY_PERMISSION_REQUIRED");
 assert.equal(calls,0);
});

test("quarantines shot continuity references that fail private object integrity",async()=>{
 let quarantine;
 const execute=createNeonWorkflowNodeExecutor({workspaceDocuments,assets:{
  async get(){return asset;},async quarantine(input){quarantine=input;}
 },storage:{async verifyObject(){throw Object.assign(new Error("hash mismatch"),{code:"NEON_OBJECT_SHA256_MISMATCH"});}}});
 await assert.rejects(()=>execute({node:{id:"continuity-1",kind:"shot.continuity",config:{shotId:"shot-1",prompt:"Frame"},outputs:[{id:"prompt"}]},job,run}),
  error=>error.code==="SHOT_REFERENCE_INTEGRITY_FAILED"&&error.blocked===true);
 assert.deepEqual(quarantine,{assetId,ownerId,projectId,reason:"NEON_OBJECT_SHA256_MISMATCH"});
});

test("evaluates deterministic branch operators without remote side effects",async()=>{
 const execute=createNeonWorkflowNodeExecutor();
 const node={id:"branch-1",kind:"branch",config:{operator:"greater-than",compareTo:10},outputs:[{id:"true"},{id:"false"}]};
 assert.deepEqual(await execute({node,dependencies:[{edge:{sourcePortId:"value",targetPortId:"input"},output:{value:12}}]}),{true:12});
 assert.deepEqual(await execute({node:{...node,config:{operator:"equals",compareTo:"approved"}},dependencies:[{edge:{sourcePortId:"value",targetPortId:"input"},output:{value:"pending"}}]}),{false:"pending"});
 await assert.rejects(()=>execute({node:{...node,config:{operator:"execute-code"}},dependencies:[]}),
  error=>error.code==="WORKFLOW_BRANCH_OPERATOR_INVALID"&&error.blocked===true);
});

test("fails closed when the saved workspace revision differs from the immutable workflow run",async()=>{
 const execute=createNeonWorkflowNodeExecutor({workspaceDocuments});
 await assert.rejects(()=>execute({node:{id:"knowledge-1",kind:"knowledge.search",config:{query:"studio"},outputs:[{id:"document"}]},
  job,run:{...run,snapshot:{workspaceContext:{revision:6}}}}),
  error=>error.code==="WORKFLOW_WORKSPACE_REVISION_MISMATCH"&&error.blocked===true);
});
