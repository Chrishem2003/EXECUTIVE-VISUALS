import test from "node:test";
import assert from "node:assert/strict";
import { createElevenLabsAudioAdapter } from "../elevenlabs-audio-adapter.mjs";

const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
function audioResponse(headers={}){let read=false;return {ok:true,status:200,headers:{get:name=>headers[name]??null},arrayBuffer:async()=>{throw new Error("generated audio must use bounded streaming");},body:{getReader:()=>({read:async()=>{if(read)return {done:true};read=true;return {done:false,value:new Uint8Array([1,2,3])};},cancel:async()=>{},releaseLock:()=>{}})}};}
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
   let read=false;return {ok:true,status:200,headers:{get:name=>name==="character-cost"?"12":null},arrayBuffer:async()=>{throw new Error("generated audio must use bounded streaming");},body:{getReader:()=>({read:async()=>{if(read)return {done:true};read=true;return {done:false,value:new Uint8Array([1,2,3,4])};},cancel:async()=>{},releaseLock:()=>{}})},json:async()=>({})};
  },
  authorizeAndReserve:async input=>{calls.reserve.push(input);return {approved:true,reservationId:"reservation-1",quoteId:"quote-1"};},
  settleActualCost:async input=>{calls.settle.push(input);return {settled:true,reference:"receipt-1"};},
  releaseReservation:async input=>{calls.release.push(input);},
  resolveVoice:async input=>{calls.voice.push(input);return {authorized:true,consentVerified:true,voiceId:input.voiceId};},
  ingestPrivateAudio:async input=>{calls.ingest.push(input);return {assetId:"private-asset-1"};},
  resolveAuthorizedAsset:async input=>({authorized:true,ownerId:input.ownerId,projectId:input.projectId,durationSeconds:4,mediaType:"audio/mpeg",downloadUrl:"https://storage.googleapis.com/private-bucket/audio.mp3"}),
  readPrivateAudio:async input=>({bytes:Buffer.from([0x49,0x44,0x33,0x04]),mimeType:"audio/mpeg",filename:"source.mp3"}),
  rateCards:{
   "speech.generate":{"eleven_multilingual_v2":card("speech.generate","eleven_multilingual_v2")},
   "sound_effect.generate":{"eleven_text_to_sound_v3":card("sound_effect.generate","eleven_text_to_sound_v3")},
   "speech_to_text.transcribe":{"scribe_v3":card("speech_to_text.transcribe","scribe_v3")},
   "forced_alignment.create":{"forced-alignment":card("forced_alignment.create","forced-alignment")}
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

test("ElevenLabs bounds generated speech output and retains reservation after provider acceptance",async()=>{
 const calls={provider:[],reserve:[],release:[],settle:[],ingest:[]};let bufferReads=0;
 const {adapter}=harness({
  fetchImpl:async(url,options={})=>{
   calls.provider.push({url,method:options.method});
   return {ok:true,status:200,headers:{get:name=>name==="content-length"?"536870913":null},
    arrayBuffer:async()=>{bufferReads++;return new Uint8Array([1]).buffer;},json:async()=>({})};
  },
  authorizeAndReserve:async input=>{calls.reserve.push(input);return {approved:true,reservationId:"reservation-1",quoteId:"quote-1"};},
  releaseReservation:async input=>{calls.release.push(input);},
  settleActualCost:async input=>{calls.settle.push(input);return {settled:true};},
  ingestPrivateAudio:async input=>{calls.ingest.push(input);return {assetId:"private-asset-1"};}
 });
 await assert.rejects(()=>adapter.generateSpeech({ownerId,projectId,text:"Bound this audio response",voiceId:"voice_123"}),
  {code:"ELEVENLABS_OUTPUT_TOO_LARGE"});
 assert.equal(calls.provider.length,1);
 assert.equal(bufferReads,0);
 assert.equal(calls.reserve.length,1);
 assert.equal(calls.release.length,0,"a successful provider response must not release a potentially billable reservation");
 assert.equal(calls.ingest.length,0);
 assert.equal(calls.settle.length,0);
});

test("ElevenLabs rejects unstreamable generated sound-effect output without releasing an accepted reservation",async()=>{
 const calls={reserve:[],release:[],settle:[],ingest:[]};let bufferReads=0;
 const {adapter}=harness({
  fetchImpl:async()=>({ok:true,status:200,headers:{get:()=>null},arrayBuffer:async()=>{bufferReads++;return new Uint8Array([1,2,3,4]).buffer;},json:async()=>({})}),
  authorizeAndReserve:async input=>{calls.reserve.push(input);return {approved:true,reservationId:"reservation-1",quoteId:"quote-1"};},
  releaseReservation:async input=>{calls.release.push(input);},
  settleActualCost:async input=>{calls.settle.push(input);return {settled:true};},
  ingestPrivateAudio:async input=>{calls.ingest.push(input);return {assetId:"private-asset-1"};}
 });
 await assert.rejects(()=>adapter.generateSoundEffect({ownerId,projectId,prompt:"A cinematic transition whoosh"}),
  {code:"ELEVENLABS_OUTPUT_STREAM_REQUIRED"});
 assert.equal(bufferReads,0);
 assert.equal(calls.reserve.length,1);
 assert.equal(calls.release.length,0);
 assert.equal(calls.ingest.length,0);
 assert.equal(calls.settle.length,0);
});

test("ElevenLabs preserves a speech reservation when POST transport fails before a response",async()=>{
 const {adapter,calls}=harness({fetchImpl:async()=>{throw new TypeError("socket reset");}});
 await assert.rejects(()=>adapter.generateSpeech({ownerId,projectId,text:"Reconcile transport failure",voiceId:"voice_123"}),
  {code:"ELEVENLABS_SUBMISSION_UNKNOWN"});
 assert.equal(calls.reserve.length,1);
 assert.equal(calls.provider.length,0);
 assert.equal(calls.release.length,0);
 assert.equal(calls.settle.length,0);
});

test("ElevenLabs treats GET polling transport failures as retryable availability errors",async()=>{
 const {adapter,calls}=harness({fetchImpl:async()=>{throw new TypeError("temporary network interruption");}});
 await assert.rejects(()=>adapter.getDubbingStatus("project_123","language_123"),
  {code:"ELEVENLABS_UNAVAILABLE"});
 assert.equal(calls.reserve.length,0);
 assert.equal(calls.release.length,0);
});

test("ElevenLabs treats GET polling timeouts as retryable rather than unknown submissions",async()=>{
 const {adapter}=harness({fetchImpl:async()=>{const error=new Error("aborted");error.name="AbortError";throw error;}});
 await assert.rejects(()=>adapter.getDubbingStatus("project_123","language_123"),
  {code:"ELEVENLABS_UNAVAILABLE"});
});

test("ElevenLabs preserves reservations after ambiguous 5xx speech submission",async()=>{
 const {adapter,calls}=harness({fetchImpl:async(url,options={})=>{
  calls.provider.push({url,method:options.method,headers:options.headers,body:options.body});
  return {ok:false,status:503,headers:{get:()=>null},json:async()=>({error:"temporary upstream failure"})};
 }});
 await assert.rejects(()=>adapter.generateSpeech({ownerId,projectId,text:"Reconcile ambiguous speech",voiceId:"voice_123"}),
  {code:"ELEVENLABS_SUBMISSION_UNKNOWN"});
 assert.equal(calls.provider.length,1);
 assert.equal(calls.reserve.length,1);
 assert.equal(calls.release.length,0,"a 5xx after POST may hide a completed billable operation");
 assert.equal(calls.settle.length,0);
});

test("ElevenLabs preserves reservations after ambiguous 5xx transcription submission",async()=>{
 const {adapter,calls}=harness({fetchImpl:async(url,options={})=>{
  calls.provider.push({url,method:options.method,headers:options.headers,body:options.body});
  return {ok:false,status:502,headers:{get:()=>null},json:async()=>({error:"upstream failure"})};
 }});
 await assert.rejects(()=>adapter.transcribeAudio({ownerId,projectId,sourceAssetId:"private-source-1"}),
  {code:"ELEVENLABS_SUBMISSION_UNKNOWN"});
 assert.equal(calls.provider.length,1);
 assert.equal(calls.reserve.length,1);
 assert.equal(calls.release.length,0);
 assert.equal(calls.settle.length,0);
});

test("ElevenLabs preserves dubbing reservation after ambiguous 5xx project creation",async()=>{
 const calls={provider:[],reserve:[],release:[],journal:[],persist:[]};
 const rateCards={"dubbing.create":{"dubbing_v2":card("dubbing.create","dubbing_v2")}};
 const {adapter}=harness({
  rateCards,
  recordDubbingSubmission:async input=>{calls.journal.push(input);return {created:true};},
  persistDubbingTask:async input=>{calls.persist.push(input);},
  fetchImpl:async(url,options={})=>{calls.provider.push({url,method:options.method});return {ok:false,status:503,headers:{get:()=>null},json:async()=>({})};},
  authorizeAndReserve:async input=>{calls.reserve.push(input);return {approved:true,reservationId:"reservation-1",quoteId:"quote-1"};},
  releaseReservation:async input=>{calls.release.push(input);}
 });
 await assert.rejects(()=>adapter.createDubbing({sourceAssetId:"private-source-1",targetLanguage:"es",ownerId,projectId}),
  {code:"ELEVENLABS_SUBMISSION_UNKNOWN"});
 assert.equal(calls.journal.length,1);
 assert.equal(calls.provider.length,1);
 assert.equal(calls.persist.length,0);
 assert.equal(calls.release.length,0);
});

test("ElevenLabs refuses to publish or settle a completed dub whose output revision is stale",async()=>{
 const calls={provider:[],claim:[],mark:[],ingest:[],settle:[]};
 let request=0;
 const {adapter}=harness({
  getDubbingTask:async()=>({provider:"elevenlabs",reservationId:"reservation-1",ownerId,state:"submitted",sourceAudioSeconds:12,sourceAssetId:"private-source-1",requestHash:"a".repeat(64)}),
  claimDubbingCompletion:async input=>{calls.claim.push(input);return {claimed:true};},
  markDubbingState:async input=>{calls.mark.push(input);},
  ingestPrivateAudio:async input=>{calls.ingest.push(input);return {assetId:"private-output-1"};},
  settleActualCost:async input=>{calls.settle.push(input);return {settled:true};},
  fetchImpl:async(url,options={})=>{
   calls.provider.push({url,method:options.method});request++;
   const payload=request===1?{status:"ready"}:{status:"completed",target_language:"es",revision:3,output_revision:2,outputs:{lossless_audio:"https://storage.googleapis.com/dubbing/output.flac"}};
   return {ok:true,status:200,json:async()=>payload};
  }
 });
 await assert.rejects(()=>adapter.completeDubbing({projectId:"provider-project-1",languageId:"provider-language-1",ownerId,projectScopeId:projectId}),
  {code:"ELEVENLABS_DUBBING_OUTPUT_STALE"});
 assert.equal(calls.provider.length,2,"only project and language status are fetched");
 assert.equal(calls.claim.length,0,"stale output must not claim completion");
 assert.equal(calls.ingest.length,0,"stale audio must not enter private storage");
 assert.equal(calls.settle.length,0,"stale audio must not settle billing");
 assert.equal(calls.mark.length,1);
 assert.equal(calls.mark[0].state,"reconciliation_required");
 assert.equal(calls.mark[0].errorCode,"ELEVENLABS_DUBBING_OUTPUT_STALE");
});

test("ElevenLabs refuses completed dubbing output when revision metadata is missing or malformed",async()=>{
 for(const language of [
  {status:"completed",revision:1,outputs:{lossless_audio:"https://storage.googleapis.com/dubbing/output.flac"}},
  {status:"completed",revision:"1",output_revision:1,outputs:{lossless_audio:"https://storage.googleapis.com/dubbing/output.flac"}},
  {status:"completed",revision:1,output_revision:-1,outputs:{lossless_audio:"https://storage.googleapis.com/dubbing/output.flac"}}
 ]){
  const calls={claim:[],mark:[],ingest:[],settle:[]};let request=0;
  const {adapter}=harness({
   getDubbingTask:async()=>({provider:"elevenlabs",reservationId:"reservation-1",ownerId,state:"submitted",sourceAudioSeconds:12,sourceAssetId:"private-source-1",requestHash:"a".repeat(64)}),
   claimDubbingCompletion:async input=>{calls.claim.push(input);return {claimed:true};},
   markDubbingState:async input=>{calls.mark.push(input);},
   ingestPrivateAudio:async input=>{calls.ingest.push(input);return {assetId:"private-output-1"};},
   settleActualCost:async input=>{calls.settle.push(input);return {settled:true};},
   fetchImpl:async()=>{request++;return {ok:true,status:200,json:async()=>request===1?{status:"ready"}:language};}
  });
  await assert.rejects(()=>adapter.completeDubbing({projectId:"provider-project-1",languageId:"provider-language-1",ownerId,projectScopeId:projectId}),
   {code:"ELEVENLABS_DUBBING_OUTPUT_STALE"});
  assert.equal(calls.claim.length,0);
  assert.equal(calls.ingest.length,0);
  assert.equal(calls.settle.length,0);
 }
});

test("ElevenLabs rejects oversized declared dubbing output before buffering or ingesting it",async()=>{
 const calls={claim:[],mark:[],ingest:[],settle:[]};let request=0,bufferReads=0;
 const {adapter}=harness({
  getDubbingTask:async()=>({provider:"elevenlabs",reservationId:"reservation-1",ownerId,state:"submitted",sourceAudioSeconds:12,sourceAssetId:"private-source-1",requestHash:"a".repeat(64)}),
  claimDubbingCompletion:async input=>{calls.claim.push(input);return {claimed:true};},
  markDubbingState:async input=>{calls.mark.push(input);},
  ingestPrivateAudio:async input=>{calls.ingest.push(input);return {assetId:"private-output-1"};},
  settleActualCost:async input=>{calls.settle.push(input);return {settled:true};},
  fetchImpl:async()=>{
   request++;
   if(request<3)return {ok:true,status:200,json:async()=>request===1?{status:"ready"}:{status:"completed",target_language:"es",revision:2,output_revision:2,outputs:{lossless_audio:"https://storage.googleapis.com/dubbing/output.flac"}}};
   return {ok:true,status:200,headers:{get:name=>name==="content-length"?"536870913":null},arrayBuffer:async()=>{bufferReads++;return new Uint8Array([1]).buffer;}};
  }
 });
 await assert.rejects(()=>adapter.completeDubbing({projectId:"provider-project-1",languageId:"provider-language-1",ownerId,projectScopeId:projectId}),
  {code:"ELEVENLABS_OUTPUT_TOO_LARGE"});
 assert.equal(request,3);
 assert.equal(bufferReads,0,"declared oversized output must be rejected before allocation");
 assert.equal(calls.claim.length,1);
 assert.equal(calls.ingest.length,0);
 assert.equal(calls.settle.length,0);
 assert.equal(calls.mark.at(-1).state,"reconciliation_required");
});

test("ElevenLabs cancels a streamed dubbing response as soon as its cumulative byte limit is exceeded",async()=>{
 const calls={ingest:[],settle:[],mark:[]};let request=0,cancelled=0,released=0;
 const oversized=new Proxy(new Uint8Array([1]),{get(target,key){if(key==="byteLength")return 512*1024*1024+1;return Reflect.get(target,key,target);}});
 const {adapter}=harness({
  getDubbingTask:async()=>({provider:"elevenlabs",reservationId:"reservation-1",ownerId,state:"submitted",sourceAudioSeconds:12,sourceAssetId:"private-source-1",requestHash:"a".repeat(64)}),
  claimDubbingCompletion:async()=>({claimed:true}),
  markDubbingState:async input=>{calls.mark.push(input);},
  ingestPrivateAudio:async input=>{calls.ingest.push(input);return {assetId:"private-output-1"};},
  settleActualCost:async input=>{calls.settle.push(input);return {settled:true};},
  fetchImpl:async()=>{
   request++;
   if(request<3)return {ok:true,status:200,json:async()=>request===1?{status:"ready"}:{status:"completed",target_language:"es",revision:2,output_revision:2,outputs:{lossless_audio:"https://storage.googleapis.com/dubbing/output.flac"}}};
   return {ok:true,status:200,headers:{get:()=>null},arrayBuffer:async()=>{throw new Error("oversized stream must not fall back to buffering");},
    body:{getReader:()=>({read:async()=>({done:false,value:oversized}),cancel:async()=>{cancelled++;},releaseLock:()=>{released++;}})}};
  }
 });
 await assert.rejects(()=>adapter.completeDubbing({projectId:"provider-project-1",languageId:"language-1",ownerId,projectScopeId:projectId}),
  {code:"ELEVENLABS_OUTPUT_TOO_LARGE"});
 assert.equal(cancelled,1);
 assert.equal(released,1);
 assert.equal(calls.ingest.length,0);
 assert.equal(calls.settle.length,0);
 assert.equal(calls.mark.at(-1).state,"reconciliation_required");
});

test("ElevenLabs refuses unstreamable dubbing responses instead of allocating an unbounded arrayBuffer",async()=>{
 const calls={ingest:[],settle:[],mark:[]};let request=0,bufferReads=0;
 const {adapter}=harness({
  getDubbingTask:async()=>({provider:"elevenlabs",reservationId:"reservation-1",ownerId,state:"submitted",sourceAudioSeconds:12,sourceAssetId:"private-source-1",requestHash:"a".repeat(64)}),
  claimDubbingCompletion:async()=>({claimed:true}),
  markDubbingState:async input=>{calls.mark.push(input);},
  ingestPrivateAudio:async input=>{calls.ingest.push(input);return {assetId:"private-output-1"};},
  settleActualCost:async input=>{calls.settle.push(input);},
  fetchImpl:async()=>{
   request++;
   if(request<3)return {ok:true,status:200,json:async()=>request===1?{status:"ready"}:{status:"completed",target_language:"es",revision:2,output_revision:2,outputs:{lossless_audio:"https://storage.googleapis.com/dubbing/output.flac"}}};
   return {ok:true,status:200,headers:{get:()=>null},arrayBuffer:async()=>{bufferReads++;return new Uint8Array([0x66,0x4c,0x61,0x43]).buffer;}};
  }
 });
 await assert.rejects(()=>adapter.completeDubbing({projectId:"provider-project-1",languageId:"language-1",ownerId,projectScopeId:projectId}),
  {code:"ELEVENLABS_OUTPUT_STREAM_REQUIRED"});
 assert.equal(bufferReads,0);
 assert.equal(calls.ingest.length,0);
 assert.equal(calls.settle.length,0);
 assert.equal(calls.mark.at(-1).state,"reconciliation_required");
});

test("ElevenLabs rejects a non-FLAC lossless dubbing payload before private ingestion or settlement",async()=>{
 const calls={ingest:[],settle:[],mark:[]};let request=0;
 const {adapter}=harness({
  getDubbingTask:async()=>({provider:"elevenlabs",reservationId:"reservation-1",ownerId,state:"submitted",sourceAudioSeconds:12,sourceAssetId:"private-source-1",requestHash:"a".repeat(64)}),
  claimDubbingCompletion:async()=>({claimed:true}),
  markDubbingState:async input=>{calls.mark.push(input);},
  ingestPrivateAudio:async input=>{calls.ingest.push(input);return {assetId:"private-output-1"};},
  settleActualCost:async input=>{calls.settle.push(input);},
  fetchImpl:async()=>{
   request++;
   if(request<3)return {ok:true,status:200,json:async()=>request===1?{status:"ready"}:{status:"completed",target_language:"es",revision:2,output_revision:2,outputs:{lossless_audio:"https://storage.googleapis.com/dubbing/output.flac"}}};
   let read=false;return {ok:true,status:200,headers:{get:()=>null},arrayBuffer:async()=>{throw new Error("must not buffer");},
    body:{getReader:()=>({read:async()=>{if(read)return {done:true};read=true;return {done:false,value:new Uint8Array([0x52,0x49,0x46,0x46])};},cancel:async()=>{},releaseLock:()=>{read=true;}})}};
  }
 });
 await assert.rejects(()=>adapter.completeDubbing({projectId:"provider-project-1",languageId:"language-1",ownerId,projectScopeId:projectId}),
  {code:"ELEVENLABS_OUTPUT_FORMAT_INVALID"});
 assert.equal(calls.ingest.length,0);
 assert.equal(calls.settle.length,0);
 assert.equal(calls.mark.at(-1).state,"reconciliation_required");
 assert.equal(calls.mark.at(-1).errorCode,"ELEVENLABS_OUTPUT_FORMAT_INVALID");
});

test("ElevenLabs streams bounded dubbing output into private ingestion without arrayBuffer allocation",async()=>{
 const calls={ingest:[],settle:[],mark:[]};let request=0;
 const {adapter}=harness({
  getDubbingTask:async()=>({provider:"elevenlabs",reservationId:"reservation-1",ownerId,state:"submitted",sourceAudioSeconds:12,sourceAssetId:"private-source-1",requestHash:"a".repeat(64)}),
  claimDubbingCompletion:async()=>({claimed:true}),
  markDubbingState:async input=>{calls.mark.push(input);},
  ingestPrivateAudio:async input=>{calls.ingest.push(input);return {assetId:"private-output-1"};},
  settleActualCost:async input=>{calls.settle.push(input);return {settled:true};},
  fetchImpl:async()=>{
   request++;
   if(request<3)return {ok:true,status:200,json:async()=>request===1?{status:"ready"}:{status:"completed",target_language:"es",revision:2,output_revision:2,outputs:{lossless_audio:"https://storage.googleapis.com/dubbing/output.flac"}}};
   let index=0;const chunks=[new Uint8Array([0x66,0x4c]),new Uint8Array([0x61,0x43,1,2,3,4])];
   return {ok:true,status:200,headers:{get:name=>name==="content-length"?"8":null},arrayBuffer:async()=>{throw new Error("buffering path must not be used");},
    body:{getReader:()=>({read:async()=>index<chunks.length?{done:false,value:chunks[index++]}:{done:true},cancel:async()=>{},releaseLock:()=>{}})}};
  }
 });
 const result=await adapter.completeDubbing({projectId:"provider-project-1",languageId:"provider-language-1",ownerId,projectScopeId:projectId});
 assert.equal(result.assetId,"private-output-1");
 assert.deepEqual([...calls.ingest[0].bytes],[0x66,0x4c,0x61,0x43,1,2,3,4]);
 assert.equal(calls.ingest[0].mimeType,"audio/flac");
 assert.equal(calls.settle.length,1);
 assert.equal(calls.mark.at(-1).state,"completed");
});

test("ElevenLabs invokes the durable speech submission checkpoint before the remote request",async()=>{
 const order=[];
 const {adapter,calls}=harness({fetchImpl:async(url,options={})=>{order.push("provider");calls.provider.push({url,method:options.method,headers:options.headers,body:options.body});return {...audioResponse(),json:async()=>({})};}});
 const result=await adapter.generateSpeech({ownerId,projectId,text:"Checkpoint speech",voiceId:"voice_123",
  onSubmitting:async detail=>{order.push("checkpoint");assert.equal(detail.submissionState,"submitting");assert.equal(detail.provider,"elevenlabs");assert.equal(detail.operation,"speech.generate");assert.equal(detail.model,"eleven_multilingual_v2");assert.match(detail.requestHash,/^[a-f0-9]{64}$/);}});
 assert.equal(result.assetId,"private-asset-1");
 assert.deepEqual(order,["checkpoint","provider"]);
});

test("ElevenLabs releases an unsubmitted reservation when the durable workflow checkpoint rejects speech",async()=>{
 const {adapter,calls}=harness();
 await assert.rejects(()=>adapter.generateSpeech({ownerId,projectId,text:"Blocked speech",voiceId:"voice_123",
  onSubmitting:async()=>{throw Object.assign(new Error("checkpoint rejected"),{code:"WORKFLOW_FINANCIAL_CONTEXT_MISMATCH"});}}),
  {code:"WORKFLOW_FINANCIAL_CONTEXT_MISMATCH"});
 assert.equal(calls.provider.length,0);
 assert.equal(calls.release.length,1);
 assert.equal(calls.settle.length,0);
});

test("ElevenLabs invokes the durable sound-effect checkpoint before the remote request",async()=>{
 const order=[];
 const {adapter,calls}=harness({fetchImpl:async(url,options={})=>{
  order.push("provider");calls.provider.push({url,method:options.method,headers:options.headers,body:options.body});
  return audioResponse({"character-cost":"12"});
 }});
 const result=await adapter.generateSoundEffect({ownerId,projectId,prompt:"A cinematic whoosh",durationSeconds:2,
  onSubmitting:async detail=>{order.push("checkpoint");assert.equal(detail.operation,"sound_effect.generate");assert.equal(detail.model,"eleven_text_to_sound_v3");assert.equal(detail.submissionState,"submitting");}});
 assert.equal(result.assetId,"private-asset-1");
 assert.deepEqual(order,["checkpoint","provider"]);
});

test("ElevenLabs invokes the durable transcription checkpoint before the remote request",async()=>{
 const order=[];
 const {adapter,calls}=harness({fetchImpl:async(url,options={})=>{
  order.push("provider");calls.provider.push({url,method:options.method,headers:options.headers,body:options.body});
  return {ok:true,status:200,headers:{get:()=>null},json:async()=>({text:"Hello",language_code:"en",words:[{text:"Hello",start:0,end:1}]})};
 }});
 const result=await adapter.transcribeAudio({ownerId,projectId,sourceAssetId:"private-source-1",
  onSubmitting:async detail=>{order.push("checkpoint");assert.equal(detail.operation,"speech_to_text.transcribe");assert.equal(detail.model,"scribe_v3");assert.equal(detail.submissionState,"submitting");}});
 assert.equal(result.transcript,"Hello");
 assert.deepEqual(order,["checkpoint","provider"]);
});

test("ElevenLabs invokes the durable forced-alignment checkpoint before the remote request",async()=>{
 const order=[];
 const {adapter,calls}=harness({fetchImpl:async(url,options={})=>{
  order.push("provider");calls.provider.push({url,method:options.method,headers:options.headers,body:options.body});
  return {ok:true,status:200,json:async()=>({words:[{text:"Hello",start:0,end:1}],loss:0.1})};
 }});
 const result=await adapter.alignAudio({ownerId,projectId,sourceAssetId:"private-source-1",text:"Hello",
  onSubmitting:async detail=>{order.push("checkpoint");assert.equal(detail.operation,"forced_alignment.create");assert.equal(detail.model,"forced-alignment");assert.equal(detail.submissionState,"submitting");}});
 assert.equal(result.words[0].text,"Hello");
 assert.deepEqual(order,["checkpoint","provider"]);
});

test("ElevenLabs invokes the durable dubbing checkpoint before journal and provider submission",async()=>{
 const order=[];
 const {adapter,calls}=harness({
  rateCards:{"dubbing.create":{"dubbing_v2":card("dubbing.create","dubbing_v2")}},
  recordDubbingSubmission:async()=>{order.push("journal");return {created:true};},
  persistDubbingTask:async()=>{},
  fetchImpl:async(url,options={})=>{order.push("provider");calls.provider.push({url,method:options.method,headers:options.headers,body:options.body});return {ok:true,status:200,headers:{get:()=>null},json:async()=>({project_id:"project_123",language_ids:["language_123"]})};}
 });
 const result=await adapter.createDubbing({ownerId,projectId,sourceAssetId:"private-source-1",targetLanguage:"es",
  onSubmitting:async detail=>{order.push("checkpoint");assert.equal(detail.operation,"dubbing.create");assert.equal(detail.model,"dubbing_v2");assert.equal(detail.submissionState,"submitting");}});
 assert.equal(result.status,"queued");
 assert.deepEqual(order,["checkpoint","journal","provider"]);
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
  return {...audioResponse(),json:async()=>({})};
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
