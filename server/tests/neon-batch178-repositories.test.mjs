import test from "node:test";
import assert from "node:assert/strict";
import { createNeonBatch178Repositories } from "../neon-batch178-repositories.mjs";

const ownerId="22222222-2222-4222-8222-222222222222";
const projectId="33333333-3333-4333-8333-333333333333";

function mockPool(){
 const calls=[];
 const client={
  async query(sql,values=[]){calls.push({sql:String(sql),values});return {rows:[],rowCount:0};},
  release(){calls.push({sql:"RELEASE",values:[]});}
 };
 return {calls,connect:async()=>client,query:async(sql,values=[])=>{calls.push({sql:String(sql),values});return {rows:[{audio:true,localization:true,vectors:true}],rowCount:1};}};
}

test("Batch 178 tenant reads set owner context transaction-locally before querying",async()=>{
 const pool=mockPool();
 const repos=createNeonBatch178Repositories({pool});
 const result=await repos.localization.getLocale({ownerId,projectId,targetLocale:"fr-FR"});
 assert.equal(result,null);
 assert.equal(pool.calls[0].sql,"BEGIN");
 assert.match(pool.calls[1].sql,/set_config\('app.owner_id',\$1,true\)/);
 assert.deepEqual(pool.calls[1].values,[ownerId]);
 assert.match(pool.calls[2].sql,/WHERE owner_id=\$1 AND project_id=\$2/);
 assert.equal(pool.calls[3].sql,"COMMIT");
 assert.equal(pool.calls[4].sql,"RELEASE");
});

test("Batch 178 tenant reads reject invalid owner IDs before acquiring a connection",async()=>{
 const pool=mockPool();
 const repos=createNeonBatch178Repositories({pool});
 await assert.rejects(()=>repos.vectors.list({ownerId:"not-a-uuid",projectId,limit:10}),/Owner ID must be a UUID/);
 assert.equal(pool.calls.length,0);
});


test("Batch 178 readiness requires all tables, forced RLS and owner policies",async()=>{
 const pool=mockPool();
 pool.query=async()=>({rows:[{
  audio:true,localization:true,vectors:true,
  audio_forced_rls:true,localization_forced_rls:true,vectors_forced_rls:true,
  audio_owner_policy:true,localization_owner_policy:true,vectors_owner_policy:false
 }]});
 const repos=createNeonBatch178Repositories({pool});
 const blocked=await repos.checkReadiness();
 assert.equal(blocked.ready,false);
 pool.query=async()=>({rows:[{
  audio:true,localization:true,vectors:true,
  audio_forced_rls:true,localization_forced_rls:true,vectors_forced_rls:true,
  audio_owner_policy:true,localization_owner_policy:true,vectors_owner_policy:true,audio_completion_claim:true,audio_completion_lease:true,audio_completion_checkpoint:true,audio_api_schema_usage:true,audio_worker_schema_usage:true
 }]});
 assert.equal((await repos.checkReadiness()).ready,true);
});

test("localization cannot be created without a project-bound voice consent reference",async()=>{
 const pool=mockPool();
 const repos=createNeonBatch178Repositories({pool});
 await assert.rejects(()=>repos.localization.createLocale({
  ownerId,projectId,sourceAssetId:"44444444-4444-4444-8444-444444444444",
  targetLocale:"fr-FR",glossaryVersion:"g1",stages:[]
 }),/Voice consent reference must be a UUID/);
 assert.equal(pool.calls.length,0);
});


test("localization repository rejects incomplete or reordered stage plans before database access",async()=>{
 const pool=mockPool();
 const repos=createNeonBatch178Repositories({pool});
 await assert.rejects(()=>repos.localization.createLocale({
  ownerId,projectId,sourceAssetId:"44444444-4444-4444-8444-444444444444",
  voiceConsentRef:"55555555-5555-4555-8555-555555555555",
  targetLocale:"fr-FR",glossaryVersion:"g1",stages:[{name:"export",status:"queued"}]
 }),error=>error.code==="LOCALIZATION_STAGE_PLAN_INVALID");
 assert.equal(pool.calls.length,0);
});


test("dubbing task repository returns explicit projectScopeId required by the completion adapter",async()=>{
 const row={id:"44444444-4444-4444-8444-444444444444",owner_id:ownerId,project_scope_id:projectId,provider:"elevenlabs",operation:"dubbing.create",request_hash:"a".repeat(64),source_asset_id:"55555555-5555-4555-8555-555555555555",target_language:"fr",source_language:"en",source_audio_seconds:4,quote_id:"quote-1",reservation_id:"reservation-1",rate_card_version:"rate-1",state:"submitted",provider_project_id:"proj_123456",provider_language_id:"lang_123456",output_asset_id:null,error_code:null};
 const calls=[];
 const client={async query(sql,values=[]){calls.push({sql:String(sql),values});return {rows:String(sql).startsWith("SELECT * FROM executive_visuals.provider_audio_submissions")?[row]:[],rowCount:1};},release(){calls.push({sql:"RELEASE",values:[]});}};
 const pool={connect:async()=>client,query:async()=>({rows:[]})};
 const repos=createNeonBatch178Repositories({pool});
 const task=await repos.audio.getDubbingTask({ownerId,projectId:"proj_123456",languageId:"lang_123456",projectScopeId:projectId});
 assert.equal(task.ownerId,ownerId);assert.equal(task.projectScopeId,projectId);assert.equal(task.projectId,projectId);
});


test("dubbing project lookup is owner and project scoped and returns source provenance",async()=>{
 const row={id:"44444444-4444-4444-8444-444444444444",owner_id:ownerId,project_scope_id:projectId,provider:"elevenlabs",operation:"dubbing.create",request_hash:"a".repeat(64),source_asset_id:"55555555-5555-4555-8555-555555555555",target_language:"fr",source_language:"en",source_audio_seconds:4,quote_id:"quote-1",reservation_id:"reservation-1",rate_card_version:"rate-1",state:"submitted",provider_project_id:"proj_123456",provider_language_id:"lang_123456"};
 const calls=[];
 const client={async query(sql,values=[]){calls.push({sql:String(sql),values});return{rows:String(sql).includes("provider_project_id=$3")?[row]:[],rowCount:1};},release(){}};
 const pool={connect:async()=>client,query:async()=>({rows:[]})};
 const repos=createNeonBatch178Repositories({pool});
 const result=await repos.audio.getDubbingProject({providerProjectId:"proj_123456",ownerId,projectScopeId:projectId});
 assert.equal(result.authorized,true);
 assert.equal(result.providerProjectId,"proj_123456");
 assert.equal(result.sourceAssetId,row.source_asset_id);
 assert.equal(result.sourceAudioSeconds,4);
 assert.deepEqual(calls[2].values,[ownerId,projectId,"proj_123456"]);
 assert.match(calls[2].sql,/owner_id=\$1 AND (?:p\.)?project_scope_id=\$2/);
});

test("dubbing project lookup rejects malformed provider identifiers before database access",async()=>{
 const pool=mockPool(),repos=createNeonBatch178Repositories({pool});
 await assert.rejects(()=>repos.audio.getDubbingProject({providerProjectId:"bad/project",ownerId,projectScopeId:projectId}),error=>error.code==="ELEVENLABS_PROJECT_INVALID");
 assert.equal(pool.calls.length,0);
});


test("dubbing submission failures are durably classified without changing tenant scope",async()=>{
 const pool=mockPool(),repos=createNeonBatch178Repositories({pool});
 await assert.rejects(()=>repos.audio.markDubbingSubmissionFailure({ownerId,requestHash:"bad",state:"failed"}),error=>error.code==="ELEVENLABS_REQUEST_HASH_INVALID");
 assert.equal(pool.calls.length,0);
});


test("prepaid retry submission journals the original request and bounded retry attempt",async()=>{
 const calls=[],id="44444444-4444-4444-8444-444444444444";
 const client={async query(sql,values=[]){calls.push({sql:String(sql),values});return String(sql).includes("INSERT INTO executive_visuals.provider_audio_submissions")?{rows:[{id,state:"submitting"}],rowCount:1}:{rows:[],rowCount:0};},release(){calls.push({sql:"RELEASE",values:[]});}};
 const pool={connect:async()=>client,query:async()=>({rows:[]})};
 const repos=createNeonBatch178Repositories({pool});
 const result=await repos.audio.recordDubbingSubmission({
  ownerId,projectScopeId:projectId,provider:"elevenlabs",operation:"dubbing.language.retry",
  requestHash:"a".repeat(64),parentRequestHash:"b".repeat(64),retryAttempt:2,
  sourceAssetId:"55555555-5555-4555-8555-555555555555",targetLanguage:"fr",sourceLanguage:"en",
  sourceAudioSeconds:30,quoteId:"quote-1",reservationId:"reservation-1",rateCardVersion:"rate-v1"
 });
 assert.equal(result.created,true);
 assert.equal(result.id,id);
 assert.equal(calls[2].values[4],"dubbing.language.retry");
 assert.equal(calls[2].values[13],"b".repeat(64));
 assert.equal(calls[2].values[14],2);
});

test("prepaid retry submission rejects missing parent lineage or excessive attempts before database access",async()=>{
 const pool=mockPool(),repos=createNeonBatch178Repositories({pool});
 await assert.rejects(()=>repos.audio.recordDubbingSubmission({
  ownerId,projectScopeId:projectId,provider:"elevenlabs",operation:"dubbing.language.retry",
  requestHash:"a".repeat(64),retryAttempt:1,sourceAssetId:"55555555-5555-4555-8555-555555555555",
  targetLanguage:"fr",sourceAudioSeconds:30,quoteId:"quote-1",reservationId:"reservation-1",rateCardVersion:"rate-v1"
 }),error=>error.code==="ELEVENLABS_PREPAID_RETRY_INVALID");
 await assert.rejects(()=>repos.audio.recordDubbingSubmission({
  ownerId,projectScopeId:projectId,provider:"elevenlabs",operation:"dubbing.language.retry",
  requestHash:"a".repeat(64),parentRequestHash:"b".repeat(64),retryAttempt:21,
  sourceAssetId:"55555555-5555-4555-8555-555555555555",targetLanguage:"fr",sourceAudioSeconds:30,
  quoteId:"quote-1",reservationId:"reservation-1",rateCardVersion:"rate-v1"
 }),error=>error.code==="ELEVENLABS_PREPAID_RETRY_INVALID");
 assert.equal(pool.calls.length,0);
});
