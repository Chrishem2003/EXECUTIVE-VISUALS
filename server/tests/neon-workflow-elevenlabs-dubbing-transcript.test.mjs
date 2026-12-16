import test from "node:test";
import assert from "node:assert/strict";
import {createElevenLabsAudioGateway,createNeonWorkflowElevenLabsAdapter} from "../neon-workflow-elevenlabs-audio-adapter.mjs";

const env={ELEVENLABS_ENABLED:"true",ELEVENLABS_ALLOW_REMOTE:"true",ELEVENLABS_API_KEY:"test-secret"};
const ownerId="11111111-1111-4111-8111-111111111111",projectScopeId="22222222-2222-4222-8222-222222222222";
const providerProjectId="proj_1234567890",providerLanguageId="lang_1234567890",segmentId="0199a3f0-1c2d-7abc-8def-0123456789ab";
const sourceTranscript={language:"en",revision:2,segments:[{id:segmentId,text:"Hello world",speaker_id:"speaker_0",start_s:0,end_s:2}]};
const targetTranscript={source_language:"en",target_language:"es",revision:3,segments:[{id:segmentId,source_text:"Hello world",translation:"Hola mundo",speaker_id:"speaker_0",start_s:0,end_s:2}]};
const baseGateway={generateSpeech:async()=>{},generateSoundEffect:async()=>{},createDubbing:async()=>{}};

function makeAdapter({gateway=baseGateway,resolveDubbingProject,getDubbingTask,hasDubbingEnterpriseEntitlement,recordDubbingTask=async()=>({recorded:true}),verifyEstimate=async()=>({verified:true,currency:"USD",maximumUsd:1,requestHash:"a".repeat(64)}),authorizeJob=async()=>true,beginOperation=async()=>({state:"new"}),markSubmitting=async()=>({recorded:true}),getExistingDubbingTask=async()=>null,markReconciliationRequired=null}={}){
 return createNeonWorkflowElevenLabsAdapter({
  gateway,resolveDubbingProject,getDubbingTask,hasDubbingEnterpriseEntitlement,
  authorizeJob,verifyEstimate,beginOperation,markSubmitting,recordSubmission:async()=>({recorded:true}),recordDubbingTask,markReconciliationRequired,
  publishAudioAsset:async()=>({assetId:"33333333-3333-4333-8333-333333333333"}),
  resolveActualCost:async()=>({amount:0.1,currency:"USD",evidenceId:"cost-1",evidenceReference:"provider-cost:1"}),
  settleOperation:async()=>({settled:true}),resolveSourceAsset:async()=>({}),
  getExistingDubbingTask
 });
}

test("source transcript gateway uses the authenticated project endpoint and validates segments",async()=>{
 let seen;
 const gateway=createElevenLabsAudioGateway({env,fetchImpl:async(url,options)=>{seen={url:String(url),options};return Response.json(sourceTranscript);}});
 const result=await gateway.getDubbingTranscript({projectId:providerProjectId});
 assert.equal(result.revision,2);assert.equal(result.segments[0].speakerId,"speaker_0");
 assert.equal(seen.url,"https://api.elevenlabs.io/v1/dubbing/project/"+providerProjectId+"/transcript");
 assert.equal(seen.options.method,"GET");assert.equal(seen.options.headers["xi-api-key"],"test-secret");
});

test("target transcript gateway returns bounded source/translation segment pairs",async()=>{
 const gateway=createElevenLabsAudioGateway({env,fetchImpl:async()=>Response.json(targetTranscript)});
 const result=await gateway.getDubbingLanguageTranscript({projectId:providerProjectId,languageId:providerLanguageId});
 assert.equal(result.targetLanguage,"es");assert.equal(result.segments[0].translation,"Hola mundo");
});

test("translation edit is a PATCH and returns the provider revision without exposing credentials",async()=>{
 let seen;
 const gateway=createElevenLabsAudioGateway({env,fetchImpl:async(url,options)=>{seen={url:String(url),options};return Response.json({revision:4});}});
 const result=await gateway.updateDubbingTranslation({projectId:providerProjectId,languageId:providerLanguageId,segmentId,translation:"Hola a todos"});
 assert.equal(result.revision,4);assert.equal(result.status,"stale");
 assert.equal(seen.options.method,"PATCH");
 assert.deepEqual(JSON.parse(seen.options.body),{translation:"Hola a todos"});
 assert.equal(seen.url.endsWith("/transcript/segment/"+segmentId),true);
});

test("regeneration gateway validates charged seconds and asynchronous receipt",async()=>{
 let seen;
 const gateway=createElevenLabsAudioGateway({env,fetchImpl:async(url,options)=>{seen={url:String(url),options};return Response.json({
  regenerated_segment_ids:[segmentId],regenerated_seconds:4,charged_seconds:2,free_regeneration_seconds_remaining:38
 },{status:202});}});
 const result=await gateway.regenerateDubbingLanguage({projectId:providerProjectId,languageId:providerLanguageId});
 assert.equal(result.status,"processing");assert.equal(result.chargedSeconds,2);
 assert.equal(seen.options.method,"POST");assert.equal(seen.url.endsWith("/transcript/regenerate"),true);
});

test("source transcript requires exact owner/project/provider-project authorization before provider access",async()=>{
 let providerCalls=0;
 const adapter=makeAdapter({
  gateway:{...baseGateway,getDubbingTranscript:async()=>{providerCalls++;return {segments:[],revision:0};}},
  resolveDubbingProject:async()=>({provider:"elevenlabs",ownerId:"99999999-9999-4999-8999-999999999999",projectScopeId,providerProjectId,providerLanguageId,sourceAudioSeconds:4})
 });
 await assert.rejects(()=>adapter.getDubbingTranscript({ownerId,projectId:projectScopeId,providerProjectId,providerLanguageId}),
  error=>error.code==="ELEVENLABS_DUBBING_PROJECT_FORBIDDEN");
 assert.equal(providerCalls,0);
});

test("source transcript rejects segments beyond the verified private source duration",async()=>{
 const adapter=makeAdapter({
  gateway:{...baseGateway,getDubbingTranscript:async()=>({provider:"elevenlabs",projectId:providerProjectId,revision:0,segments:[{id:segmentId,text:"late",speakerId:null,start:0,end:8}]})},
  resolveDubbingProject:async()=>({provider:"elevenlabs",ownerId,projectScopeId,providerProjectId,providerLanguageId,sourceAudioSeconds:4})
 });
 await assert.rejects(()=>adapter.getDubbingTranscript({ownerId,projectId:projectScopeId,providerProjectId,providerLanguageId}),
  error=>error.code==="ELEVENLABS_TRANSCRIPT_INVALID");
});

test("language transcript and translation edit require tenant-scoped task identity",async()=>{
 const task={provider:"elevenlabs",ownerId,projectScopeId,providerProjectId,providerLanguageId,sourceAudioSeconds:4};
 let calls=0;
 const adapter=makeAdapter({
  gateway:{...baseGateway,getDubbingLanguageTranscript:async()=>{calls++;return {segments:[],revision:1};},updateDubbingTranslation:async()=>{calls++;return {revision:2,status:"stale"};}},
  getDubbingTask:async()=>task,hasDubbingEnterpriseEntitlement:async()=>true,
  recordDubbingTask:async input=>{recorded.push(input);return{recorded:true};}
 });
 const transcript=await adapter.getDubbingLanguageTranscript({ownerId,projectId:projectScopeId,providerProjectId,providerLanguageId});
 assert.equal(transcript.provider,"elevenlabs");
 const edit=await adapter.updateDubbingTranslation({ownerId,projectId:projectScopeId,providerProjectId,providerLanguageId,segmentId,translation:"Hola"});
 assert.equal(edit.status,"stale");assert.equal(calls,2);
});

test("translation editing fails closed when Enterprise entitlement is absent",async()=>{
 let providerCalls=0;
 const adapter=makeAdapter({
  gateway:{...baseGateway,updateDubbingTranslation:async()=>{providerCalls++;return {revision:2};}},
  getDubbingTask:async()=>({provider:"elevenlabs",ownerId,projectScopeId,providerProjectId,providerLanguageId}),
  hasDubbingEnterpriseEntitlement:async()=>false
 });
 await assert.rejects(()=>adapter.updateDubbingTranslation({ownerId,projectId:projectScopeId,providerProjectId,providerLanguageId,segmentId,translation:"Hola"}),
  error=>error.code==="ELEVENLABS_ENTERPRISE_REQUIRED");
 assert.equal(providerCalls,0);
});

test("language transcript rejects a task belonging to another tenant before provider access",async()=>{
 let providerCalls=0;
 const adapter=makeAdapter({
  gateway:{...baseGateway,getDubbingLanguageTranscript:async()=>{providerCalls++;return {segments:[],revision:1};}},
  getDubbingTask:async()=>({provider:"elevenlabs",ownerId:"99999999-9999-4999-8999-999999999999",projectScopeId,providerProjectId,providerLanguageId,sourceAudioSeconds:4})
 });
 await assert.rejects(()=>adapter.getDubbingLanguageTranscript({ownerId,projectId:projectScopeId,providerProjectId,providerLanguageId}),
  error=>error.code==="ELEVENLABS_DUBBING_TASK_FORBIDDEN");
 assert.equal(providerCalls,0);
});

test("Enterprise dubbing regeneration is separately quoted and journals provider-confirmed charged seconds",async()=>{
 const run={id:"44444444-4444-4444-8444-444444444444"},job={id:"55555555-5555-4555-8555-555555555555"};
 const node={id:"regenerate-fr",kind:"audio.dubbing.regenerate_language"};
 const task={provider:"elevenlabs",ownerId,projectScopeId,providerProjectId,providerLanguageId,sourceAssetId:"66666666-6666-4666-8666-666666666666",
  sourceAudioSeconds:60,targetLanguage:"fr",sourceLanguage:"en",state:"completed"};
 const calls=[],recorded=[];
 const recordingAdapter=makeAdapter({
  gateway:{...baseGateway,getDubbingLanguage:async input=>({projectId:input.projectId,languageId:input.languageId,status:"stale",revision:3,outputRevision:2}),
   regenerateDubbingLanguage:async input=>{calls.push(["provider",input]);return{projectId:providerProjectId,languageId:providerLanguageId,status:"processing",
    regeneratedSegmentIds:[segmentId],regeneratedSeconds:4,chargedSeconds:1.5,freeRegenerationSecondsRemaining:36};}},
  getDubbingTask:async()=>task,hasDubbingEnterpriseEntitlement:async()=>true,
  recordDubbingTask:async input=>{recorded.push(input);return{recorded:true};}
 });
 const result=await recordingAdapter.regenerateDubbingLanguage({ownerId,projectId:projectScopeId,providerProjectId,providerLanguageId,
  estimate:{maximumUsd:1,request:{sourceAssetId:task.sourceAssetId,sourceDurationSeconds:60,modelId:"dubbing_v2",operation:"dubbing.language.regenerate"}},job,run,node,idempotencyKey:"workflow:"+run.id+":"+node.id});
 assert.equal(result.status,"queued");assert.equal(result.operation,"dubbing.language.regenerate");
 assert.equal(result.chargedSeconds,1.5);assert.equal(calls.length,1);
 assert.equal(recorded.length,1);assert.equal(recorded[0].operation,"dubbing.language.regenerate");
 assert.equal(recorded[0].billableAudioSeconds,1.5);assert.equal(recorded[0].sourceAudioSeconds,60);
});

test("dubbing regeneration fails closed without Enterprise entitlement or a stale translation revision",async()=>{
 let providerCalls=0;
 const task={provider:"elevenlabs",ownerId,projectScopeId,providerProjectId,providerLanguageId,sourceAssetId:"66666666-6666-4666-8666-666666666666",
  sourceAudioSeconds:60,targetLanguage:"fr",state:"completed"};
 const run={id:"44444444-4444-4444-8444-444444444444"},job={id:"55555555-5555-4555-8555-555555555555"};
 const node={id:"regenerate-denied",kind:"audio.dubbing.regenerate_language"};
 const denied=makeAdapter({gateway:{...baseGateway,getDubbingLanguage:async()=>{providerCalls++;return{status:"stale"};},
  regenerateDubbingLanguage:async()=>{providerCalls++;}},getDubbingTask:async()=>task,hasDubbingEnterpriseEntitlement:async()=>false});
 await assert.rejects(()=>denied.regenerateDubbingLanguage({ownerId,projectId:projectScopeId,providerProjectId,providerLanguageId,
  estimate:{maximumUsd:1},job,run,node,idempotencyKey:"workflow:"+run.id+":"+node.id}),
  error=>error.code==="ELEVENLABS_ENTERPRISE_REQUIRED");
 const notStale=makeAdapter({gateway:{...baseGateway,getDubbingLanguage:async()=>({projectId:providerProjectId,languageId:providerLanguageId,status:"completed",revision:2,outputRevision:2}),
  regenerateDubbingLanguage:async()=>{providerCalls++;}},getDubbingTask:async()=>task,hasDubbingEnterpriseEntitlement:async()=>true});
 await assert.rejects(()=>notStale.regenerateDubbingLanguage({ownerId,projectId:projectScopeId,providerProjectId,providerLanguageId,
  estimate:{maximumUsd:1,request:{sourceAssetId:task.sourceAssetId,sourceDurationSeconds:60,modelId:"dubbing_v2",operation:"dubbing.language.regenerate"}},job,run,node,idempotencyKey:"workflow:"+run.id+":"+node.id}),
  error=>error.code==="ELEVENLABS_DUBBING_OUTPUT_NOT_STALE");
 assert.equal(providerCalls,0);
});

test("regeneration blocks a quote for a different source duration before provider access",async()=>{
 let providerCalls=0;
 const task={provider:"elevenlabs",ownerId,projectScopeId,providerProjectId,providerLanguageId,sourceAssetId:"66666666-6666-4666-8666-666666666666",
  sourceAudioSeconds:60,targetLanguage:"fr",state:"completed"};
 const run={id:"44444444-4444-4444-8444-444444444444"},job={id:"55555555-5555-4555-8555-555555555555"};
 const node={id:"regen-underquoted",kind:"audio.dubbing.regenerate_language"};
 const adapter=makeAdapter({gateway:{...baseGateway,getDubbingLanguage:async()=>{providerCalls++;return{projectId:providerProjectId,languageId:providerLanguageId,status:"stale",revision:3,outputRevision:2};},
  regenerateDubbingLanguage:async()=>{providerCalls++;}},getDubbingTask:async()=>task,hasDubbingEnterpriseEntitlement:async()=>true});
 await assert.rejects(()=>adapter.regenerateDubbingLanguage({ownerId,projectId:projectScopeId,providerProjectId,providerLanguageId,
  estimate:{maximumUsd:1,request:{sourceAssetId:task.sourceAssetId,sourceDurationSeconds:4,modelId:"dubbing_v2",operation:"dubbing.language.regenerate"}},
  job,run,node,idempotencyKey:"workflow:"+run.id+":"+node.id}),error=>error.code==="ELEVENLABS_SOURCE_DURATION_QUOTE_MISMATCH");
 assert.equal(providerCalls,0);
});
