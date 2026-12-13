import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowElevenLabsDubbingLifecycle} from "../neon-workflow-elevenlabs-dubbing-lifecycle.mjs";

const ownerId="11111111-1111-4111-8111-111111111111";
const projectScopeId="22222222-2222-4222-8222-222222222222";
const providerProjectId="proj_1234567890";
const providerLanguageId="lang_1234567890";
const claimToken="33333333-3333-4333-8333-333333333333";
const audio=Buffer.from([0x49,0x44,0x33,0x04,0,0,0,0,0,0]);

function harness(overrides={}){
 const calls={claim:[],renew:[],checkpoint:[],states:[],audio:[],subtitles:[],settle:[],cost:[]};
 const gateway={
  getDubbingProject:async()=>({projectId:providerProjectId,status:"ready"}),
  getDubbingLanguage:async()=>({projectId:providerProjectId,languageId:providerLanguageId,status:"completed",targetLanguage:"es",outputs:{lossless_audio:"https://storage.googleapis.com/bucket/audio.wav?X-Goog-Signature=abc",subtitles:"https://storage.googleapis.com/bucket/audio.vtt?X-Goog-Signature=abc"},revision:1,outputRevision:1}),
  downloadDubbingOutput:async({kind})=>kind==="subtitle"?{text:"WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHola\n",mediaType:"text/vtt",extension:"vtt"}:{buffer:audio,mediaType:"audio/mpeg",extension:"mp3"}
 };
 const options={
  gateway,
  getDubbingTask:async()=>({provider:"elevenlabs",ownerId,projectScopeId,providerProjectId,providerLanguageId,runId:"55555555-5555-4555-8555-555555555555",jobId:"77777777-7777-4777-8777-777777777777",nodeId:"dub-1",sourceAssetId:"66666666-6666-4666-8666-666666666666",reservationId:"reservation-1",requestHash:"a".repeat(64),maximumUsd:0.2,sourceAudioSeconds:4,operation:"dubbing.create",state:"submitted"}),
  claimDubbingCompletion:async input=>{calls.claim.push(input);return {claimed:true,claimToken,outputAssetId:null,subtitleAssetId:null};},
  renewDubbingLease:async input=>{calls.renew.push(input);return true;},
  checkpointDubbingOutput:async input=>{calls.checkpoint.push(input);return {recorded:true};},
  markDubbingState:async input=>{calls.states.push(input);return {updated:true};},
  publishDubbingAudio:async input=>{calls.audio.push(input);return {assetId:"private-audio-asset"};},
  publishDubbingSubtitles:async input=>{calls.subtitles.push(input);return {assetId:"private-subtitle-asset"};},
  resolveActualCost:async input=>{calls.cost.push(input);return {amount:0.05,currency:"USD",evidenceId:"cost-1",evidenceReference:"provider-cost:1"};},
  settleOperation:async input=>{calls.settle.push(input);return {settled:true};},
  ...overrides
 };
 return {lifecycle:createNeonWorkflowElevenLabsDubbingLifecycle(options),calls};
}
const input={projectId:providerProjectId,languageId:providerLanguageId,ownerId,projectScopeId,workerId:"dubbing-worker-1"};

test("completed dubbing privately ingests audio and subtitles, checkpoints and settles once",async()=>{
 const {lifecycle,calls}=harness();let lease;
 const result=await lifecycle.completeDubbing({...input,onLease:value=>{lease=value;}});
 assert.equal(result.status,"completed");
 assert.equal(result.assetId,"private-audio-asset");
 assert.equal(result.subtitleAssetId,"private-subtitle-asset");
 assert.equal(result.actualAmount,0.05);
 assert.equal(calls.audio.length,1);assert.equal(calls.subtitles.length,1);
 assert.equal(calls.checkpoint.length,2);assert.equal(calls.settle.length,1);
 assert.equal(lease.claimToken,claimToken);
 assert.equal(calls.cost[0].workerId,input.workerId);
 assert.equal(calls.cost[0].leaseToken,claimToken);
 assert.equal(calls.cost[0].task.requestHash,"a".repeat(64));
 assert.equal(calls.settle[0].idempotencyKey,"workflow:55555555-5555-4555-8555-555555555555:dub-1");
});

test("active completion lease does not download or settle",async()=>{
 const {lifecycle,calls}=harness({claimDubbingCompletion:async()=>({claimed:false})});
 const result=await lifecycle.completeDubbing(input);
 assert.equal(result.reason,"completion_lease_active");
 assert.equal(calls.audio.length,0);assert.equal(calls.settle.length,0);
});

test("preparation and processing states remain pending without ingestion",async()=>{
 const {lifecycle,calls}=harness({gateway:{
  getDubbingProject:async()=>({projectId:providerProjectId,status:"preparing"}),
  getDubbingLanguage:async()=>({projectId:providerProjectId,languageId:providerLanguageId,status:"queued",outputs:null}),
  downloadDubbingOutput:async()=>{throw new Error("must not download");}
 }});
 const result=await lifecycle.completeDubbing(input);
 assert.equal(result.status,"processing");
 assert.equal(calls.audio.length,0);assert.equal(calls.settle.length,0);
 assert.equal(calls.states[0].state,"processing");
});

test("provider failure remains in financial reconciliation and does not release reservation",async()=>{
 const {lifecycle,calls}=harness({gateway:{
  getDubbingProject:async()=>({projectId:providerProjectId,status:"failed",error:{code:"SOURCE_FAILED"}}),
  getDubbingLanguage:async()=>({projectId:providerProjectId,languageId:providerLanguageId,status:"failed",outputs:null}),
  downloadDubbingOutput:async()=>{throw new Error("must not download");}
 }});
 const result=await lifecycle.completeDubbing(input);
 assert.equal(result.financialState,"reconciliation_required");
 assert.equal(calls.states[0].state,"reconciliation_required");
 assert.equal(calls.settle.length,0);
});

test("cost above approved maximum blocks settlement and leaves task reconcilable",async()=>{
 const {lifecycle,calls}=harness({resolveActualCost:async()=>({amount:0.3,currency:"USD",evidenceId:"cost-2",evidenceReference:"provider-cost:2"})});
 await assert.rejects(()=>lifecycle.completeDubbing(input),e=>e.code==="ELEVENLABS_DUBBING_COST_EVIDENCE_INVALID");
 assert.equal(calls.settle.length,0);
 assert.equal(calls.states.at(-1).state,"reconciliation_required");
});

test("completed task replays private asset receipt without a new provider fetch",async()=>{
 const {lifecycle,calls}=harness({getDubbingTask:async()=>({provider:"elevenlabs",ownerId,projectScopeId,providerProjectId,providerLanguageId,reservationId:"reservation-1",state:"completed",outputAssetId:"already-private"})});
 const result=await lifecycle.completeDubbing(input);
 assert.equal(result.replayed,true);assert.equal(result.assetId,"already-private");
 assert.equal(calls.claim.length,0);assert.equal(calls.audio.length,0);
});

test("lease renewal is owner/project and claim-token fenced",async()=>{
 const {lifecycle,calls}=harness();
 assert.equal(await lifecycle.renewDubbingCompletion({providerProjectId,providerLanguageId,ownerId,projectScopeId,workerId:"dubbing-worker-1",claimToken,leaseSeconds:90}),true);
 assert.equal(calls.renew[0].claimToken,claimToken);
});

test("stale dubbing output revision is never published or settled",async()=>{
 const {lifecycle,calls}=harness({gateway:{
  getDubbingProject:async()=>({projectId:providerProjectId,status:"ready"}),
  getDubbingLanguage:async()=>({projectId:providerProjectId,languageId:providerLanguageId,status:"completed",targetLanguage:"es",outputs:{lossless_audio:"https://storage.googleapis.com/bucket/audio.wav?X-Goog-Signature=abc"},revision:3,outputRevision:2}),
  downloadDubbingOutput:async()=>{throw new Error("stale output must not be downloaded");}
 }});
 const result=await lifecycle.completeDubbing(input);
 assert.equal(result.status,"stale");
 assert.equal(calls.audio.length,0);assert.equal(calls.settle.length,0);
 assert.equal(calls.states[0].errorCode,"ELEVENLABS_DUBBING_OUTPUT_STALE");
});

test("refreshes an expired signed audio URL once and downloads the same completed revision",async()=>{
 let languageCalls=0,downloadCalls=0;
 const {lifecycle,calls}=harness({gateway:{
  getDubbingProject:async()=>({projectId:providerProjectId,status:"ready"}),
  getDubbingLanguage:async()=>{languageCalls++;return {projectId:providerProjectId,languageId:providerLanguageId,status:"completed",targetLanguage:"es",outputs:{lossless_audio:"https://storage.googleapis.com/bucket/audio.wav?X-Goog-Signature="+(languageCalls===1?"expired":"fresh")},revision:7,outputRevision:7};},
  downloadDubbingOutput:async({url})=>{downloadCalls++;if(url.includes("expired"))throw Object.assign(new Error("expired"),{code:"ELEVENLABS_OUTPUT_URL_EXPIRED"});return {buffer:audio,mediaType:"audio/mpeg",extension:"mp3"};}
 }});
 const result=await lifecycle.completeDubbing(input);
 assert.equal(result.status,"completed");
 assert.equal(languageCalls,2);
 assert.equal(downloadCalls,2);
 assert.equal(calls.audio.length,1);
});

test("does not download a refreshed signed URL when the provider output revision changed",async()=>{
 let languageCalls=0,downloadCalls=0;
 const {lifecycle,calls}=harness({gateway:{
  getDubbingProject:async()=>({projectId:providerProjectId,status:"ready"}),
  getDubbingLanguage:async()=>{languageCalls++;return {projectId:providerProjectId,languageId:providerLanguageId,status:"completed",targetLanguage:"es",outputs:{lossless_audio:"https://storage.googleapis.com/bucket/audio.wav?X-Goog-Signature="+languageCalls},revision:languageCalls===1?7:8,outputRevision:languageCalls===1?7:8};},
  downloadDubbingOutput:async()=>{downloadCalls++;throw Object.assign(new Error("expired"),{code:"ELEVENLABS_OUTPUT_URL_EXPIRED"});}
 }});
 await assert.rejects(()=>lifecycle.completeDubbing(input),error=>error.code==="ELEVENLABS_DUBBING_OUTPUT_STALE");
 assert.equal(languageCalls,2);
 assert.equal(downloadCalls,1);
 assert.equal(calls.audio.length,0);
 assert.equal(calls.settle.length,0);
});

test("refreshes expired subtitle URLs under the same completed output revision",async()=>{
 let languageCalls=0,downloads=[];
 const {lifecycle,calls}=harness({gateway:{
  getDubbingProject:async()=>({projectId:providerProjectId,status:"ready"}),
  getDubbingLanguage:async()=>{languageCalls++;return {projectId:providerProjectId,languageId:providerLanguageId,status:"completed",targetLanguage:"es",outputs:{lossless_audio:"https://storage.googleapis.com/bucket/audio.wav?X-Goog-Signature=audio",subtitles:"https://storage.googleapis.com/bucket/audio.vtt?X-Goog-Signature="+(languageCalls===1?"expired":"fresh")},revision:9,outputRevision:9};},
  downloadDubbingOutput:async({url,kind})=>{downloads.push({url,kind});if(url.includes("expired"))throw Object.assign(new Error("expired"),{code:"ELEVENLABS_OUTPUT_URL_EXPIRED"});return kind==="subtitle"?{text:"WEBVTT\\n\\n00:00:00.000 --> 00:00:01.000\\nHola\\n",mediaType:"text/vtt",extension:"vtt"}:{buffer:audio,mediaType:"audio/mpeg",extension:"mp3"};}
 }});
 const result=await lifecycle.completeDubbing(input);
 assert.equal(result.status,"completed");
 assert.equal(languageCalls,2);
 assert.equal(downloads.length,3);
 assert.equal(downloads[0].kind,"audio");
 assert.equal(downloads[1].kind,"subtitle");
 assert.equal(downloads[2].url.includes("fresh"),true);
 assert.equal(calls.subtitles.length,1);
});

test("does not loop when the refreshed signed URL is also expired",async()=>{
 let languageCalls=0,downloadCalls=0;
 const {lifecycle,calls}=harness({gateway:{
  getDubbingProject:async()=>({projectId:providerProjectId,status:"ready"}),
  getDubbingLanguage:async()=>{languageCalls++;return {projectId:providerProjectId,languageId:providerLanguageId,status:"completed",targetLanguage:"es",outputs:{lossless_audio:"https://storage.googleapis.com/bucket/audio.wav?X-Goog-Signature="+languageCalls},revision:11,outputRevision:11};},
  downloadDubbingOutput:async()=>{downloadCalls++;throw Object.assign(new Error("expired"),{code:"ELEVENLABS_OUTPUT_URL_EXPIRED"});}
 }});
 await assert.rejects(()=>lifecycle.completeDubbing(input),error=>error.code==="ELEVENLABS_OUTPUT_URL_EXPIRED");
 assert.equal(languageCalls,2);
 assert.equal(downloadCalls,2);
 assert.equal(calls.audio.length,0);
 assert.equal(calls.settle.length,0);
});
