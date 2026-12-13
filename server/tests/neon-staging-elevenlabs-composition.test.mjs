import test from "node:test";
import assert from "node:assert/strict";
import { createNeonStagingElevenLabsAudioAdapter } from "../neon-staging-elevenlabs-composition.mjs";

const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const sourceAssetId="323e4567-e89b-42d3-a456-426614174000";
const outputAssetId="423e4567-e89b-42d3-a456-426614174000";
const claimToken="523e4567-e89b-42d3-a456-426614174000";
const card=operation=>({version:"elevenlabs-test-2026-12",sourceUrl:"https://elevenlabs.io/pricing",operation,provider:"elevenlabs",model:"dubbing_v2",unit:"seconds",currency:"USD",amountPerUnit:0.01,minimumAmount:0});
const rateCards={"dubbing.create":{dubbing_v2:card("dubbing.create")},"dubbing.language.create":{dubbing_v2:card("dubbing.language.create")}};
const env={
 NEON_STAGING_RUNTIME_ENABLED:"true",ELEVENLABS_DUBBING_WEBHOOK_WORKER_ENABLED:"true",
 ELEVENLABS_AUDIO_ENABLED:"true",ELEVENLABS_AUDIO_ALLOW_REMOTE:"true",
 ELEVENLABS_API_KEY:"test-elevenlabs-api-key",NEON_STORAGE_ENDPOINT:"https://storage.test/",
 NEON_CUSTOMER_CREDITS_PER_USD:"100"
};
function fixture({assetOverrides={},audioOverrides={},governanceOverrides={},fetchImpl:customFetch}={}){
 const calls={provider:[],reserve:[],settle:[],release:[],ingest:[],signed:[],assetReads:[],repo:[]};
 const asset={id:sourceAssetId,ownerId,projectId,name:"source-video.mp4",mediaType:"video/mp4",size:1024,metadata:{durationSeconds:4},...assetOverrides};
 const assets={
  async get(input){calls.assetReads.push(input);return asset;},
  async createSignedUrl(input){calls.signed.push(input);return{asset,url:"https://storage.test/private/"+sourceAssetId+"?signature=ephemeral"};}
 };
 const provider={
  assets,
  async ingestPrivateAudio(input){calls.ingest.push(input);return{assetId:outputAssetId,sha256:"b".repeat(64),replayed:false};}
 };
 const audio={
  async recordDubbingSubmission(input){calls.repo.push(["record",input]);return{created:true};},
  async markDubbingSubmissionFailure(input){calls.repo.push(["submission-failure",input]);return{state:input.state};},
  async persistDubbingTask(input){calls.repo.push(["persist",input]);return{persisted:true};},
  async getDubbingProject(input){calls.repo.push(["project",input]);return{authorized:true,ownerId,projectScopeId:projectId,providerProjectId:input.providerProjectId,sourceAssetId,sourceAudioSeconds:4,state:"ready"};},
  async getDubbingTask(input){calls.repo.push(["task",input]);return{provider:"elevenlabs",ownerId,projectScopeId:projectId,sourceAssetId,sourceAudioSeconds:4,reservationId:"reservation-1",requestHash:"a".repeat(64),state:"submitted",operation:"dubbing.language.create"};},
  async claimDubbingCompletion(input){calls.repo.push(["claim",input]);return{claimed:true,claimToken,attemptCount:1,checkpoint:"none",outputAssetId:null};},
  async renewDubbingCompletion(){return true;},
  async checkpointDubbingOutput(input){calls.repo.push(["checkpoint",input]);return{assetId:input.assetId};},
  async markDubbingState(input){calls.repo.push(["mark",input]);return{state:input.state};},
  ...audioOverrides
 };
 const governance={
  async authorizeAndReserve(input){calls.reserve.push(input);return{approved:true,reservationId:"reservation-1",quoteId:"quote-1"};},
  async settleActualCost(input){calls.settle.push(input);return{settled:true,reference:"settlement-1"};},
  async releaseReservation(input){calls.release.push(input);return true;},
  async resolveVoice(){return{authorized:true,consentVerified:true};},
  async hasDubbingEnterpriseEntitlement(){return true;},
  rateCards,
  ...governanceOverrides
 };
 const defaultFetch=async(url,options={})=>{
  calls.provider.push({url:String(url),method:options.method,body:options.body});
  if(String(url).includes("storage.googleapis.com"))return{ok:true,status:200,arrayBuffer:async()=>new Uint8Array([1,2,3,4,5,6]).buffer};
  if(String(url).includes("/language/"))return{ok:true,status:200,headers:{get:()=>null},json:async()=>({status:"completed",target_language:"fr-FR",revision:2,output_revision:2,outputs:{lossless_audio:"https://storage.googleapis.com/dubbing/output.flac?signature=temporary"}})};
  if(String(url).endsWith("/language")&&options.method==="POST")return{ok:true,status:201,headers:{get:()=>null},json:async()=>({language_id:"lang_987654",status:"queued"})};
  if(String(url).endsWith("/v1/dubbing/project")&&options.method==="POST")return{ok:true,status:201,headers:{get:()=>null},json:async()=>({project_id:"proj_123456",language_ids:["lang_123456"],status:"queued"})};
  return{ok:true,status:200,headers:{get:()=>null},json:async()=>({status:"ready"})};
 };
 const adapter=createNeonStagingElevenLabsAudioAdapter({
  env,provider,batch178Repositories:{audio},workerId:"dubbing-worker-test",
  fetchImpl:customFetch||defaultFetch,governance,rateCards
 });
 return{adapter,calls,provider,governance,audio};
}

test("Neon staging composition fails closed unless explicit remote gates and owner-scoped financial governance are present",()=>{
 const audio={recordDubbingSubmission(){},markDubbingSubmissionFailure(){},persistDubbingTask(){},getDubbingTask(){},getDubbingProject(){},claimDubbingCompletion(){},renewDubbingCompletion(){},checkpointDubbingOutput(){},markDubbingState(){}};
 const base={env,provider:{assets:{get(){},createSignedUrl(){}},ingestPrivateAudio(){}},batch178Repositories:{audio},workerId:"worker-1"};
 assert.throws(()=>createNeonStagingElevenLabsAudioAdapter({...base,governance:null}),error=>error.code==="ELEVENLABS_GOVERNANCE_REQUIRED");
 assert.throws(()=>createNeonStagingElevenLabsAudioAdapter({...base,env:{...env,ELEVENLABS_AUDIO_ALLOW_REMOTE:"false"},governance:{}}),error=>error.code==="ELEVENLABS_REMOTE_DISABLED");
});

test("Neon composition resolves only owner/project-authorized private source assets before reserving a dubbing operation",async()=>{
 const {adapter,calls}=fixture();
 const result=await adapter.createDubbing({ownerId,projectId,sourceAssetId,targetLanguage:"fr-FR",sourceLanguage:"en",estimate:{maximumUsd:0.2},idempotencyKey:"dubbing:project-1:fr-FR"});
 assert.equal(result.status,"queued");
 assert.equal(result.projectId,"proj_123456");
 assert.equal(calls.assetReads.length,1);
 assert.deepEqual(calls.assetReads[0],{ownerId,assetId:sourceAssetId});
 assert.equal(calls.reserve.length,1);
 assert.equal(calls.reserve[0].operation,"dubbing.create");
 assert.equal(calls.repo[0][0],"record");
 assert.equal(calls.repo[1][0],"persist");
 assert.equal(calls.provider.at(-1).body.get("source_url"),"https://storage.test/private/"+sourceAssetId+"?signature=ephemeral");
 assert.deepEqual(calls.signed[0],{ownerId,assetId:sourceAssetId,expiresIn:300});
});

test("Neon composition rejects cross-project source assets before provider calls or financial reservation",async()=>{
 const {adapter,calls}=fixture({assetOverrides:{projectId:"523e4567-e89b-42d3-a456-426614174000"}});
 await assert.rejects(adapter.createDubbing({ownerId,projectId,sourceAssetId,targetLanguage:"fr",estimate:{maximumUsd:0.2}}),error=>error.code==="ELEVENLABS_SOURCE_ASSET_REQUIRED");
 assert.equal(calls.reserve.length,0);
 assert.equal(calls.provider.length,0);
});

test("Neon composition routes completed FLAC output through verified private ingestion and durable task checkpoints",async()=>{
 const {adapter,calls}=fixture();
 const result=await adapter.completeDubbing({projectId:"proj_123456",languageId:"lang_123456",ownerId,projectScopeId:projectId,workerId:"dubbing-worker-test"});
 assert.equal(result.status,"completed");
 assert.equal(result.assetId,outputAssetId);
 assert.equal(calls.ingest.length,1);
 assert.equal(calls.ingest[0].ownerId,ownerId);
 assert.equal(calls.ingest[0].projectId,projectId);
 assert.equal(calls.ingest[0].mimeType,"audio/flac");
 assert.equal(calls.ingest[0].filename,"dubbed-fr-FR.flac");
 assert.equal(calls.repo.some(item=>item[0]==="checkpoint"),true);
 assert.equal(calls.settle.length,1);
 assert.equal(calls.repo.at(-1)[0],"mark");
 assert.equal(calls.repo.at(-1)[1].state,"completed");
});

test("Neon composition uses the owner-scoped project repository for additional language creation",async()=>{
 const {adapter,calls}=fixture();
 const result=await adapter.addDubbingLanguage({providerProjectId:"proj_123456",sourceAssetId,targetLanguage:"de",ownerId,projectId,estimate:{maximumUsd:0.2}});
 assert.equal(result.status,"queued");
 assert.equal(calls.repo[0][0],"project");
 assert.deepEqual(calls.repo[0][1],{providerProjectId:"proj_123456",ownerId,projectScopeId:projectId});
 assert.equal(calls.reserve[0].operation,"dubbing.language.create");
});
