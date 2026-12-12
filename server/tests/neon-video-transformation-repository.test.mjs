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
 estimatedCostMicros:100,approvedBudgetMicros:200,currency:"USD",adapterId:"adapter-a",capability:"object_replace",
 estimatedCustomerCredits:1,approvedCustomerCredits:1,customerCreditPolicyVersion:"neon-customer-credit-v1",customerCreditsPerUsd:100}};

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
 function creditPolicy({currency,amountMicros}){if(currency!=="USD")throw new Error("USD only");return Math.ceil(amountMicros*100/1_000_000);}
 Object.defineProperties(creditPolicy,{creditsPerUsd:{value:100},policyVersion:{value:"neon-customer-credit-v1"}});
 let call;const repository=createNeonVideoTransformationRepository({quoteCustomerCredits:creditPolicy,pool:{query:async(sql,values)=>{call={sql,values};return{rows:[{plan:approved}]};}}});
 assert.equal((await repository.approvePlan({planId:plan,ownerId:owner,estimatedCostMicros:100,approvedBudgetMicros:200,currency:"USD",adapterId:"adapter-a",capability:"object_replace"})).status,"approved");
 assert.match(call.sql,/approve_video_transformation_plan_v2/);
 assert.equal(call.values[7],1);assert.equal(call.values[8],1);assert.equal(call.values[9],"neon-customer-credit-v1");assert.equal(call.values[10],100);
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
 assert.deepEqual(receipt,{id:task,state:"reserved",providerTaskId:null,outputAssetId:null,actualCostMicros:null,currency:null,costEvidenceId:null,qaEvidenceId:null,provider:null,model:null,errorCode:null,customerCreditsReleased:false,customerCreditReleaseId:null});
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
 const repository=createNeonVideoTransformationRepository({pool:{query:async(sql)=>{
  if(sql.trim().startsWith("select * from executive_visuals.get_video_transformation_operator_absence_readiness_v1"))return{rows:[{
   absence_resolution_rpc_ready:true,worker_only_grant_ready:true,absence_event_type_ready:true,unsubmitted_credit_release_ready:true
  }]};
  return{rows:[{
   plans_ready:true,tasks_ready:true,create_plan_ready:true,approve_plan_ready:true,reserve_task_ready:true,
   transition_task_ready:true,succeed_task_ready:true,get_task_ready:true,
   submission_table_ready:true,submission_conflicts_ready:true,begin_submission_ready:true,provider_receipt_ready:true,
   submission_unknown_ready:true,get_submission_receipt_ready:true,submission_reject_ready:true,submission_unique_task_ready:true,
   operator_reconciliation_ready:true,operator_absence_resolution_ready:true,operator_absence_readiness_probe_ready:true
  }]};
 }}});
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
});

test("completed task replay returns durable output, provider cost, currency and QA evidence",async()=>{
 const repository=createNeonVideoTransformationRepository({pool:{query:async(sql)=>{
  if(sql.includes("reserve_video_transformation_task_v1"))return{rows:[{task_id:task,state:"succeeded",provider_task_id:"provider-task-9",output_asset_id:output}]};
  return{rows:[{task:{id:task,jobId:job,ownerId:owner,projectId:project,state:"succeeded",
   providerTaskId:"provider-task-9",outputAssetId:output,actualCostMicros:125,currency:"USD",
   costEvidenceId:"cost-evidence-9",qaEvidenceId:"qa-evidence-9",provider:"runway",model:"aleph2"}}]};
 }}});
 const receipt=await repository.tasks.reserveSubmission({planId:plan,ownerId:owner,projectId:project,requestHash:hash,lease:worker});
 assert.equal(receipt.state,"succeeded");assert.equal(receipt.actualCostMicros,125);
 assert.equal(receipt.currency,"USD");assert.equal(receipt.costEvidenceId,"cost-evidence-9");
 assert.equal(receipt.qaEvidenceId,"qa-evidence-9");assert.equal(receipt.outputAssetId,output);
});

test("creates a one-time submission intent and binds the provider task ID to the immutable usage tag",async()=>{
 const calls=[];const repository=createNeonVideoTransformationRepository({pool:{query:async(sql,values)=>{
  calls.push({sql,values});
  if(sql.includes("reserve_video_transformation_task_v1"))return{rows:[{task_id:task,state:"reserved",provider_task_id:null,output_asset_id:null}]};
  if(sql.includes("get_video_transformation_task_v1"))return{rows:[{task:{id:task,jobId:job,ownerId:owner,projectId:project,state:"reserved"}}]};
  if(sql.includes("begin_video_transformation_submission_v1"))return{rows:[{attempt_id:"823e4567-e89b-42d3-a456-426614174000",usage_tag:"evjob:"+job,state:"dispatching",replayed:false,conflict:false}]};
  if(sql.includes("record_video_transformation_provider_receipt_v1"))return{rows:[{receipt_id:"923e4567-e89b-42d3-a456-426614174000",usage_tag:"evjob:"+job,replayed:false,conflict:false}]};
  return{rows:[{changed:true}]};
 }}});
 await repository.tasks.reserveSubmission({planId:plan,ownerId:owner,projectId:project,requestHash:hash,lease:worker});
 assert.equal(await repository.tasks.markSubmitting(task,worker),true);
 const intent=await repository.tasks.beginSubmission(task,{provider:"runway",model:"aleph2",idempotencyKey:task,lease:worker});
 assert.equal(intent.usageTag,"evjob:"+job);assert.equal(intent.state,"dispatching");assert.equal(intent.replayed,false);
 const receipt=await repository.tasks.recordProviderReceipt(task,{provider:"runway",providerTaskId:"provider-task-1",lease:worker});
 assert.equal(receipt.usageTag,intent.usageTag);
 assert.match(calls.find(x=>x.sql.includes("begin_video_transformation_submission_v1")).sql,/begin_video_transformation_submission_v1/);
 assert.deepEqual(calls.find(x=>x.sql.includes("record_video_transformation_provider_receipt_v1")).values,
  [job,task,"worker-a",lease,owner,project,"runway","provider-task-1"]);
});


test("reconciles a persisted accepted provider receipt after a crash before task-state advancement",async()=>{
 const calls=[];let taskReads=0;
 const repository=createNeonVideoTransformationRepository({pool:{query:async(sql,values)=>{
  calls.push({sql,values});
  if(sql.includes("reserve_video_transformation_task_v1"))return{rows:[{task_id:task,state:"submitting",provider_task_id:null,output_asset_id:null}]};
  if(sql.includes("get_video_transformation_submission_receipt_v1"))return{rows:[{
   attempt_id:"923e4567-e89b-42d3-a456-426614174000",provider:"runway",model:"aleph2",
   usage_tag:"evjob:"+job,state:"submitted",provider_task_id:"provider-task-after-crash",conflict_count:"0"
  }]};
  if(sql.includes("get_video_transformation_task_v1")){
   taskReads++;
   return{rows:[{task:{id:task,jobId:job,ownerId:owner,projectId:project,
    state:taskReads===1?"submitting":"submitted",
    providerTaskId:taskReads===1?null:"provider-task-after-crash",provider:"runway",model:"aleph2"}}]};
  }
  if(sql.includes("transition_video_transformation_task_v1"))return{rows:[{changed:true}]};
  throw new Error("Unexpected SQL: "+sql);
 }}});
 const receipt=await repository.tasks.reserveSubmission({planId:plan,ownerId:owner,projectId:project,requestHash:hash,lease:worker});
 assert.equal(receipt.state,"submitted");
 assert.equal(receipt.providerTaskId,"provider-task-after-crash");
 assert.equal(calls.some(x=>x.sql.includes("get_video_transformation_submission_receipt_v1")),true);
 assert.equal(calls.some(x=>x.sql.includes("transition_video_transformation_task_v1")),true);
});


test("automatically attaches a two-person-approved provider task to the original recovered transformation",async()=>{
 const calls=[];let taskReads=0;
 const repository=createNeonVideoTransformationRepository({pool:{query:async(sql,values)=>{
  calls.push({sql,values});
  if(sql.includes("reserve_video_transformation_task_v1"))return{rows:[{task_id:task,state:"submission_unknown",provider_task_id:null,output_asset_id:null}]};
  if(sql.includes("get_video_transformation_submission_receipt_v1"))return{rows:[{
   attempt_id:"923e4567-e89b-42d3-a456-426614174000",provider:"runway",model:"aleph2",
   usage_tag:"evjob:"+job,state:"unknown",provider_task_id:null,conflict_count:"0"
  }]};
  if(sql.includes("reconcile_approved_video_transformation_submission_v1"))return{rows:[{
   reconciled:true,receipt_id:"923e4567-e89b-42d3-a456-426614174000",
   provider_task_id:"provider-task-found-by-operator",provider:"runway",model:"aleph2",replayed:false
  }]};
  if(sql.includes("get_video_transformation_task_v1")){
   taskReads++;
   return{rows:[{task:{id:task,jobId:job,ownerId:owner,projectId:project,
    state:taskReads===1?"submission_unknown":"submitted",
    providerTaskId:taskReads===1?null:"provider-task-found-by-operator",
    provider:taskReads===1?null:"runway",model:taskReads===1?null:"aleph2"}}]};
  }
  throw new Error("Unexpected SQL: "+sql);
 }}});
 const receipt=await repository.tasks.reserveSubmission({planId:plan,ownerId:owner,projectId:project,requestHash:hash,lease:worker});
 assert.equal(receipt.state,"submitted");
 assert.equal(receipt.providerTaskId,"provider-task-found-by-operator");
 assert.equal(receipt.provider,"runway");
 assert.equal(receipt.model,"aleph2");
 const reconcile=calls.find(x=>x.sql.includes("reconcile_approved_video_transformation_submission_v1"));
 assert.deepEqual(reconcile.values,[job,task,"worker-a",lease,owner,project]);
 assert.equal(calls.some(x=>x.sql.includes("begin_video_transformation_submission_v1")),false);
 assert.equal(calls.some(x=>x.sql.includes("record_video_transformation_provider_receipt_v1")),false);
});

test("keeps ambiguous submissions held when no approved provider-task review exists",async()=>{
 const calls=[];
 const repository=createNeonVideoTransformationRepository({pool:{query:async(sql,values)=>{
  calls.push({sql,values});
  if(sql.includes("reserve_video_transformation_task_v1"))return{rows:[{task_id:task,state:"submission_unknown",provider_task_id:null,output_asset_id:null}]};
  if(sql.includes("get_video_transformation_task_v1"))return{rows:[{task:{id:task,jobId:job,ownerId:owner,projectId:project,state:"submission_unknown"}}]};
  if(sql.includes("get_video_transformation_submission_receipt_v1"))return{rows:[{
   attempt_id:"923e4567-e89b-42d3-a456-426614174000",provider:"runway",model:"aleph2",
   usage_tag:"evjob:"+job,state:"unknown",provider_task_id:null,conflict_count:"0"
  }]};
  if(sql.includes("reconcile_approved_video_transformation_submission_v1"))return{rows:[{
   reconciled:false,receipt_id:null,provider_task_id:null,provider:null,model:null,replayed:false
  }]};
  if(sql.includes("resolve_approved_video_transformation_provider_absence_v1"))return{rows:[{
   resolved:false,released:false,release_id:null,balance:null,replayed:false
  }]};
  throw new Error("Unexpected SQL: "+sql);
 }}});
 const receipt=await repository.tasks.reserveSubmission({planId:plan,ownerId:owner,projectId:project,requestHash:hash,lease:worker});
 assert.equal(receipt.state,"submission_unknown");
 assert.equal(receipt.providerTaskId,null);
 assert.equal(calls.some(x=>x.sql.includes("begin_video_transformation_submission_v1")),false);
});

test("approved provider reconciliation requires the exact worker lease context",async()=>{
 let calls=0;const repository=createNeonVideoTransformationRepository({pool:{query:async()=>{calls++;return{rows:[]};}}});
 await assert.rejects(()=>repository.tasks.reconcileApprovedSubmission(task,worker),
  error=>error.code==="NEON_VIDEO_TRANSFORMATION_LEASE_CONTEXT_MISSING");
 assert.equal(calls,0);
});

test("automatically resolves an independently approved provider absence and returns the released-credit receipt",async()=>{
 const calls=[];let taskReads=0;
 const repository=createNeonVideoTransformationRepository({pool:{query:async(sql,values)=>{
  calls.push({sql,values});
  if(sql.includes("reserve_video_transformation_task_v1"))return{rows:[{task_id:task,state:"submission_unknown",provider_task_id:null,output_asset_id:null}]};
  if(sql.includes("get_video_transformation_task_v1")){
   taskReads++;
   return{rows:[{task:{id:task,jobId:job,ownerId:owner,projectId:project,
    state:taskReads===1?"submission_unknown":"failed",
    errorCode:taskReads===1?null:"PROVIDER_TASK_ABSENCE_CONFIRMED"}}]};
  }
  if(sql.includes("get_video_transformation_submission_receipt_v1"))return{rows:[{
   attempt_id:"923e4567-e89b-42d3-a456-426614174000",provider:"runway",model:"aleph2",
   usage_tag:"evjob:"+job,state:"unknown",provider_task_id:null,conflict_count:"0"
  }]};
  if(sql.includes("reconcile_approved_video_transformation_submission_v1"))return{rows:[{
   reconciled:false,receipt_id:null,provider_task_id:null,provider:null,model:null,replayed:false
  }]};
  if(sql.includes("resolve_approved_video_transformation_provider_absence_v1"))return{rows:[{
   resolved:true,released:true,release_id:"a23e4567-e89b-42d3-a456-426614174000",balance:"500",replayed:false
  }]};
  throw new Error("Unexpected SQL: "+sql);
 }}});
 const result=await repository.tasks.reserveSubmission({planId:plan,ownerId:owner,projectId:project,requestHash:hash,lease:worker});
 assert.equal(result.state,"failed");
 assert.equal(result.errorCode,"PROVIDER_TASK_ABSENCE_CONFIRMED");
 assert.equal(result.customerCreditsReleased,true);
 assert.equal(result.customerCreditReleaseId,"a23e4567-e89b-42d3-a456-426614174000");
 assert.equal(calls.some(x=>x.sql.includes("resolve_approved_video_transformation_provider_absence_v1")),true);
 assert.equal(calls.some(x=>x.sql.includes("begin_video_transformation_submission_v1")),false);
});

test("does not resolve an absence review until the database confirms two-person approval",async()=>{
 const calls=[];let taskReads=0;
 const repository=createNeonVideoTransformationRepository({pool:{query:async(sql)=>{
  calls.push(sql);
  if(sql.includes("reserve_video_transformation_task_v1"))return{rows:[{task_id:task,state:"submission_unknown",provider_task_id:null,output_asset_id:null}]};
  if(sql.includes("get_video_transformation_task_v1")){taskReads++;return{rows:[{task:{id:task,jobId:job,ownerId:owner,projectId:project,state:"submission_unknown"}}]};}
  if(sql.includes("get_video_transformation_submission_receipt_v1"))return{rows:[{
   attempt_id:"923e4567-e89b-42d3-a456-426614174000",provider:"runway",model:"aleph2",
   usage_tag:"evjob:"+job,state:"unknown",provider_task_id:null,conflict_count:"0"
  }]};
  if(sql.includes("reconcile_approved_video_transformation_submission_v1"))return{rows:[{
   reconciled:false,receipt_id:null,provider_task_id:null,provider:null,model:null,replayed:false
  }]};
  if(sql.includes("resolve_approved_video_transformation_provider_absence_v1"))return{rows:[{
   resolved:false,released:false,release_id:null,balance:"500",replayed:false
  }]};
  throw new Error("Unexpected SQL: "+sql);
 }}});
 const result=await repository.tasks.reserveSubmission({planId:plan,ownerId:owner,projectId:project,requestHash:hash,lease:worker});
 assert.equal(result.state,"submission_unknown");
 assert.equal(result.customerCreditsReleased,false);
 assert.equal(calls.some(x=>x.includes("resolve_approved_video_transformation_provider_absence_v1")),true);
});



test("fails worker readiness when the approved-absence ledger or least-privilege grant is not ready",async()=>{
 const repository=createNeonVideoTransformationRepository({pool:{query:async(sql)=>{
  if(sql.trim().startsWith("select * from executive_visuals.get_video_transformation_operator_absence_readiness_v1"))return{rows:[{
   absence_resolution_rpc_ready:true,worker_only_grant_ready:false,absence_event_type_ready:true,unsubmitted_credit_release_ready:true
  }]};
  return{rows:[{
   plans_ready:true,tasks_ready:true,create_plan_ready:true,approve_plan_ready:true,reserve_task_ready:true,
   transition_task_ready:true,succeed_task_ready:true,get_task_ready:true,submission_table_ready:true,
   submission_conflicts_ready:true,begin_submission_ready:true,provider_receipt_ready:true,submission_unknown_ready:true,
   get_submission_receipt_ready:true,submission_reject_ready:true,submission_unique_task_ready:true,
   operator_reconciliation_ready:true,operator_absence_resolution_ready:true,operator_absence_readiness_probe_ready:true
  }]};
 }}});
 assert.equal((await repository.checkReadiness()).ready,false);
});
