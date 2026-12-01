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
  if(sql.includes("get_video_transformation_task_v1"))return{rows:[{task:{id:task,jobId:job,ownerId:owner,projectId:project,state:"reserved"}}]};
  if(sql.includes("reserve_video_transformation_financials_v1"))return{rows:[{reservation_id:"923e4567-e89b-42d3-a456-426614174000",reserved_credits:250,available_credits:750,replayed:false}]};
  return{rows:[]};
 }}});
 const receipt=await repository.tasks.reserveSubmission({planId:plan,ownerId:owner,projectId:project,requestHash:hash,lease:worker});
 assert.deepEqual(receipt,{id:task,state:"reserved",providerTaskId:null,outputAssetId:null,actualCostMicros:null,currency:null,costEvidenceId:null,qaEvidenceId:null,provider:null,model:null});
 assert.match(calls[0].sql,/reserve_video_transformation_task_v1/);assert.match(calls[1].sql,/get_video_transformation_task_v1/);
 assert.match(calls[2].sql,/reserve_video_transformation_financials_v1/);
 assert.deepEqual(calls[0].values,[job,"worker-a",lease,plan,owner,project,hash]);
});

test("task transitions use the exact lease and compare-and-set state",async()=>{
 const calls=[];const repository=createNeonVideoTransformationRepository({pool:{query:async(sql,values)=>{
  calls.push({sql,values});
  if(sql.includes("reserve_video_transformation_task_v1"))return{rows:[{task_id:task,state:"reserved",provider_task_id:null,output_asset_id:null}]};
  if(sql.includes("get_video_transformation_task_v1"))return{rows:[{task:{id:task,jobId:job,ownerId:owner,projectId:project,state:"reserved"}}]};
  if(sql.includes("reserve_video_transformation_financials_v1"))return{rows:[{reservation_id:"923e4567-e89b-42d3-a456-426614174000",reserved_credits:250,available_credits:750,replayed:false}]};
  return{rows:[{changed:true}]};
 }}});
 await repository.tasks.reserveSubmission({planId:plan,ownerId:owner,projectId:project,requestHash:hash,lease:worker});
 assert.equal(await repository.tasks.markSubmitting(task,worker),true);
 assert.match(calls[4].sql,/transition_video_transformation_task_v1/);
 assert.deepEqual(calls[4].values.slice(0,6),[task,job,"worker-a",lease,"reserved","submitting"]);
});

test("provider submission uncertainty is persisted instead of resubmitted",async()=>{
 const calls=[];const repository=createNeonVideoTransformationRepository({pool:{query:async(sql,values)=>{
  calls.push({sql,values});
  if(sql.includes("reserve_video_transformation_task_v1"))return{rows:[{task_id:task,state:"reserved",provider_task_id:null,output_asset_id:null}]};
  if(sql.includes("reserve_video_transformation_financials_v1"))return{rows:[{reservation_id:"923e4567-e89b-42d3-a456-426614174000",reserved_credits:250,available_credits:750,replayed:false}]};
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
 let call;const repository=createNeonVideoTransformationRepository({pool:{query:async(sql,values)=>{call={sql,values};if(sql.includes("reserve_video_transformation_task_v1"))return{rows:[{task_id:task,state:"reserved",provider_task_id:null,output_asset_id:null}]};if(sql.includes("get_video_transformation_task_v1"))return{rows:[{task:{id:task,jobId:job,ownerId:owner,projectId:project,state:"reserved"}}]};if(sql.includes("reserve_video_transformation_financials_v1"))return{rows:[{reservation_id:"923e4567-e89b-42d3-a456-426614174000",reserved_credits:250,available_credits:750,replayed:false}]};return{rows:[{changed:true}]};}}});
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
 const repository=createNeonVideoTransformationRepository({pool:{query:async(sql)=>sql.includes("video_transformation_credit_policies")
  ?{rows:[{policy_ready:true,reservation_ready:true,settlement_ready:true,release_ready:true,reserve_rpc_ready:true,settle_rpc_ready:true,release_rpc_ready:true}]}
  :{rows:[{plans_ready:true,tasks_ready:true,create_plan_ready:true,approve_plan_ready:true,reserve_task_ready:true,
   transition_task_ready:true,succeed_task_ready:true,get_task_ready:true,list_plan_ready:true}]}}});
 assert.equal((await repository.checkReadiness()).ready,true);
 const missing=createNeonVideoTransformationRepository({pool:{query:async(sql)=>sql.includes("video_transformation_credit_policies")
  ?{rows:[{policy_ready:false,reservation_ready:true,settlement_ready:true,release_ready:true,reserve_rpc_ready:true,settle_rpc_ready:true,release_rpc_ready:true}]}
  :{rows:[{plans_ready:true,tasks_ready:false}]}}});
 assert.equal((await missing.checkReadiness()).ready,false);
});


test("configures owner/project/adapter scoped customer credit pricing without guessing a conversion rate",async()=>{
 let call;const repository=createNeonVideoTransformationRepository({pool:{query:async(sql,values)=>{call={sql,values};return{rows:[{configured:true}]};}}});
 assert.equal(await repository.configureCreditPolicy({ownerId:owner,projectId:project,adapterId:"runway:aleph2",
  provider:"runway",model:"aleph2",currency:"USD",creditsPerUsd:125,maxCustomerCreditsPerJob:50000,enabled:true}),true);
 assert.match(call.sql,/configure_video_transformation_credit_policy_v1/);
 assert.equal(call.values[6],125);
 await assert.rejects(()=>repository.configureCreditPolicy({ownerId:owner,projectId:project,adapterId:"runway:aleph2",
  provider:"runway",model:"aleph2",creditsPerUsd:0,maxCustomerCreditsPerJob:50000,enabled:true}),/positive bounded/);
});

test("settles transformation customer credits only against durable task cost evidence and returns a replay-safe receipt",async()=>{
 const calls=[];const repository=createNeonVideoTransformationRepository({pool:{query:async(sql,values)=>{
  calls.push({sql,values});
  if(sql.includes("get_video_transformation_task_v1"))return{rows:[{task:{id:task,jobId:job,ownerId:owner,projectId:project,
   state:"succeeded",providerTaskId:"runway-task-1",actualCostMicros:1250000,currency:"USD",
   costEvidenceId:"runway-usage-digest",provider:"runway",model:"aleph2"}}]};
  return{rows:[{receipt_id:"a23e4567-e89b-42d3-a456-426614174000",credit_ledger_id:"b23e4567-e89b-42d3-a456-426614174000",
   balance:"8750",actual_credits:"157",replayed:false}]};
 }} });
 const receipt=await repository.settleCustomerCredits({ownerId:owner,projectId:project,jobId:job,taskId:task,
  providerTaskId:"runway-task-1",actualCostMicros:1250000,currency:"USD",costEvidenceId:"runway-usage-digest",lease:worker});
 assert.equal(receipt.settled,true);assert.equal(receipt.receiptId,"a23e4567-e89b-42d3-a456-426614174000");
 assert.equal(receipt.ledgerEntryId,"b23e4567-e89b-42d3-a456-426614174000");assert.equal(receipt.actualCredits,157);
 assert.match(calls[1].sql,/settle_video_transformation_customer_credits_v1/);
 assert.equal(JSON.parse(calls[1].values[7]).evidenceType,"provider_usage_reconciliation");
});

test("does not release transformation credits without a durable terminal task and explicit no-charge evidence",async()=>{
 const repository=createNeonVideoTransformationRepository({pool:{query:async(sql)=>sql.includes("get_video_transformation_task_v1")
  ?{rows:[{task:{id:task,jobId:job,ownerId:owner,projectId:project,state:"failed"}}]}
  :{rows:[{receipt_id:"c23e4567-e89b-42d3-a456-426614174000",replayed:false}]}}});
 await assert.rejects(()=>repository.releaseCustomerCredits({ownerId:owner,projectId:project,jobId:job,taskId:task,
  lease:worker,evidence:{evidenceType:"not-sure"}}),/release requires explicit provider no-charge evidence/);
 const receipt=await repository.releaseCustomerCredits({ownerId:owner,projectId:project,jobId:job,taskId:task,
  lease:worker,evidence:{evidenceType:"verified_no_submission",evidenceId:"provider-no-submit-1",evidenceReference:"provider-receipt-1"}});
 assert.equal(receipt.released,true);assert.equal(receipt.receiptId,"c23e4567-e89b-42d3-a456-426614174000");
});

test("migration pins tenant scoping, lease fencing, private assets, cost caps and least-privilege grants",async()=>{
 const sql=await readFile(new URL("../../database/neon/migrations/0019_durable_video_transformations.sql",import.meta.url),"utf8");
 const financeSql=await readFile(new URL("../../database/neon/migrations/0021_transformation_financial_controls.sql",import.meta.url),"utf8");
 assert.match(financeSql,/video_transformation_credit_policies/);
 assert.match(financeSql,/reserve_video_transformation_financials_v1/);
 assert.match(financeSql,/settle_video_transformation_customer_credits_v1/);
 assert.match(financeSql,/generation_reserve/);
 assert.match(financeSql,/generation_refund/);
 assert.match(financeSql,/video_generation_cost_ledger/);
 assert.match(financeSql,/budget_policy_id uuid not null references executive_visuals\.video_generation_budget_policies\(id\)/);
 assert.match(financeSql,/where id=fr\.budget_policy_id for update/);
 assert.match(financeSql,/order by \(project_id=j\.project_id\) desc nulls last limit 1 for update/);
 assert.match(financeSql,/submitted_at timestamptz/);
 assert.match(financeSql,/'submittedAt',t\.submitted_at/);
 assert.match(financeSql,/transition_video_transformation_task_v1/);
 assert.match(financeSql,/set search_path=pg_catalog,executive_visuals/);
 assert.match(financeSql,/revoke all on executive_visuals\.video_transformation_credit_policies,[\s\S]*video_transformation_financial_reservations/);
 assert.doesNotMatch(financeSql,/drop table|truncate/i);
 assert.doesNotMatch(financeSql,/delete from executive_visuals\.(jobs|billing_credit_ledger|video_transformation_financial_reservations)/i);
 assert.match(financeSql,/if p_evidence->>'evidenceType'='verified_no_submission' then[\s\S]*delete from executive_visuals\.video_generation_usage_reservations/);
 assert.ok(sql.toLowerCase().includes("create table executive_visuals.video_transformation_plans"));
 assert.ok(sql.toLowerCase().includes("create table executive_visuals.video_transformation_tasks"));
 assert.match(sql,/lease_token=p_lease_token and lease_expires_at>clock_timestamp\(\)/i);
 assert.match(sql,/p_actual_cost_micros>t\.approved_budget_micros/);
 assert.match(sql,/a\.owner_id=t\.owner_id and a\.project_id=t\.project_id and a\.state='ready'/);
 assert.match(sql,/security definer/i);
 assert.match(sql,/set search_path=pg_catalog,executive_visuals/i);
 assert.match(sql,/revoke all on executive_visuals\.video_transformation_tasks from public,executive_visuals_api_login,executive_visuals_worker_login/);
 assert.match(sql,/to executive_visuals_worker_login/i);
});

test("completed task replay returns durable output, provider cost, currency and QA evidence",async()=>{
 const repository=createNeonVideoTransformationRepository({pool:{query:async(sql)=>{
  if(sql.includes("reserve_video_transformation_task_v1"))return{rows:[{task_id:task,state:"succeeded",provider_task_id:"provider-task-9",output_asset_id:output}]};
  if(sql.includes("get_video_transformation_task_v1"))return{rows:[{task:{id:task,jobId:job,ownerId:owner,projectId:project,state:"succeeded",
   providerTaskId:"provider-task-9",outputAssetId:output,actualCostMicros:125,currency:"USD",
   costEvidenceId:"cost-evidence-9",qaEvidenceId:"qa-evidence-9",provider:"runway",model:"aleph2"}}]};
  if(sql.includes("reserve_video_transformation_financials_v1"))return{rows:[{reservation_id:"923e4567-e89b-42d3-a456-426614174000",reserved_credits:250,available_credits:750,replayed:false}]};
 }}});
 const receipt=await repository.tasks.reserveSubmission({planId:plan,ownerId:owner,projectId:project,requestHash:hash,lease:worker});
 assert.equal(receipt.state,"succeeded");assert.equal(receipt.actualCostMicros,125);
 assert.equal(receipt.currency,"USD");assert.equal(receipt.costEvidenceId,"cost-evidence-9");
 assert.equal(receipt.qaEvidenceId,"qa-evidence-9");assert.equal(receipt.outputAssetId,output);
});
