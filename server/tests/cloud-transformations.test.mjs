import test from "node:test";
import assert from "node:assert/strict";
import {createCloudTimelineApi} from "../cloud-timeline-api.mjs";

const owner="11111111-1111-4111-8111-111111111111";
const project="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const source="33333333-3333-4333-8333-333333333333";
const reference="44444444-4444-4444-8444-444444444444";
const reference2="55555555-5555-4555-8555-555555555555";
const reference3="66666666-6666-4666-8666-666666666666";
const reference4="77777777-7777-4777-8777-777777777777";
const reference5="88888888-8888-4888-8888-888888888888";
const otherProject="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const otherReference="99999999-9999-4999-8999-999999999999";

function fixture({canWrite=true,readiness={},transformationDispatch=null,sourceProbe=true}={}){
 const state={jobs:[],events:[]};
 const assets=new Map([
  [source,{id:source,ownerId:owner,projectId:project,mediaType:"video/mp4"}],
  [reference,{id:reference,ownerId:owner,projectId:project,mediaType:"image/png"}],
  [reference2,{id:reference2,ownerId:owner,projectId:project,mediaType:"image/png"}],
  [reference3,{id:reference3,ownerId:owner,projectId:project,mediaType:"image/png"}],
  [reference4,{id:reference4,ownerId:owner,projectId:project,mediaType:"image/png"}],
  [reference5,{id:reference5,ownerId:owner,projectId:project,mediaType:"image/png"}],
  [otherReference,{id:otherReference,ownerId:owner,projectId:otherProject,mediaType:"image/png"}]
 ]);
 const service={
  projects:{get:async()=>({id:project,ownerId:owner})},
  assets:{get:async({assetId})=>{const item=assets.get(assetId);if(!item){const e=new Error("missing");e.code="CLOUD_ASSET_NOT_FOUND";throw e;}return item;}},
  timelines:{}
 };
 const fetchImpl=async(url,options={})=>{
  const parsed=new URL(url),method=options.method||"GET",table=parsed.pathname.split("/").pop();
  let result=[];
  if(table==="jobs"){
   if(method==="GET"){
    result=state.jobs.filter(row=>{
     for(const key of ["id","owner_id","idempotency_key","project_id","job_type","status"]){const value=parsed.searchParams.get(key);if(value&&value.startsWith("eq.")&&String(row[key])!==decodeURIComponent(value.slice(3)))return false;}
     return true;
    });
   }else if(method==="POST"){
    const row=JSON.parse(options.body);row.created_at=new Date().toISOString();row.updated_at=row.created_at;state.jobs.push(row);result=[row];
   }else if(method==="PATCH"){
    result=state.jobs.filter(row=>{for(const key of ["id","status"]){const value=parsed.searchParams.get(key);if(value&&value.startsWith("eq.")&&String(row[key])!==decodeURIComponent(value.slice(3)))return false;}if(parsed.searchParams.has("approved_at")&&row.approved_at!==null&&row.approved_at!==undefined)return false;return true;});
    for(const row of result)Object.assign(row,JSON.parse(options.body));
   }
  }else if(table==="job_events"&&method==="POST"){state.events.push(JSON.parse(options.body));result=[];}
  return new Response(JSON.stringify(result),{status:200,headers:{"content-type":"application/json"}});
 };
 const api=createCloudTimelineApi({url:"https://cloud.example.test",serviceRoleKey:"server-only-test-secret",fetchImpl,timelineService:service,authorize:async({action})=>action==="read"||canWrite,transformationReadiness:async()=>readiness,transformationDispatch,runwaySourceResolver:sourceProbe?{resolveMetadata:async({ownerId:actor,projectId:pid,assetId})=>({ownerId:actor,projectId:pid,assetId,mediaType:"video/mp4",durationSeconds:8,sourceWidth:1920,sourceHeight:1080})}:null});
 const body={projectId:project,sourceAssetId:source,operation:"vehicle_replace",prompt:"Replace the vehicle with a graphite electric SUV.",durationSeconds:8,referenceAssetIds:[reference],preservation:["camera_motion","composition"],rightsConfirmed:true,subjectConsentConfirmed:false};
 return{api,state,body,assets};
}

test("cloud transformation drafts persist in project jobs and idempotent retries reuse them",async()=>{
 const f=fixture(),key="cloud-transform-001";
 const first=await f.api.handle({method:"POST",path:"/api/cloud/transformations",ownerId:owner,body:f.body,idempotencyKey:key});
 assert.equal(first.status,201);assert.equal(first.body.plan.status,"draft");assert.equal(f.state.jobs.length,1);assert.equal(f.state.jobs[0].status,"draft");
 const replay=await f.api.handle({method:"POST",path:"/api/cloud/transformations",ownerId:owner,body:f.body,idempotencyKey:key});
 assert.equal(replay.status,200);assert.equal(replay.body.idempotentReplay,true);assert.equal(f.state.jobs.length,1);
 const list=await f.api.handle({method:"GET",path:"/api/cloud/transformations",ownerId:owner,query:{projectId:project}});
 assert.equal(list.status,200);assert.equal(list.body.plans.length,1);
});

test("cloud transformation creation enforces rights, person consent, project assets and editor access",async()=>{
 const f=fixture();
 const noRights=await f.api.handle({method:"POST",path:"/api/cloud/transformations",ownerId:owner,body:{...f.body,rightsConfirmed:false},idempotencyKey:"cloud-transform-002"});
 assert.equal(noRights.body.error.code,"MEDIA_RIGHTS_REQUIRED");
 const noConsent=await f.api.handle({method:"POST",path:"/api/cloud/transformations",ownerId:owner,body:{...f.body,operation:"person_replace"},idempotencyKey:"cloud-transform-003"});
 assert.equal(noConsent.body.error.code,"SUBJECT_CONSENT_REQUIRED");
 f.assets.set(reference,{id:reference,ownerId:owner,projectId:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",mediaType:"image/png"});
 const wrongProject=await f.api.handle({method:"POST",path:"/api/cloud/transformations",ownerId:owner,body:f.body,idempotencyKey:"cloud-transform-004"});
 assert.equal(wrongProject.body.error.code,"REFERENCE_ASSET_INVALID");
 const viewer=fixture({canWrite:false});
 const denied=await viewer.api.handle({method:"POST",path:"/api/cloud/transformations",ownerId:owner,body:viewer.body,idempotencyKey:"cloud-transform-005"});
 assert.equal(denied.status,404);
});

test("cloud approval remains blocked until all transformation execution readiness gates pass",async()=>{
 const f=fixture();
 const created=await f.api.handle({method:"POST",path:"/api/cloud/transformations",ownerId:owner,body:f.body,idempotencyKey:"cloud-transform-006"});
 const id=created.body.plan.id;
 const bad=await f.api.handle({method:"POST",path:"/api/cloud/transformations/"+id+"/approve",ownerId:owner,body:{estimatedCostMicros:100,approvedBudgetMicros:99,currency:"USD",adapterId:"video",capability:"video.transform"}});
 assert.equal(bad.body.error.code,"TRANSFORMATION_BUDGET_INVALID");
 const approved=await f.api.handle({method:"POST",path:"/api/cloud/transformations/"+id+"/approve",ownerId:owner,body:{estimatedCostMicros:100,approvedBudgetMicros:150,currency:"USD",adapterId:"runway:aleph2",capability:"video-to-video"}});
 assert.equal(approved.status,200);assert.equal(approved.body.plan.status,"approved");assert.ok(approved.body.plan.approval.id);
 const submit=await f.api.handle({method:"POST",path:"/api/cloud/transformations/"+id+"/submit",ownerId:owner,body:{}});
 assert.equal(submit.status,409);assert.equal(submit.body.error.code,"TRANSFORMATION_READINESS_BLOCKED");
 assert.equal(f.state.jobs[0].status,"awaiting_approval");assert.equal(f.state.events.length,2);
});

test("transformation readiness endpoint is project-scoped and fails closed by default",async()=>{
 const f=fixture();
 const result=await f.api.handle({method:"GET",path:"/api/cloud/transformations/readiness",ownerId:owner,query:{projectId:project}});
 assert.equal(result.status,200);
 assert.equal(result.body.readiness.status,"blocked");
 assert.equal(result.body.readiness.canSubmit,false);
 assert.equal(result.body.readiness.missing.length,8);
 const invalid=await f.api.handle({method:"GET",path:"/api/cloud/transformations/readiness",ownerId:owner,query:{projectId:"not-a-project"}});
 assert.equal(invalid.status,400);
});

test("transformation readiness endpoint reports ready only when all release evidence is true",async()=>{
 const readiness={adapterVerified:true,workerAvailable:true,privateStorageVerified:true,durableCheckpointsAvailable:true,costPolicyVerified:true,consentVerifierAvailable:true,visualQaAvailable:true,cloudSchemaApplied:true};
 const f=fixture({readiness});
 const result=await f.api.handle({method:"GET",path:"/api/cloud/transformations/readiness",ownerId:owner,query:{projectId:project}});
 assert.equal(result.status,200);
 assert.equal(result.body.readiness.status,"ready");
 assert.equal(result.body.readiness.canSubmit,true);
});


test("cloud transformation submits one private source-probed job through the approved durable queue",async()=>{
 const readiness={adapterVerified:true,workerAvailable:true,privateStorageVerified:true,durableCheckpointsAvailable:true,costPolicyVerified:true,consentVerifierAvailable:true,visualQaAvailable:true,cloudSchemaApplied:true};
 const calls=[];
 const dispatch=async input=>{calls.push(input);return {status:202,body:{videoApprovalId:"55555555-5555-4555-8555-555555555555",provider:"runway",model:"aleph2",jobs:[{jobId:"66666666-6666-4666-8666-666666666666",shotIndex:0,status:"queued"}],providerRequestsSubmitted:false}};};
 const f=fixture({readiness,transformationDispatch:dispatch});
 const created=await f.api.handle({method:"POST",path:"/api/cloud/transformations",ownerId:owner,body:f.body,idempotencyKey:"cloud-transform-007"});
 const id=created.body.plan.id;
 await f.api.handle({method:"POST",path:"/api/cloud/transformations/"+id+"/approve",ownerId:owner,body:{estimatedCostMicros:100,approvedBudgetMicros:150,currency:"USD",adapterId:"runway:aleph2",capability:"video-to-video"}});
 const submitted=await f.api.handle({method:"POST",path:"/api/cloud/transformations/"+id+"/submit",ownerId:owner,body:{}});
 assert.equal(submitted.status,202);
 assert.equal(submitted.body.plan.status,"queued");
 assert.equal(submitted.body.plan.execution.videoApprovalId,"55555555-5555-4555-8555-555555555555");
 assert.deepEqual(submitted.body.plan.execution.jobIds,["66666666-6666-4666-8666-666666666666"]);
 assert.equal(calls.length,1);
 assert.equal(calls[0].ownerId,owner);
 assert.equal(calls[0].sourceMetadata.durationSeconds,8);
 assert.equal(f.state.jobs[0].status,"queued");
 assert.equal(f.state.events.at(-1).event_type,"transformation.submitted");
 const replay=await f.api.handle({method:"POST",path:"/api/cloud/transformations/"+id+"/submit",ownerId:owner,body:{}});
 assert.equal(replay.status,200);
 assert.equal(replay.body.idempotentReplay,true);
 assert.equal(calls.length,1);
});

test("cloud transformation submission fails closed when private source probing or queue receipt is missing",async()=>{
 const readiness={adapterVerified:true,workerAvailable:true,privateStorageVerified:true,durableCheckpointsAvailable:true,costPolicyVerified:true,consentVerifierAvailable:true,visualQaAvailable:true,cloudSchemaApplied:true};
 const noProbe=fixture({readiness,sourceProbe:false,transformationDispatch:async()=>({status:202,body:{}})});
 const created=await noProbe.api.handle({method:"POST",path:"/api/cloud/transformations",ownerId:owner,body:noProbe.body,idempotencyKey:"cloud-transform-008"});
 await noProbe.api.handle({method:"POST",path:"/api/cloud/transformations/"+created.body.plan.id+"/approve",ownerId:owner,body:{estimatedCostMicros:100,approvedBudgetMicros:150,currency:"USD",adapterId:"runway:aleph2",capability:"video-to-video"}});
 const blocked=await noProbe.api.handle({method:"POST",path:"/api/cloud/transformations/"+created.body.plan.id+"/submit",ownerId:owner,body:{}});
 assert.equal(blocked.status,503);
 assert.equal(blocked.body.error.code,"TRANSFORMATION_SOURCE_PROBE_UNAVAILABLE");
});


test("cloud transformation drafts accept up to five private project-scoped timestamped keyframes",async()=>{
 const f=fixture();
 const keyframes=[
  {assetId:reference,at:0},{assetId:reference2,at:0.2},{assetId:reference3,at:0.45},
  {assetId:reference4,at:0.7},{assetId:reference5,at:1}
 ];
 const created=await f.api.handle({method:"POST",path:"/api/cloud/transformations",ownerId:owner,body:{...f.body,referenceAssetIds:[],keyframes},idempotencyKey:"cloud-transform-keyframes"});
 assert.equal(created.status,201);
 assert.deepEqual(created.body.plan.keyframes,keyframes);
});

test("cloud transformation keyframes reject mixed references, invalid order, more than five and cross-project images",async()=>{
 const mixed=fixture();
 const mixedResult=await mixed.api.handle({method:"POST",path:"/api/cloud/transformations",ownerId:owner,body:{...mixed.body,referenceAssetIds:[reference],keyframes:[{assetId:reference,at:0}]},idempotencyKey:"cloud-transform-keyframe-mixed"});
 assert.equal(mixedResult.status,400);
 assert.equal(mixedResult.body.error.code,"TRANSFORMATION_KEYFRAME_INVALID");
 const order=fixture();
 const orderResult=await order.api.handle({method:"POST",path:"/api/cloud/transformations",ownerId:owner,body:{...order.body,referenceAssetIds:[],keyframes:[{assetId:reference,at:0.5},{assetId:reference2,at:0.4}]},idempotencyKey:"cloud-transform-keyframe-order"});
 assert.equal(orderResult.status,400);
 const limit=fixture();
 const limitResult=await limit.api.handle({method:"POST",path:"/api/cloud/transformations",ownerId:owner,body:{...limit.body,referenceAssetIds:[],keyframes:Array.from({length:6},(_,index)=>({assetId:[reference,reference2,reference3,reference4,reference5,reference][index],at:index/5}))},idempotencyKey:"cloud-transform-keyframe-limit"});
 assert.equal(limitResult.status,400);
 const scope=fixture();
 const scopeResult=await scope.api.handle({method:"POST",path:"/api/cloud/transformations",ownerId:owner,body:{...scope.body,referenceAssetIds:[],keyframes:[{assetId:otherReference,at:0}]},idempotencyKey:"cloud-transform-keyframe-scope"});
 assert.equal(scopeResult.status,422);
 assert.equal(scopeResult.body.error.code,"TRANSFORMATION_KEYFRAME_ASSET_INVALID");
});
