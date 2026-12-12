import test from "node:test";
import assert from "node:assert/strict";
import {createNeonTransformationApi} from "../neon-transformation-api.mjs";

const owner="123e4567-e89b-42d3-a456-426614174000";
const project="223e4567-e89b-42d3-a456-426614174000";
const source="323e4567-e89b-42d3-a456-426614174000";
const planId="423e4567-e89b-42d3-a456-426614174000";
const ref="523e4567-e89b-42d3-a456-426614174000";
const body={projectId:project,sourceAssetId:source,operation:"object_replace",prompt:"Replace the red car with a blue electric car",
 durationSeconds:5,referenceAssetIds:[ref],preservation:["camera_motion","timing"],rightsConfirmed:true};
function fixture(overrides={}){
 const calls=[];
 const plan={id:planId,ownerId:owner,projectId:project,sourceAssetId:source,operation:body.operation,prompt:body.prompt,
  durationSeconds:5,referenceAssetIds:[ref],preservation:["camera_motion","timing"],status:"draft"};
 const repository={
  createPlan:async input=>{calls.push(["create",input]);return{planId,replayed:false};},
  get:async()=>plan,list:async()=>[plan],
  approvePlan:async input=>{calls.push(["approve",input]);Object.assign(plan,{status:"approved",approval:{id:"approval-001",...input}});return plan;}
 };
 const api=createNeonTransformationApi({
  repository,authorizeProjectWrite:async()=>true,authorizeProjectRead:async()=>true,
  resolveAsset:async({assetId})=>({id:assetId,projectId:project,mediaType:assetId===source?"video/mp4":"image/png"}),
  ...overrides
 });
 return {api,calls,plan};
}

test("creates a durable owner-scoped transformation draft with a canonical request hash",async()=>{
 const {api,calls}=fixture();
 const result=await api.create({ownerId:owner,body,idempotencyKey:"transform-001"});
 assert.equal(result.plan.id,planId);
 assert.equal(calls[0][0],"create");
 assert.match(calls[0][1].requestHash,/^[a-f0-9]{64}$/);
 assert.equal(calls[0][1].ownerId,owner);
 assert.equal(calls[0][1].idempotencyKey,"transform-001");
});

test("rejects project access failures before reading or writing private assets",async()=>{
 let assetReads=0;const {api}=fixture({authorizeProjectWrite:async()=>false,resolveAsset:async()=>{assetReads++;return null;}});
 await assert.rejects(()=>api.create({ownerId:owner,body,idempotencyKey:"transform-001"}),{code:"TRANSFORMATION_NOT_FOUND"});
 assert.equal(assetReads,0);
});

test("rejects source and reference assets outside their required media type",async()=>{
 const {api}=fixture({resolveAsset:async({assetId})=>({id:assetId,projectId:project,mediaType:"image/png"})});
 await assert.rejects(()=>api.create({ownerId:owner,body,idempotencyKey:"transform-001"}),{code:"SOURCE_VIDEO_INVALID"});
 const {api:api2}=fixture({resolveAsset:async({assetId})=>({id:assetId,projectId:project,mediaType:assetId===source?"video/mp4":"video/mp4"})});
 await assert.rejects(()=>api2.create({ownerId:owner,body,idempotencyKey:"transform-001"}),{code:"REFERENCE_ASSET_INVALID"});
});

test("requires explicit rights and subject consent for person replacement",async()=>{
 const {api}=fixture();
 await assert.rejects(()=>api.create({ownerId:owner,body:{...body,rightsConfirmed:false},idempotencyKey:"transform-001"}),{code:"MEDIA_RIGHTS_REQUIRED"});
 await assert.rejects(()=>api.create({ownerId:owner,body:{...body,operation:"person_replace",subjectConsentConfirmed:false},idempotencyKey:"transform-001"}),{code:"SUBJECT_CONSENT_REQUIRED"});
});

test("approves only an owner-accessible draft with a budget covering the estimate",async()=>{
 const {api,calls}=fixture();
 const result=await api.approve({ownerId:owner,planId,body:{estimatedCostMicros:100,approvedBudgetMicros:120,currency:"USD",adapterId:"runway:aleph2",capability:"video-to-video"}});
 assert.equal(result.status,"approved");
 assert.equal(calls[0][0],"approve");
 const {api:budgetApi}=fixture();
 await assert.rejects(()=>budgetApi.approve({ownerId:owner,planId,body:{estimatedCostMicros:121,approvedBudgetMicros:120,currency:"USD",adapterId:"runway:aleph2",capability:"video-to-video"}}),{code:"TRANSFORMATION_BUDGET_INVALID"});
});

test("does not disclose plans to another owner or project reader",async()=>{
 const {api}=fixture({repository:{get:async()=>null,createPlan:async()=>({}),approvePlan:async()=>({}),list:async()=>[]}});
 await assert.rejects(()=>api.get({ownerId:owner,planId}),{code:"TRANSFORMATION_NOT_FOUND"});
});

test("lists only plans for the authorized owner and project",async()=>{
 const {api,calls}=fixture();
 const result=await api.list({ownerId:owner,projectId:project});
 assert.equal(result.length,1);
});

test("creates timestamped image keyframes in absolute source seconds",async()=>{
 const {api,calls}=fixture();
 const keyframes=[
  {assetId:"623e4567-e89b-42d3-a456-426614174000",at:1.5},
  {assetId:"723e4567-e89b-42d3-a456-426614174000",at:4}
 ];
 await api.create({ownerId:owner,body:{...body,durationSeconds:2,referenceAssetIds:[],keyframes},idempotencyKey:"transform-keyframes-001"});
 assert.deepEqual(calls[0][1].keyframes,keyframes);
});
test("rejects keyframes outside the provider source limit or with non-increasing timestamps",async()=>{
 const {api}=fixture();
 await assert.rejects(()=>api.create({ownerId:owner,body:{...body,referenceAssetIds:[],keyframes:[{assetId:"623e4567-e89b-42d3-a456-426614174000",at:31}]},idempotencyKey:"transform-keyframes-002"}),{code:"TRANSFORMATION_KEYFRAME_INVALID"});
 await assert.rejects(()=>api.create({ownerId:owner,body:{...body,referenceAssetIds:[],keyframes:[{assetId:"623e4567-e89b-42d3-a456-426614174000",at:3},{assetId:"723e4567-e89b-42d3-a456-426614174000",at:2}]},idempotencyKey:"transform-keyframes-003"}),{code:"TRANSFORMATION_KEYFRAME_INVALID"});
});
