import test from "node:test";
import assert from "node:assert/strict";
import {createElevenLabsAudioGateway,createNeonWorkflowElevenLabsAdapter} from "../neon-workflow-elevenlabs-audio-adapter.mjs";

const mp3=Buffer.from([0x49,0x44,0x33,0x04,0,0,0,0,0,0]);
const ownerId="11111111-1111-4111-8111-111111111111",projectId="22222222-2222-4222-8222-222222222222";
const job={id:"job-1",owner_id:ownerId,project_id:projectId},run={id:"33333333-3333-4333-8333-333333333333",ownerId,projectId};
const node={id:"44444444-4444-4444-8444-444444444444",kind:"voice.generate"};
const sourceAssetId="66666666-6666-4666-8666-666666666666";
const estimate={approved:true,request:{sourceAssetId,targetLanguage:"es",sourceLanguage:null,sourceDurationSeconds:4,modelId:"dubbing_v2",operation:"dubbing"}};
const languageEstimate240={approved:true,request:{sourceAssetId,sourceDurationSeconds:240,targetLanguage:"fr",modelId:"dubbing_v2",operation:"dubbing.language.create"}};
const languageEstimate4={approved:true,request:{sourceAssetId,sourceDurationSeconds:4,targetLanguage:"fr",modelId:"dubbing_v2",operation:"dubbing.language.create"}};
function response(body,status=200,headers={"content-type":"audio/mpeg","character-cost":"12"}){
 return new Response(body,{status,headers});
}

test("ElevenLabs TTS uses xi-api-key, exact voice endpoint and validates returned audio",async()=>{
 let seen;
 const gateway=createElevenLabsAudioGateway({env:{ELEVENLABS_ENABLED:"true",ELEVENLABS_ALLOW_REMOTE:"true",ELEVENLABS_API_KEY:"secret"},
  fetchImpl:async(url,options)=>{seen={url:String(url),options};return response(mp3);}});
 const result=await gateway.generateSpeech({text:"Hello world",voiceId:"voice_123"});
 assert.equal(result.provider,"elevenlabs");assert.equal(result.mediaType,"audio/mpeg");
 assert.equal(seen.url,"https://api.elevenlabs.io/v1/text-to-speech/voice_123?output_format=mp3_44100_128");
 assert.equal(seen.options.headers["xi-api-key"],"secret");
 assert.equal(JSON.parse(seen.options.body).text,"Hello world");
});

test("ElevenLabs remote generation remains disabled without both explicit gates",async()=>{
 let calls=0;
 const gateway=createElevenLabsAudioGateway({env:{ELEVENLABS_API_KEY:"secret"},fetchImpl:async()=>{calls++;return response(mp3);}});
 await assert.rejects(()=>gateway.generateSpeech({text:"Hello",voiceId:"voice_123"}),e=>e.code==="ELEVENLABS_REMOTE_DISABLED");
 assert.equal(calls,0);
});

test("sound effects use the official sound-generation endpoint and validate bounded duration",async()=>{
 let seen;
 const gateway=createElevenLabsAudioGateway({env:{ELEVENLABS_ENABLED:"true",ELEVENLABS_ALLOW_REMOTE:"true",ELEVENLABS_API_KEY:"secret"},
  fetchImpl:async(url,options)=>{seen={url:String(url),body:JSON.parse(options.body)};return response(mp3);}});
 const result=await gateway.generateSoundEffect({prompt:"A cinematic thunderclap",durationSeconds:4,loop:true,outputFormat:"mp3_22050_32"});
 assert.equal(result.operation,"sound_effect");
 assert.equal(seen.url,"https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_22050_32");
 assert.equal(seen.body.duration_seconds,4);
 assert.equal(seen.body.model_id,"eleven_text_to_sound_v3");
 assert.equal(result.model,"eleven_text_to_sound_v3");
 assert.equal(seen.body.loop,true);
 assert.equal(result.loop,true);
 await assert.rejects(()=>gateway.generateSoundEffect({prompt:"x",durationSeconds:4,loop:"yes"}),e=>e.code==="ELEVENLABS_INPUT_INVALID");
 await assert.rejects(()=>gateway.generateSoundEffect({prompt:"x",durationSeconds:31}),e=>e.code==="ELEVENLABS_INPUT_INVALID");
 await assert.rejects(()=>gateway.generateSoundEffect({prompt:"x",durationSeconds:4,outputFormat:"wav_44100"}),e=>e.code==="ELEVENLABS_FORMAT_UNSUPPORTED");
});

test("legacy SFX v2 is blocked at its announced retirement date before any provider request",async()=>{
 let calls=0;
 const gateway=createElevenLabsAudioGateway({
  env:{ELEVENLABS_ENABLED:"true",ELEVENLABS_ALLOW_REMOTE:"true",ELEVENLABS_API_KEY:"secret"},
  now:()=>new Date("2027-03-01T00:00:00.000Z"),
  fetchImpl:async()=>{calls++;return response(mp3);}
 });
 await assert.rejects(()=>gateway.generateSoundEffect({prompt:"Legacy effect",durationSeconds:4,modelId:"eleven_text_to_sound_v2"}),
  error=>error.code==="ELEVENLABS_MODEL_RETIRED");
 assert.equal(calls,0);
});

test("dubbing accepts private file bytes and records a queued project receipt",async()=>{
 let seen;
 const gateway=createElevenLabsAudioGateway({env:{ELEVENLABS_ENABLED:"true",ELEVENLABS_ALLOW_REMOTE:"true",ELEVENLABS_API_KEY:"secret"},
  fetchImpl:async(url,options)=>{seen={url:String(url),options};return new Response(JSON.stringify({project_id:"proj_1234567890",status:"queued",language_ids:["lang_1234567890"]}),{status:201,headers:{"content-type":"application/json"}});}});
 const result=await gateway.createDubbing({buffer:mp3,filename:"source.mp3",mimeType:"audio/mpeg",targetLanguage:"es",reference:"workflow:test"});
 assert.equal(result.status,"queued");assert.equal(result.languageId,"lang_1234567890");
 assert.equal(seen.url,"https://api.elevenlabs.io/v1/dubbing/project");
 assert.ok(seen.options.body instanceof FormData);
 assert.equal(seen.options.body.get("reference"),"workflow:test");
 assert.equal(seen.options.headers["xi-api-key"],"secret");
});

function makeAdapter(events=[],overrides={}){
 const gateway={generateSpeech:async input=>{events.push("provider");return {buffer:mp3,mediaType:"audio/mpeg",extension:"mp3",characterCost:12,model:"eleven_multilingual_v2"};},
  generateSoundEffect:async()=>({buffer:mp3,mediaType:"audio/mpeg",extension:"mp3",characterCost:4}),
  createDubbing:async()=>({projectId:"proj_1234567890",languageId:"es",targetLanguage:"es",status:"queued"})};
 const {gateway:gatewayOverrides={},...adapterOverrides}=overrides;
 return createNeonWorkflowElevenLabsAdapter({gateway:{...gateway,...gatewayOverrides},
  authorizeJob:async()=>true,
  verifyEstimate:async()=>({verified:true,currency:"USD",maximumUsd:0.2,requestHash:"a".repeat(64)}),
  beginOperation:async()=>({state:"new"}),
  markSubmitting:async()=>{events.push("journal");return {recorded:true};},
  recordSubmission:async()=>({recorded:true}),
  publishAudioAsset:async()=>{events.push("publish");return {assetId:"55555555-5555-4555-8555-555555555555"};},
  resolveActualCost:async()=>({amount:0.05,currency:"USD",evidenceId:"ledger-1",evidenceReference:"ledger:elevenlabs:1"}),
  settleOperation:async()=>({settled:true}),
  resolveSourceAsset:async()=>({buffer:mp3,filename:"source.mp3",mimeType:"audio/mpeg",durationSeconds:4}),
  recordDubbingTask:async()=>({recorded:true}),getExistingDubbingTask:async()=>null,...adapterOverrides});
}

test("workflow sound-effect adapter defaults to ElevenLabs SFX v3 and forwards output format",async()=>{
 let selectedModel,selectedFormat;
 const adapter=makeAdapter([],{
  gateway:{generateSoundEffect:async input=>{selectedModel=input.modelId;selectedFormat=input.outputFormat;return{buffer:mp3,mediaType:"audio/mpeg",extension:"mp3",characterCost:4};}}
 });
 await adapter.generateSoundEffect({ownerId,projectId,job,run,node:{...node,id:"sound-v3",kind:"audio.sound_effect.generate"},
  prompt:"Rain on a window",durationSeconds:3,outputFormat:"mp3_22050_32",estimate,idempotencyKey:"workflow:"+run.id+":sound-v3"});
 assert.equal(selectedModel,"eleven_text_to_sound_v3");
 assert.equal(selectedFormat,"mp3_22050_32");
});

test("workflow sound-effect adapter forwards the approved loop flag to the provider",async()=>{
 let selectedLoop;
 const adapter=makeAdapter([],{
  gateway:{generateSoundEffect:async input=>{selectedLoop=input.loop;return{buffer:mp3,mediaType:"audio/mpeg",extension:"mp3",characterCost:4};}}
 });
 await adapter.generateSoundEffect({ownerId,projectId,job,run,node:{...node,id:"sound-loop",kind:"audio.sound_effect.generate"},
  prompt:"Ocean ambience",durationSeconds:8,loop:true,estimate,idempotencyKey:"workflow:"+run.id+":sound-loop"});
 assert.equal(selectedLoop,true);
});

test("governed speech journals before provider call, privately publishes, and settles authoritative cost",async()=>{
 const events=[],adapter=makeAdapter(events);
 const result=await adapter.generateSpeech({ownerId,projectId,job,run,node,text:"Hello",voiceId:"voice_123",estimate,idempotencyKey:"workflow:"+run.id+":"+node.id});
 assert.equal(result.provider,"elevenlabs");assert.equal(result.settlement.settled,true);assert.equal(result.actualAmount,0.05);assert.equal(result.evidenceType,"provider_task_receipt");
 assert.deepEqual(events,["journal","provider","publish"]);
});


test("speech and sound effects pass structured billable usage into durable actual-cost evidence",async()=>{
 const captured=[],adapter=makeAdapter([],{
  resolveActualCost:async input=>{captured.push(input.usage);return{amount:0.05,currency:"USD",evidenceId:"ledger-"+captured.length,evidenceReference:"ledger:elevenlabs:"+captured.length};}
 });
 const speech=await adapter.generateSpeech({ownerId,projectId,job,run,node,text:"Hello",voiceId:"voice_123",estimate,idempotencyKey:"workflow:"+run.id+":"+node.id});
 const effect=await adapter.generateSoundEffect({ownerId,projectId,job,run,node:{...node,id:"sound-1",kind:"audio.sound_effect.generate"},
  prompt:"Thunder",durationSeconds:10,estimate,idempotencyKey:"workflow:"+run.id+":sound-1"});
 assert.deepEqual(captured,[{characterCount:12},{audioMinutes:0.166666}]);
 assert.deepEqual(speech.usage,{characterCount:12});
 assert.deepEqual(effect.usage,{audioMinutes:0.166666});
});

test("audio settlement receives the exact usage and private asset metadata for the durable operation journal",async()=>{
 const settled=[],adapter=makeAdapter([],{
  settleOperation:async input=>{settled.push(input);return{settled:true};}
 });
 await adapter.generateSpeech({ownerId,projectId,job,run,node,text:"Hello",voiceId:"voice_123",estimate,idempotencyKey:"workflow:"+run.id+":"+node.id});
 assert.equal(settled.length,1);
 assert.deepEqual(settled[0].usage,{characterCount:12});
 assert.equal(settled[0].mediaType,"audio/mpeg");
 assert.equal(settled[0].providerTaskId,"ledger-1");
 assert.equal(settled[0].assetId,"55555555-5555-4555-8555-555555555555");
});

test("marks a timed-out provider submission for reconciliation and never retries it",async()=>{
 const events=[],reconciliations=[];
 const timeout=Object.assign(new Error("provider timeout"),{code:"ELEVENLABS_TIMEOUT"});
 const adapter=makeAdapter(events,{
  gateway:{generateSpeech:async()=>{events.push("provider");throw timeout;},
   generateSoundEffect:async()=>({buffer:mp3}),createDubbing:async()=>({})},
  markReconciliationRequired:async input=>{reconciliations.push(input);return{recorded:true};}
 });
 await assert.rejects(()=>adapter.generateSpeech({ownerId,projectId,job,run,node,text:"Hello",voiceId:"voice_123",estimate,idempotencyKey:"workflow:"+run.id+":"+node.id}),e=>e.code==="ELEVENLABS_TIMEOUT");
 assert.deepEqual(events,["journal","provider"]);
 assert.equal(reconciliations.length,1);
 assert.deepEqual(reconciliations[0],{ownerId,projectId,runId:run.id,nodeId:node.id,provider:"elevenlabs",operation:"speech",errorCode:"ELEVENLABS_TIMEOUT"});
});

test("ambiguous prior speech submission is blocked rather than billed twice",async()=>{
 const adapter=createNeonWorkflowElevenLabsAdapter({gateway:{generateSpeech:async()=>{throw new Error("must not call");},generateSoundEffect:async()=>{},createDubbing:async()=>{}},
  authorizeJob:async()=>true,verifyEstimate:async()=>({verified:true,currency:"USD",maximumUsd:0.2,requestHash:"a".repeat(64)}),
  beginOperation:async()=>({state:"submitting"}),markSubmitting:async()=>({recorded:true}),recordSubmission:async()=>({recorded:true}),
  publishAudioAsset:async()=>({assetId:"55555555-5555-4555-8555-555555555555"}),resolveActualCost:async()=>({}),settleOperation:async()=>({settled:true}),
  resolveSourceAsset:async()=>({}),recordDubbingTask:async()=>({recorded:true}),getExistingDubbingTask:async()=>null});
 await assert.rejects(()=>adapter.generateSpeech({ownerId,projectId,job,run,node,text:"Hello",voiceId:"voice_123",estimate,idempotencyKey:"workflow:"+run.id+":"+node.id}),
  e=>e.code==="ELEVENLABS_SUBMISSION_RECONCILIATION_REQUIRED");
});

test("dubbing requires private source resolution and durable task journal",async()=>{
 const events=[],adapter=makeAdapter(events);
 const result=await adapter.createDubbing({ownerId,projectId,job,run,node:{...node,kind:"audio.dubbing.create"},sourceAssetId:"66666666-6666-4666-8666-666666666666",targetLanguage:"es",sourceDurationSeconds:4,estimate,idempotencyKey:"workflow:"+run.id+":"+node.id});
 assert.equal(result.status,"queued");assert.equal(result.provider,"elevenlabs");
});


test("dubbing refuses to submit when private source duration differs from the approved quote",async()=>{
 const events=[],adapter=makeAdapter(events);
 await assert.rejects(()=>adapter.createDubbing({ownerId,projectId,job,run,node:{...node,kind:"audio.dubbing.create"},
  sourceAssetId:"66666666-6666-4666-8666-666666666666",targetLanguage:"es",sourceDurationSeconds:4.2,
  estimate,idempotencyKey:"workflow:"+run.id+":"+node.id}),error=>error.code==="ELEVENLABS_SOURCE_DURATION_QUOTE_MISMATCH");
 assert.deepEqual(events,[]);
});

test("dubbing retries replay the existing immutable workflow task without another provider POST",async()=>{
 let providerCalls=0,beginCalls=0;
 const sourceAssetId="66666666-6666-4666-8666-666666666666";
 const adapter=createNeonWorkflowElevenLabsAdapter({
  gateway:{generateSpeech:async()=>{},generateSoundEffect:async()=>{},createDubbing:async()=>{providerCalls++;throw new Error("duplicate project must not be created");}},
  authorizeJob:async()=>true,verifyEstimate:async()=>({verified:true,currency:"USD",maximumUsd:0.2,requestHash:"a".repeat(64)}),
  beginOperation:async()=>{beginCalls++;return{state:"new"};},markSubmitting:async()=>({recorded:true}),
  recordSubmission:async()=>({recorded:true}),publishAudioAsset:async()=>({assetId:"55555555-5555-4555-8555-555555555555"}),
  resolveActualCost:async()=>({}),settleOperation:async()=>({settled:true}),
  resolveSourceAsset:async()=>{throw new Error("existing task must not resolve or resubmit source");},
  recordDubbingTask:async()=>({recorded:true}),
  getExistingDubbingTask:async()=>({provider:"elevenlabs",ownerId,projectScopeId:projectId,requestHash:"a".repeat(64),sourceAssetId,targetLanguage:"es",providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",state:"submitted"})
 });
 const result=await adapter.createDubbing({ownerId,projectId,job,run,node:{...node,kind:"audio.dubbing.create"},sourceAssetId,targetLanguage:"es",sourceDurationSeconds:4,estimate,idempotencyKey:"workflow:"+run.id+":"+node.id});
 assert.equal(result.replayed,true);assert.equal(result.projectId,"proj_1234567890");assert.equal(result.languageId,"lang_1234567890");
 assert.equal(providerCalls,0);assert.equal(beginCalls,0);
});

test("dubbing workflow-node replay rejects a changed request hash or source asset",async()=>{
 const adapter=createNeonWorkflowElevenLabsAdapter({
  gateway:{generateSpeech:async()=>{},generateSoundEffect:async()=>{},createDubbing:async()=>{throw new Error("must not submit");}},
  authorizeJob:async()=>true,verifyEstimate:async()=>({verified:true,currency:"USD",maximumUsd:0.2,requestHash:"a".repeat(64)}),
  beginOperation:async()=>({state:"new"}),markSubmitting:async()=>({recorded:true}),recordSubmission:async()=>({recorded:true}),
  publishAudioAsset:async()=>({assetId:"55555555-5555-4555-8555-555555555555"}),resolveActualCost:async()=>({}),settleOperation:async()=>({settled:true}),
  resolveSourceAsset:async()=>({buffer:mp3,mimeType:"audio/mpeg",durationSeconds:4}),recordDubbingTask:async()=>({recorded:true}),
  getExistingDubbingTask:async()=>({provider:"elevenlabs",ownerId,projectScopeId:projectId,requestHash:"b".repeat(64),sourceAssetId:"66666666-6666-4666-8666-666666666666",targetLanguage:"es",providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",state:"submitted"})
 });
 await assert.rejects(()=>adapter.createDubbing({ownerId,projectId,job,run,node:{...node,kind:"audio.dubbing.create"},sourceAssetId:"66666666-6666-4666-8666-666666666666",targetLanguage:"es",sourceDurationSeconds:4,estimate,idempotencyKey:"workflow:"+run.id+":"+node.id}),e=>e.code==="ELEVENLABS_DUBBING_IDEMPOTENCY_CONFLICT");
});

test("additional dubbing language is owner-scoped, quoted, journaled and idempotent",async()=>{
 const sourceAssetId="66666666-6666-4666-8666-666666666666",providerProjectId="proj_1234567890",providerLanguageId="lang_1234567890";
 const events=[],providerCalls=[],recorded=[];
 const adapter=makeAdapter(events,{
  verifyEstimate:async input=>{events.push("quote:"+input.operation);return{verified:true,currency:"USD",maximumUsd:0.3,requestHash:"d".repeat(64)};},
  authorizeJob:async input=>{events.push("authorize:"+input.operation);return true;},
  beginOperation:async input=>{events.push("begin:"+input.operation);return{state:"new"};},
  gateway:{
   getDubbingProject:async input=>({projectId:input.projectId,status:"ready",languageIds:[providerLanguageId]}),
   getDubbingLanguage:async input=>({projectId:input.projectId,languageId:input.languageId,status:"completed",targetLanguage:"es"}),
   createDubbingLanguage:async input=>{providerCalls.push(input);return{projectId:providerProjectId,languageId:"lang_abcdefgh1234",targetLanguage:input.targetLanguage,status:"queued"};}
  },
  resolveDubbingProject:async input=>({provider:"elevenlabs",ownerId,projectScopeId:projectId,providerProjectId,providerLanguageId,sourceAssetId,targetLanguage:"es",sourceLanguage:"en",sourceAudioSeconds:240}),
  recordDubbingTask:async input=>{recorded.push(input);return{recorded:true,reservationId:"reservation-language"};}
 });
 const languageNode={...node,id:"add-fr",kind:"audio.dubbing.add_language"};
 const result=await adapter.addDubbingLanguage({ownerId,projectId,providerProjectId,providerLanguageId,sourceAssetId,targetLanguage:"fr",estimate:languageEstimate240,job,run,node:languageNode,idempotencyKey:"workflow:"+run.id+":add-fr"});
 assert.equal(result.provider,"elevenlabs");assert.equal(result.status,"queued");assert.equal(result.operation,"dubbing.language.create");
 assert.equal(result.languageId,"lang_abcdefgh1234");assert.equal(result.reservationId,"reservation-language");
 assert.deepEqual(providerCalls,[{projectId:providerProjectId,targetLanguage:"fr"}]);
 assert.equal(recorded.length,1);assert.equal(recorded[0].operation,"dubbing.language.create");assert.equal(recorded[0].maximumUsd,0.3);
 assert.deepEqual(events,["quote:dubbing.language.create","authorize:dubbing.language.create","begin:dubbing.language.create","journal"]);
});

test("additional dubbing language blocks a project or source asset from another tenant before provider calls",async()=>{
 let calls=0;
 const adapter=makeAdapter([],{
  gateway:{getDubbingProject:async()=>{calls++;return{projectId:"proj_1234567890",status:"ready"};},createDubbingLanguage:async()=>{calls++;}},
  resolveDubbingProject:async()=>({provider:"elevenlabs",ownerId:"99999999-9999-4999-8999-999999999999",projectScopeId:projectId,
   providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",sourceAssetId:"66666666-6666-4666-8666-666666666666",sourceAudioSeconds:4})
 });
 await assert.rejects(()=>adapter.addDubbingLanguage({ownerId,projectId,providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",
  sourceAssetId:"66666666-6666-4666-8666-666666666666",targetLanguage:"fr",estimate,job,run,node:{...node,id:"add-fr"},idempotencyKey:"workflow:"+run.id+":add-fr"}),
  error=>error.code==="ELEVENLABS_DUBBING_PROJECT_FORBIDDEN");
 assert.equal(calls,0);
});

test("additional dubbing language replays an existing task without another provider POST",async()=>{
 let providerCalls=0,beginCalls=0;
 const sourceAssetId="66666666-6666-4666-8666-666666666666";
 const adapter=makeAdapter([],{
  gateway:{getDubbingProject:async()=>({projectId:"proj_1234567890",status:"ready",languageIds:["lang_1234567890"]}),getDubbingLanguage:async input=>({projectId:input.projectId,languageId:input.languageId,status:"completed",targetLanguage:"es"}),createDubbingLanguage:async()=>{providerCalls++;throw new Error("duplicate target must not be submitted");}},
  resolveDubbingProject:async()=>({provider:"elevenlabs",ownerId,projectScopeId:projectId,providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",sourceAssetId,sourceAudioSeconds:4}),
  beginOperation:async()=>{beginCalls++;return{state:"new"};},
  getExistingDubbingTask:async()=>({provider:"elevenlabs",ownerId,projectScopeId:projectId,requestHash:"a".repeat(64),sourceAssetId,targetLanguage:"fr",
   providerProjectId:"proj_1234567890",providerLanguageId:"lang_abcdefgh1234",operation:"dubbing.language.create",state:"submitted"})
 });
 const result=await adapter.addDubbingLanguage({ownerId,projectId,providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",
  sourceAssetId,targetLanguage:"fr",estimate:languageEstimate4,job,run,node:{...node,id:"add-fr"},idempotencyKey:"workflow:"+run.id+":add-fr"});
 assert.equal(result.replayed,true);assert.equal(result.languageId,"lang_abcdefgh1234");
 assert.equal(providerCalls,0);assert.equal(beginCalls,0);
});

test("additional dubbing language rejects a target already present in the provider project",async()=>{
 let submissions=0;
 const adapter=makeAdapter([],{
  gateway:{
   getDubbingProject:async()=>({projectId:"proj_1234567890",status:"ready",languageIds:["lang_1234567890"]}),
   getDubbingLanguage:async input=>({projectId:input.projectId,languageId:input.languageId,status:"completed",targetLanguage:"fr"}),
   createDubbingLanguage:async()=>{submissions++;throw new Error("must not submit duplicate");}
  },
  resolveDubbingProject:async()=>({provider:"elevenlabs",ownerId,projectScopeId:projectId,providerProjectId:"proj_1234567890",
   providerLanguageId:"lang_1234567890",sourceAssetId:"66666666-6666-4666-8666-666666666666",sourceAudioSeconds:4})
 });
 await assert.rejects(()=>adapter.addDubbingLanguage({ownerId,projectId,providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",
  sourceAssetId:"66666666-6666-4666-8666-666666666666",targetLanguage:"fr",estimate:languageEstimate4,job,run,node:{...node,id:"add-duplicate"},
  idempotencyKey:"workflow:"+run.id+":add-duplicate"}),error=>error.code==="ELEVENLABS_LANGUAGE_ALREADY_EXISTS");
 assert.equal(submissions,0);
});

test("additional language blocks underquoted source duration before provider project access",async()=>{
 let providerCalls=0;
 const adapter=makeAdapter([],{
  gateway:{getDubbingProject:async()=>{providerCalls++;return{projectId:"proj_1234567890",status:"ready",languageIds:["lang_1234567890"]};},
   getDubbingLanguage:async()=>({status:"completed",targetLanguage:"es"}),createDubbingLanguage:async()=>{providerCalls++;}},
  resolveDubbingProject:async()=>({provider:"elevenlabs",ownerId,projectScopeId:projectId,providerProjectId:"proj_1234567890",
   providerLanguageId:"lang_1234567890",sourceAssetId,sourceAudioSeconds:240})
 });
 await assert.rejects(()=>adapter.addDubbingLanguage({ownerId,projectId,providerProjectId:"proj_1234567890",providerLanguageId:"lang_1234567890",
  sourceAssetId,targetLanguage:"fr",estimate:languageEstimate4,job,run,node:{...node,id:"add-underquoted"},
  idempotencyKey:"workflow:"+run.id+":add-underquoted"}),error=>error.code==="ELEVENLABS_SOURCE_DURATION_QUOTE_MISMATCH");
 assert.equal(providerCalls,0);
});
