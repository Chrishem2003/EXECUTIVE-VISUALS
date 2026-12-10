import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createNeonVideoTransformationRepository} from "../neon-video-transformation-repository.mjs";

const owner="123e4567-e89b-42d3-a456-426614174000";
const project="223e4567-e89b-42d3-a456-426614174000";
const source="323e4567-e89b-42d3-a456-426614174000";
const plan="423e4567-e89b-42d3-a456-426614174000";
const job="523e4567-e89b-42d3-a456-426614174000";
const lease="623e4567-e89b-42d3-a456-426614174000";
const task="723e4567-e89b-42d3-a456-426614174000";
const output="823e4567-e89b-42d3-a456-426614174000";
const hash="a".repeat(64);
const worker={jobId:job,workerId:"worker-a",leaseToken:lease};
const approved={id:plan,ownerId:owner,projectId:project,sourceAssetId:source,operation:"object_replace",
 prompt:"Replace the red car with a blue car",durationSeconds:5,referenceAssetIds:[],preservation:["timing","camera_motion"],
 status:"approved",requestHash:hash,approval:{id:"approval-1",approvedAt:"2026-12-01T00:00:00Z",
 estimatedCostMicros:100,approvedBudgetMicros:200,currency:"USD",adapterId:"adapter-a",capability:"object_replace"}};

test("creates tenant-scoped transformation plans using immutable request hashes and idempotency",async()=>{
 let call;
 const repository=createNeonVideoTransformationRepository({pool:{query:async(sql,values)=>{call={sql,values};return{rows:[{plan_id:plan,replayed:false}]};}}});
 assert.deepEqual(await repository.createPlan({id:plan,ownerId:owner,projectId:project,sourceAssetId:source,
  operation:"object_replace",prompt:"Replace the red car with a blue car",durationSeconds:5,
  referenceAssetIds:[],preservation:["timing"],rightsConfirmed:true,requestHash:hash,idempotencyKey:"transform-001"}),
 {planId:plan,replayed:false});
 assert.match(call.sql,/create_video_transformation_plan_v2/);
 assert.equal(call.values[0],plan);assert.equal(call.values[1],owner);assert.equal(call.values[12],hash);
});

test("rejects malformed plan identity, hash, duration and reference lists before database access",async()=>{
 let calls=0;const repository=createNeonVideoTransformationRepository({pool:{query:async()=>{calls++;return{rows:[]};}}});
 const base={id:plan,ownerId:owner,projectId:project,sourceAssetId:source,operation:"object_replace",
  prompt:"Replace the red car with a blue car",durationSeconds:5,rightsConfirmed:true,requestHash:hash,idempotencyKey:"transform-001"};
 await assert.rejects(repository.createPlan({...base,id:"bad"}),/UUID/);
 await assert.rejects(repository.createPlan({...base,requestHash:"bad"}),/SHA-256/);
 await assert.rejects(repository.createPlan({...base,durationSeconds:0}),/duration/);
 await assert.rejects(repository.createPlan({...base,referenceAssetIds:[source,source,source,source,source]}),/four unique UUIDs/);
 await assert.rejects(repository.createPlan({...base,referenceAssetIds:[source,source]}),/unique UUIDs/);
 await assert.rejects(repository.createPlan({...base,preservation:["timing","timing"]}),/duplicated/);
 assert.equal(calls,0);
});

test("approval requires a bounded estimate, covering budget and valid currency",async()=>{
 let call;const repository=createNeonVideoTransformationRepository({pool:{query:async(sql,values)=>{call={sql,values};return{rows:[{plan:approved}]};}}});
 assert.equal((await repository.approvePlan({planId:plan,ownerId:owner,estimatedCostMicros:100,approvedBudgetMicros:200,currency:"USD",adapterId:"adapter-a",capability:"object_replace"})).status,"approved");
 assert.match(call.sql,/approve_video_transformation_plan_v1/);
 await assert.rejects(repository.approvePlan({planId:plan,ownerId:owner,estimatedCostMicros:201,approvedBudgetMicros:200,currency:"USD",adapterId:"adapter-a",capability:"object_replace"}),/covering budget/);
});

test("plan reads require exact owner and project scope",async()=>{
 let values;const repository=createNeonVideoTransformationRepository({pool:{query:async(_sql,args)=>{values=args;return{rows:[{plan:approved}]};}}});
 assert.deepEqual(await repository.get(plan,{ownerId:owner,projectId:project}),approved);
 assert.deepEqual(values,[plan,owner,project]);
 const hidden=createNeonVideoTransformationRepository({pool:{query:async()=>({rows:[{plan:null}]})}});
 assert.equal(await hidden.get(plan,{ownerId:owner,projectId:project}),null);
});

test("reserves one durable task against the active job lease and replays its persisted state",async()=>{
 const calls=[];const repository=createNeonVideoTransformationRepository({pool:{query:async(sql,values)=>{
  calls.push({sql,values});
  if(sql.includes("reserve_video_transformation_task_v1"))return{rows:[{task_id:task,state:"reserved",provider_task_id:null,output_asset_id:null}]};
  return{rows:[{task:{id:task,jobId:job,ownerId:owner,projectId:project,state:"reserved"}}]};
 }}});
 const receipt=await repository.tasks.reserveSubmission({planId:plan,ownerId:owner,projectId:project,requestHash:hash,lease:worker});
 assert.deepEqual(receipt,{id:task,state:"reserved",providerTaskId:null,outputAssetId:null,providerSubmittedAt:null,actualCostMicros:null,currency:null,costEvidenceId:null,qaEvidenceId:null,provider:null,model:null});
 assert.match(calls[0].sql,/reserve_video_transformation_task_v1/);assert.match(calls[1].sql,/get_video_transformation_task_v1/);
 assert.deepEqual(calls[0].values,[job,"worker-a",lease,plan,owner,project,hash]);
});

test("task transitions use the exact lease and compare-and-set state",async()=>{
 const calls=[];const repository=createNeonVideoTransformationRepository({pool:{query:async(sql,values)=>{
  calls.push({sql,values});
  if(sql.includes("reserve_video_transformation_task_v1"))return{rows:[{task_id:task,state:"reserved",provider_task_id:null,output_asset_id:null}]};
  if(sql.includes("get_video_transformation_task_v1"))return{rows:[{task:{id:task,jobId:job,ownerId:owner,projectId:project,state:"reserved"}}]};
  return{rows:[{changed:true}]};
 }}});
 await repository.tasks.reserveSubmission({planId:plan,ownerId:owner,projectId:project,requestHash:hash,lease:worker});
 assert.equal(await repository.tasks.markSubmitting(task,worker),true);
 assert.match(calls[3].sql,/transition_video_transformation_task_v1/);
 assert.deepEqual(calls[3].values.slice(0,6),[task,job,"worker-a",lease,"reserved","submitting"]);
});

test("persists the exact provider submission timestamp under the active lease",async()=>{
 const calls=[];let state="reserved";
 const repository=createNeonVideoTransformationRepository({pool:{query:async(sql,values)=>{
  calls.push({sql,values});
  if(sql.includes("reserve_video_transformation_task_v1"))return{rows:[{task_id:task,state:"reserved",provider_task_id:null,output_asset_id:null}]};
  if(sql.includes("get_video_transformation_task_v1"))return{rows:[{task:{id:task,jobId:job,ownerId:owner,projectId:project,state,providerSubmittedAt:null}}]};
  if(sql.includes("transition_video_transformation_task_v1")){state=values[5];return{rows:[{changed:true}]};}
  return{rows:[]};
 }}});
 await repository.tasks.reserveSubmission({planId:plan,ownerId:owner,projectId:project,requestHash:hash,lease:worker});
 assert.equal(await repository.tasks.markSubmitting(task,worker),true);
 const submittedAt=new Date().toISOString();
 assert.equal(await repository.tasks.markSubmitted(task,{providerTaskId:"runway-task-1",provider:"runway",model:"aleph2",providerSubmittedAt:submittedAt},worker),true);
 const call=calls.at(-1);
 assert.match(call.sql,/transition_video_transformation_task_v1/);
 assert.equal(call.values[5],"submitted");
 assert.equal(call.values[11],submittedAt);
 await assert.rejects(repository.tasks.markSubmitted(task,{providerTaskId:"runway-task-2",provider:"runway",model:"aleph2",providerSubmittedAt:"invalid"},worker),
  {code:"VIDEO_TRANSFORM_SUBMISSION_TIMESTAMP_INVALID"});
});

test("provider submission uncertainty is persisted instead of resubmitted",async()=>{
 const calls=[];const repository=createNeonVideoTransformationRepository({pool:{query:async(sql,values)=>{
  calls.push({sql,values});
  if(sql.includes("reserve_video_transformation_task_v1"))return{rows:[{task_id:task,state:"reserved",provider_task_id:null,output_asset_id:null}]};
  if(sql.includes("get_video_transformation_task_v1")){
   const reads=calls.filter(item=>item.sql.includes("get_video_transformation_task_v1")).length;
   return{rows:[{task:{id:task,jobId:job,ownerId:owner,projectId:project,state:reads===1?"reserved":"submitting"}}]};
  }
  return{rows:[{changed:true}]};
 }}});
 await repository.tasks.reserveSubmission({planId:plan,ownerId:owner,projectId:project,requestHash:hash,lease:worker});
 assert.equal(await repository.tasks.markSubmissionUnknown(task,{code:"VIDEO_GATEWAY_TIMEOUT"},worker),true);
 assert.deepEqual(calls.at(-1).values.slice(4,10),["submitting","submission_unknown",null,null,null,"VIDEO_GATEWAY_TIMEOUT"]);
});

test("successful task settlement carries exact output, actual cost and evidence under the active lease",async()=>{
 let call;const repository=createNeonVideoTransformationRepository({pool:{query:async(sql,values)=>{call={sql,values};if(sql.includes("reserve_video_transformation_task_v1"))return{rows:[{task_id:task,state:"reserved",provider_task_id:null,output_asset_id:null}]};if(sql.includes("get_video_transformation_task_v1"))return{rows:[{task:{id:task,jobId:job,ownerId:owner,projectId:project,state:"reserved"}}]};return{rows:[{changed:true}]};}}});
 await repository.tasks.reserveSubmission({planId:plan,ownerId:owner,projectId:project,requestHash:hash,lease:worker});
 assert.equal(await repository.tasks.markSucceeded(task,{outputAssetId:output,actualCostMicros:125,currency:"USD",
  costEvidenceId:"cost-evidence",qaEvidenceId:"qa-evidence"},worker),true);
 assert.match(call.sql,/succeed_video_transformation_task_v1/);
 assert.deepEqual(call.values,[task,job,"worker-a",lease,output,125,"USD","cost-evidence","qa-evidence"]);
});

test("rejects task state mutation without the exact lease context",async()=>{
 let calls=0;const repository=createNeonVideoTransformationRepository({pool:{query:async()=>{calls++;return{rows:[]};}}});
 await assert.rejects(repository.tasks.markSubmitting(task,worker),error=>error.code==="NEON_VIDEO_TRANSFORMATION_LEASE_CONTEXT_MISSING");
 assert.equal(calls,0);
});

test("readiness requires the durable plan and task tables plus all lifecycle RPCs",async()=>{
 const repository=createNeonVideoTransformationRepository({pool:{query:async()=>({rows:[{
  plans_ready:true,tasks_ready:true,create_plan_ready:true,approve_plan_ready:true,reserve_task_ready:true,
  transition_task_ready:true,succeed_task_ready:true,get_task_ready:true
 }]})}});
 assert.equal((await repository.checkReadiness()).ready,true);
 const missing=createNeonVideoTransformationRepository({pool:{query:async()=>({rows:[{plans_ready:true,tasks_ready:false}]})}});
 assert.equal((await missing.checkReadiness()).ready,false);
});

test("migration pins tenant scoping, lease fencing, private assets, cost caps and least-privilege grants",async()=>{
 const sql=await readFile(new URL("../../database/neon/migrations/0019_durable_video_transformations.sql",import.meta.url),"utf8");
 assert.ok(sql.toLowerCase().includes("create table executive_visuals.video_transformation_plans"));
 assert.ok(sql.toLowerCase().includes("create table executive_visuals.video_transformation_tasks"));
 assert.match(sql,/lease_token=p_lease_token and lease_expires_at>clock_timestamp\(\)/i);
 assert.match(sql,/p_actual_cost_micros>t\.approved_budget_micros/);
 assert.match(sql,/a\.owner_id=t\.owner_id and a\.project_id=t\.project_id and a\.state='ready'/);
 assert.match(sql,/security definer/i);
 assert.match(sql,/set search_path=pg_catalog,executive_visuals/i);
 assert.match(sql,/revoke all on executive_visuals\.video_transformation_tasks from public,executive_visuals_api_login,executive_visuals_worker_login/);
 assert.match(sql,/to executive_visuals_worker_login/i);
 const keyframes=await readFile(new URL("../../database/neon/migrations/0020_transformation_keyframes_api_lifecycle.sql",import.meta.url),"utf8");
 assert.ok(keyframes.includes("create or replace function executive_visuals.approve_video_transformation_plan_v1"));
 assert.ok(keyframes.includes("create or replace function executive_visuals.list_video_transformation_plans_v1"));
 assert.ok(keyframes.includes("p_currency is null or p_currency !~ '^[A-Z]{3}$'"));
 assert.ok(!keyframes.includes("p_currency !~ '^[A-Z]{3}(p_plan_id"));
 assert.ok(keyframes.includes("limit 100"));
 assert.ok(keyframes.includes("p_operation is null or p_duration_seconds is null"));
 const submission=await readFile(new URL("../../database/neon/migrations/0021_provider_submission_evidence.sql",import.meta.url),"utf8");
 assert.match(submission,/provider_submitted_at timestamptz/i);
 assert.match(submission,/VIDEO_TRANSFORMATION_PROVIDER_SUBMISSION_RECEIPT_INVALID/);
 assert.match(submission,/'providerSubmittedAt',t\.provider_submitted_at/);
});

test("completed task replay returns durable output, provider cost, currency and QA evidence",async()=>{
 const repository=createNeonVideoTransformationRepository({pool:{query:async(sql)=>{
  if(sql.includes("reserve_video_transformation_task_v1"))return{rows:[{task_id:task,state:"succeeded",provider_task_id:"provider-task-9",output_asset_id:output}]};
  return{rows:[{task:{id:task,jobId:job,ownerId:owner,projectId:project,state:"succeeded",
   providerTaskId:"provider-task-9",providerSubmittedAt:"2026-12-01T10:00:00.000Z",outputAssetId:output,actualCostMicros:125,currency:"USD",
   costEvidenceId:"cost-evidence-9",qaEvidenceId:"qa-evidence-9",provider:"runway",model:"aleph2"}}]};
 }}});
 const receipt=await repository.tasks.reserveSubmission({planId:plan,ownerId:owner,projectId:project,requestHash:hash,lease:worker});
 assert.equal(receipt.state,"succeeded");assert.equal(receipt.actualCostMicros,125);
 assert.equal(receipt.providerSubmittedAt,"2026-12-01T10:00:00.000Z");
 assert.equal(receipt.currency,"USD");assert.equal(receipt.costEvidenceId,"cost-evidence-9");
 assert.equal(receipt.qaEvidenceId,"qa-evidence-9");assert.equal(receipt.outputAssetId,output);
});
/);
 assert.doesNotMatch(keyframes,/p_currency !~ '\^\[A-Z\]\{3\}\(p_plan_id/);
 assert.match(keyframes,/limit 100/);
 const submission=await readFile(new URL("../../database/neon/migrations/0021_provider_submission_evidence.sql",import.meta.url),"utf8");
 assert.match(submission,/provider_submitted_at timestamptz/i);
 assert.match(submission,/VIDEO_TRANSFORMATION_PROVIDER_SUBMISSION_RECEIPT_INVALID/);
 assert.match(submission,/'providerSubmittedAt',t\.provider_submitted_at/);
});

test("completed task replay returns durable output, provider cost, currency and QA evidence",async()=>{
 const repository=createNeonVideoTransformationRepository({pool:{query:async(sql)=>{
  if(sql.includes("reserve_video_transformation_task_v1"))return{rows:[{task_id:task,state:"succeeded",provider_task_id:"provider-task-9",output_asset_id:output}]};
  return{rows:[{task:{id:task,jobId:job,ownerId:owner,projectId:project,state:"succeeded",
   providerTaskId:"provider-task-9",providerSubmittedAt:"2026-12-01T10:00:00.000Z",outputAssetId:output,actualCostMicros:125,currency:"USD",
   costEvidenceId:"cost-evidence-9",qaEvidenceId:"qa-evidence-9",provider:"runway",model:"aleph2"}}]};
 }}});
 const receipt=await repository.tasks.reserveSubmission({planId:plan,ownerId:owner,projectId:project,requestHash:hash,lease:worker});
 assert.equal(receipt.state,"succeeded");assert.equal(receipt.actualCostMicros,125);
 assert.equal(receipt.providerSubmittedAt,"2026-12-01T10:00:00.000Z");
 assert.equal(receipt.currency,"USD");assert.equal(receipt.costEvidenceId,"cost-evidence-9");
 assert.equal(receipt.qaEvidenceId,"qa-evidence-9");assert.equal(receipt.outputAssetId,output);
});
