import test from "node:test";
import assert from "node:assert/strict";
import { createLocalizationWorkflow } from "../localization-workflow.mjs";

const ownerId="22222222-2222-4222-8222-222222222222";
const projectId="33333333-3333-4333-8333-333333333333";
const targetLocale="fr-FR";
const names=["transcribe","translate","glossary_review","dub","subtitle_timing","graphics_localize","human_review","export"];

function fixture(){
 const row={ownerId,projectId,targetLocale,sourceAssetId:"44444444-4444-4444-8444-444444444444",
  sourceLocale:"en-US",glossaryVersion:"g1",voiceConsentRef:"55555555-5555-4555-8555-555555555555",
  stages:names.map((name,index)=>({name,status:index<6?"completed":index===6?"awaiting_review":"queued"})),stageOutputs:{}};
 const calls=[];
 const repository={
  async getProject(){return {id:projectId,ownerId};},
  async createLocale(){return row;},
  async getLocale(){return row;},
  async claimStage({stage}){const item=row.stages.find(x=>x.name===stage);if(item.status!=="queued")return {claimed:false};item.status="running";return {claimed:true,token:"lease-1"};},
  async finishStage({stage,reviewerId,result}){const item=row.stages.find(x=>x.name===stage);item.status="completed";if(reviewerId)item.reviewerId=reviewerId;row.stageOutputs[stage]=result;return row;},
  async failStage(){throw new Error("Unexpected stage failure");},
  async requeueFailedStages(){return row;}
 };
 return {row,calls,repository};
}

test("localization export cannot run before the pending human review is approved",async()=>{
 const {row,repository}=fixture();let exports=0;
 const handlers=Object.fromEntries(names.filter(name=>name!=="human_review").map(name=>[name,async()=>{if(name==="export")exports++;return {ok:true,stage:name};}]));
 const workflow=createLocalizationWorkflow({repository,stages:handlers,authorizeProject:async()=>true});
 const blocked=await workflow.runNext({ownerId,projectId,locale:targetLocale,workerId:"worker-1"});
 assert.equal(blocked.status,"awaiting_review");
 assert.equal(exports,0);
 assert.equal(row.stages.at(-1).status,"queued");
 await workflow.approveLocale({ownerId,projectId,locale:targetLocale,reviewerId:ownerId,approval:true});
 const completed=await workflow.runNext({ownerId,projectId,locale:targetLocale,workerId:"worker-1"});
 assert.equal(completed.status,"stage_completed");
 assert.equal(completed.stage,"export");
 assert.equal(exports,1);
});

test("localization workflow does not skip an earlier running stage to execute a later queued stage",async()=>{
 const {row,repository}=fixture();
 row.stages[2].status="running";
 row.stages[6].status="awaiting_review";
 let exports=0;
 const handlers=Object.fromEntries(names.filter(name=>name!=="human_review").map(name=>[name,async()=>{if(name==="export")exports++;return {ok:true};}]));
 const workflow=createLocalizationWorkflow({repository,stages:handlers,authorizeProject:async()=>true});
 const result=await workflow.runNext({ownerId,projectId,locale:targetLocale,workerId:"worker-1"});
 assert.equal(result.status,"already_claimed");
 assert.equal(result.stage,"glossary_review");
 assert.equal(exports,0);
});
