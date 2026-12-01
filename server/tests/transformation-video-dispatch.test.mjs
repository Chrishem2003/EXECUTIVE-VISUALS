import test from "node:test";
import assert from "node:assert/strict";
import {buildAleph2TransformationShots,createTransformationVideoDispatch} from "../transformation-video-dispatch.mjs";

const owner="11111111-1111-4111-8111-111111111111";
const project="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const planId="22222222-2222-4222-8222-222222222222";
const source="33333333-3333-4333-8333-333333333333";
const reference="44444444-4444-4444-8444-444444444444";
const now=()=>new Date("2026-12-01T12:00:00.000Z");
const providerCatalog={providers:[{
 provider:"runway",status:"ready",capabilities:["video.generate"],
 availableModels:[{id:"aleph2",available:true,executionVerified:true,minDurationSeconds:2,maxDurationSeconds:30,
  aspectRatios:["16:9","9:16","1:1","4:3","3:4","21:9"],resolutions:["provider_default"]}]
}]};
const pricingCatalog={records:[{
 provider:"runway",model:"aleph2",currency:"USD",sourceUrl:"https://pricing.example.test/runway/aleph2",
 observedAt:"2026-12-01T00:00:00.000Z",expiresAt:"2026-12-02T00:00:00.000Z",
 ratesPerSecond:{provider_default:0.1}
}]};
const sourceMetadata={ownerId:owner,projectId:project,assetId:source,mediaType:"video/mp4",durationSeconds:8,sourceWidth:1920,sourceHeight:1080};
function makePlan(overrides={}){
 return {
  id:planId,ownerId:owner,projectId:project,status:"approved",
  sourceAssetId:source,operation:"relight",prompt:"Add a soft warm key light from camera left while preserving skin texture.",
  durationSeconds:8,referenceAssetIds:[],preservation:["camera_motion","composition"],
  rightsConfirmed:true,subjectConsentConfirmed:false,
  approval:{id:"55555555-5555-4555-8555-555555555555",estimatedCostMicros:800000,approvedBudgetMicros:1000000,currency:"USD",adapterId:"runway:aleph2",capability:"video-to-video"},
  ...overrides
 };
}
function dbFixture(existing=null){
 const state={existing,inserts:[],queries:[]};
 const db={prepare(sql){return{
  get(...args){state.queries.push({sql,args});return state.existing;},
  run(...args){
   state.inserts.push({sql,args});
   state.existing={id:args[0],owner_id:args[1],project_id:args[2],idempotency_key:args[3],request_hash:args[4],snapshot_json:args[5],currency:args[6],quoted_amount_micros:args[7],budget_ceiling_micros:args[8],status:"approved_pending_submission"};
   return {changes:1};
  }
 };}};
 return {db,state};
}

test("Aleph 2.0 compiler creates a source-scoped edit request and keeps operation and prompt constraints",()=>{
 const result=buildAleph2TransformationShots({plan:makePlan(),sourceMetadata,providerCatalog});
 assert.equal(result.preflightShots[0].operation,"edit");
 assert.equal(result.dispatchShots[0].operation,"video-to-video");
 assert.equal(result.dispatchShots[0].sourceVideoAssetId,source);
 assert.equal(result.dispatchShots[0].durationSeconds,8);
 assert.equal(result.dispatchShots[0].aspectRatio,"16:9");
 assert.match(result.dispatchShots[0].prompt,/Relight the scene/);
 assert.match(result.dispatchShots[0].prompt,/preserve the original camera motion/);
 assert.equal(result.dispatchShots[0].rightsConfirmed,true);
});

test("Aleph 2.0 compiler maps portrait source ratio and permits one timestamped first-frame guide",()=>{
 const result=buildAleph2TransformationShots({
  plan:makePlan({referenceAssetIds:[reference]}),
  sourceMetadata:{...sourceMetadata,sourceWidth:720,sourceHeight:1280},
  providerCatalog
 });
 assert.equal(result.dispatchShots[0].aspectRatio,"9:16");
 assert.deepEqual(result.dispatchShots[0].keyframes,[{assetId:reference,at:0}]);
});

test("Aleph 2.0 compiler rejects scope mismatch, unprobed duration, unsupported references and unsupported adapter",()=>{
 assert.throws(()=>buildAleph2TransformationShots({plan:makePlan(),sourceMetadata:{...sourceMetadata,ownerId:project},providerCatalog}),e=>e.code==="TRANSFORMATION_SOURCE_SCOPE_INVALID");
 assert.throws(()=>buildAleph2TransformationShots({plan:makePlan({durationSeconds:7}),sourceMetadata,providerCatalog}),e=>e.code==="TRANSFORMATION_SOURCE_DURATION_MISMATCH");
 assert.throws(()=>buildAleph2TransformationShots({plan:makePlan({referenceAssetIds:[reference,reference]}),sourceMetadata,providerCatalog}),e=>e.code==="TRANSFORMATION_KEYFRAME_TIMESTAMPS_REQUIRED");
 assert.throws(()=>buildAleph2TransformationShots({plan:makePlan({approval:{...makePlan().approval,adapterId:"unverified"}}),sourceMetadata,providerCatalog}),e=>e.code==="TRANSFORMATION_ADAPTER_MISMATCH");
 assert.throws(()=>buildAleph2TransformationShots({plan:makePlan({operation:"person_replace"}),sourceMetadata,providerCatalog}),e=>e.code==="TRANSFORMATION_SUBJECT_CONSENT_REQUIRED");
});

test("approved transformation is re-quoted and submitted only through the durable queue",async()=>{
 const {db,state}=dbFixture();
 const submitted=[],audits=[];
 const dispatch=createTransformationVideoDispatch({
  db,getSubmitDispatch:()=>({submit:async input=>{submitted.push(input);return {status:202,body:{jobs:[{jobId:"66666666-6666-4666-8666-666666666666",shotIndex:0,status:"queued"}],providerRequestsSubmitted:false}};}}),
  getProviderCatalog:()=>providerCatalog,getPricingCatalog:()=>pricingCatalog,audit:(...args)=>audits.push(args),now
 });
 const result=await dispatch.submit({ownerId:owner,projectId:project,plan:makePlan(),sourceMetadata});
 assert.equal(result.status,202);
 assert.equal(result.body.provider,"runway");
 assert.equal(result.body.model,"aleph2");
 assert.equal(result.body.providerRequestsSubmitted,false);
 assert.equal(result.body.jobs.length,1);
 assert.equal(submitted.length,1);
 assert.equal(state.inserts.length,1);
 assert.equal(state.inserts[0].args[1],owner);
 assert.equal(state.inserts[0].args[2],project);
 assert.match(state.inserts[0].args[3],/^transformation-/);
 assert.equal(audits.length,1);
});

test("transformation submission refuses stale prices, missing queue release and unverified provider settings",async()=>{
 const {db,state}=dbFixture();
 let calls=0;
 const dispatch=createTransformationVideoDispatch({
  db,getSubmitDispatch:()=>null,getProviderCatalog:()=>providerCatalog,
  getPricingCatalog:()=>({...pricingCatalog,records:pricingCatalog.records.map(item=>({...item,ratesPerSecond:{provider_default:0.11}}))}),now
 });
 const stale=await dispatch.submit({ownerId:owner,projectId:project,plan:makePlan(),sourceMetadata});
 assert.equal(stale.status,409);
 assert.equal(stale.body.error.code,"TRANSFORMATION_QUOTE_STALE");
 assert.equal(state.inserts.length,0);
 const noQueue=createTransformationVideoDispatch({
  db,getSubmitDispatch:()=>null,getProviderCatalog:()=>providerCatalog,getPricingCatalog:()=>pricingCatalog,now
 });
 const disabled=await noQueue.submit({ownerId:owner,projectId:project,plan:makePlan(),sourceMetadata});
 assert.equal(disabled.status,503);
 assert.equal(disabled.body.error.code,"VIDEO_GENERATION_DISPATCH_DISABLED");
 assert.equal(state.inserts.length,0);
 const noProvider=createTransformationVideoDispatch({
  db,getSubmitDispatch:()=>({submit:async()=>{calls++;return {status:202,body:{}};}}),
  getProviderCatalog:()=>({providers:[]}),getPricingCatalog:()=>pricingCatalog,now
 });
 const blocked=await noProvider.submit({ownerId:owner,projectId:project,plan:makePlan(),sourceMetadata});
 assert.equal(blocked.status,503);
 assert.equal(blocked.body.error.code,"TRANSFORMATION_PROVIDER_NOT_READY");
 assert.equal(calls,0);
});

test("transformation dispatch reuses the same immutable video approval on idempotent retry",async()=>{
 const {db,state}=dbFixture();
 const submitted=[];
 const dispatch=createTransformationVideoDispatch({
  db,getSubmitDispatch:()=>({submit:async input=>{submitted.push(input);return {status:202,body:{jobs:[{jobId:"66666666-6666-4666-8666-666666666666",shotIndex:0,status:"queued"}]}};}}),
  getProviderCatalog:()=>providerCatalog,getPricingCatalog:()=>pricingCatalog,now
 });
 const first=await dispatch.submit({ownerId:owner,projectId:project,plan:makePlan(),sourceMetadata});
 const second=await dispatch.submit({ownerId:owner,projectId:project,plan:makePlan(),sourceMetadata});
 assert.equal(first.status,202);
 assert.equal(second.status,202);
 assert.equal(state.inserts.length,1);
 assert.equal(submitted.length,2);
 assert.equal(submitted[0].approvalId,submitted[1].approvalId);
 assert.equal(second.body.videoApprovalId,first.body.videoApprovalId);
});


test("Aleph 2.0 compiler preserves up to five explicit keyframe timestamps",()=>{
 const keyframes=[
  {assetId:reference,at:0},{assetId:reference,at:0.2},{assetId:reference,at:0.45},
  {assetId:reference,at:0.7},{assetId:reference,at:1}
 ];
 const result=buildAleph2TransformationShots({plan:makePlan({keyframes}),sourceMetadata,providerCatalog});
 assert.deepEqual(result.dispatchShots[0].keyframes,keyframes.map(item=>({assetId:item.assetId,at:item.at*sourceMetadata.durationSeconds})));
 assert.throws(()=>buildAleph2TransformationShots({plan:makePlan({keyframes:[...keyframes,{assetId:reference,at:1}]}),sourceMetadata,providerCatalog}),e=>e.code==="TRANSFORMATION_KEYFRAME_LIMIT");
 assert.throws(()=>buildAleph2TransformationShots({plan:makePlan({keyframes:[{assetId:reference,at:0.5},{assetId:reference,at:0.4}]}),sourceMetadata,providerCatalog}),e=>e.code==="TRANSFORMATION_KEYFRAME_INVALID");
});
