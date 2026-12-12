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
  audio_owner_policy:true,localization_owner_policy:true,vectors_owner_policy:true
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
