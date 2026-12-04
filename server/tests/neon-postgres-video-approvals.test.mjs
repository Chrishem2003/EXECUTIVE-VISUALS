import test from "node:test";
import assert from "node:assert/strict";
import {createNeonVideoGenerationRepositories} from "../neon-postgres-video-approvals.mjs";

const owner="123e4567-e89b-42d3-a456-426614174000";
const project="223e4567-e89b-42d3-a456-426614174000";
const approval="323e4567-e89b-42d3-a456-426614174000";
const job="523e4567-e89b-42d3-a456-426614174000";
const snapshot={shots:[{id:"shot-1",provider:"runway",model:"gen4.5",prompt:"Sunrise",estimatedCostMicros:1250000}]};
const base={id:approval,ownerId:owner,projectId:project,idempotencyKey:"approval-key-001",requestHash:"a".repeat(64),snapshotJson:snapshot,currency:"USD",quotedAmountMicros:1250000,budgetCeilingMicros:2000000};
function fixture({failAt=null,quoteCustomerCredits=()=>150,shotStatus="queued",outputAssetIds=[],shotJobId=null}={}){
 const calls=[];let storedApproval=null;let storedShots=[];
 const parent=()=>storedApproval||{id:approval,owner_id:owner,project_id:project,idempotency_key:base.idempotencyKey,
  request_hash:base.requestHash,snapshot_json:snapshot,currency:"USD",quoted_amount_micros:"1250000",
  budget_ceiling_micros:"2000000",status:"approved_pending_submission"};
 const pool={async query(sql,values=[]){
  calls.push({sql,values});
  if(sql.includes("register_video_generation_approval_v1")){
   storedApproval={id:values[0],owner_id:values[1],project_id:values[2],idempotency_key:values[3],
    request_hash:values[4],snapshot_json:JSON.parse(values[5]),currency:values[6],
    quoted_amount_micros:String(values[7]),budget_ceiling_micros:String(values[8]),status:"approved_pending_submission"};
   const hashes=values[9];
   storedShots=storedApproval.snapshot_json.shots.map((shot,index)=>({approval_id:values[0],shot_index:index,
    owner_id:values[1],project_id:values[2],provider:shot.provider,model:shot.model,
    request_hash:hashes[index],estimated_cost_micros:String(shot.estimatedCostMicros),
    reserved_credits:null,budget_approval_id:null,job_id:shotJobId,status:shotStatus,storyboard_shot_id:shotStatus==="succeeded"?"storyboard-shot-1":null,
    provider_task_id:shotStatus==="succeeded"?"provider-task-1":null,output_asset_ids:outputAssetIds,
    actual_amount_micros:shotStatus==="succeeded"?"1250000":null,actual_credits:shotStatus==="succeeded"?"125":null,
    currency:shotStatus==="succeeded"?"USD":null,cost_evidence_reference:shotStatus==="succeeded"?"receipt-1":null,
    error_json:null,started_at:shotStatus==="queued"?null:"2026-12-03T17:00:00.000Z",
    completed_at:shotStatus==="succeeded"?"2026-12-03T17:01:00.000Z":null}));
   return{rows:[parent()]};
  }
  if(sql.startsWith("select * from executive_visuals.get_video_generation_approval_v1")){
   const p=storedApproval;
   return{rows:p&&p.id===values[0]&&p.owner_id===values[1]&&p.project_id===values[2]?[p]:[]};
  }
  if(sql.includes("to_regclass")){
   return{rows:[{approvals_ready:true,shots_ready:true,approval_read_rpc_ready:true,approval_read_allowed:true,approval_shot_read_rpc_ready:true,approval_shot_read_allowed:true,shot_lifecycle_ready:true}]};
  }
  if(sql.includes("get_video_generation_approval_for_enqueue_v1")){
   return{rows:[{approval:parent(),shots:storedShots.length?storedShots:[{
    approval_id:approval,shot_index:0,owner_id:owner,project_id:project,provider:"runway",model:"gen4.5",
    request_hash:"b".repeat(64),estimated_cost_micros:"1250000",reserved_credits:null,budget_approval_id:null,job_id:shotJobId,
    status:shotStatus,storyboard_shot_id:shotStatus==="succeeded"?"storyboard-shot-1":null,
    provider_task_id:shotStatus==="succeeded"?"provider-task-1":null,output_asset_ids:outputAssetIds,
    actual_amount_micros:shotStatus==="succeeded"?"1250000":null,actual_credits:shotStatus==="succeeded"?"125":null,
    currency:shotStatus==="succeeded"?"USD":null,cost_evidence_reference:shotStatus==="succeeded"?"receipt-1":null,
    error_json:null,started_at:shotStatus==="queued"?null:"2026-12-03T17:00:00.000Z",
    completed_at:shotStatus==="succeeded"?"2026-12-03T17:01:00.000Z":null
   }]}]};
  }
  if(sql.includes("enqueue_approved_video_generation_v1")){
   if(failAt==="enqueue")throw new Error("insufficient credits");
   const reservations=JSON.parse(values[2]);
   return{rows:[{receipts:reservations.map(r=>({jobId:job,shotIndex:r.shotIndex,status:"queued",idempotentReplay:false}))}]};
  }
  throw new Error("Unexpected SQL: "+sql);
 }};
 const videoEnqueue={async enqueueVideoGenerationJob(){throw new Error("approval bridge must use scoped RPCs");}};
 const repos=createNeonVideoGenerationRepositories({pool,videoEnqueue,quoteCustomerCredits});
 return{repos,calls};
}

test("register persists the immutable owner/project-scoped approval through one server RPC",async()=>{
 const f=fixture();const row=await f.repos.approvals.register(base);
 assert.equal(row.id,approval);assert.equal(row.ownerId,owner);assert.equal(row.projectId,project);
 const call=f.calls[0];
 assert.match(call.sql,/register_video_generation_approval_v1/);
 assert.equal(call.values[1],owner);assert.equal(call.values[2],project);
 assert.equal(call.values[9].length,1);
 assert.equal(f.calls.length,1);
 assert.doesNotMatch(f.calls.map(x=>x.sql).join("\n"),/\b(?:insert\s+into|update|delete\s+from|select\s+\*\s+from)\s+executive_visuals\.(?:video_generation_approvals|video_generation_approval_shots|video_generation_budget_approvals|jobs)\b/i);
});

test("owner/project-scoped approval lookup joins durable shot execution receipts to the immutable snapshot",async()=>{
 const f=fixture();
 await f.repos.approvals.register(base);
 const row=await f.repos.approvals.get(approval,{ownerId:owner,projectId:project});
 assert.equal(row.id,approval);assert.equal(row.ownerId,owner);assert.equal(row.projectId,project);
 assert.equal(row.shots.length,1);
 assert.equal(row.shots[0].id,"shot-1");
 assert.equal(row.shots[0].shotIndex,0);
 assert.equal(row.shots[0].status,"queued");
 assert.equal(row.shots[0].jobId,null);
 assert.deepEqual(row.shots[0].outputAssetIds,[]);
 assert.equal(row.status,"approved_pending_submission");
 assert.equal(f.calls.length,3);
 assert.match(f.calls[1].sql,/get_video_generation_approval_v1/);
 assert.match(f.calls[2].sql,/get_video_generation_approval_for_enqueue_v1/);
});
test("approval lookup exposes only completed private asset IDs and evidence from the matching shot ledger",async()=>{
 const f=fixture({shotStatus:"succeeded",shotJobId:job,outputAssetIds:["b5555555-5555-4555-8555-555555555555"]});
 await f.repos.approvals.register(base);
 const row=await f.repos.approvals.get(approval,{ownerId:owner,projectId:project});
 assert.equal(row.shots[0].status,"succeeded");
 assert.equal(row.shots[0].jobId,job);
 assert.equal(row.shots[0].storyboardShotId,"storyboard-shot-1");
 assert.equal(row.shots[0].providerTaskId,"provider-task-1");
 assert.deepEqual(row.shots[0].outputAssetIds,["b5555555-5555-4555-8555-555555555555"]);
 assert.equal(row.shots[0].actualAmountMicros,1250000);
 assert.equal(row.shots[0].actualCredits,125);
 assert.equal(row.shots[0].costEvidenceReference,"receipt-1");
});
test("enqueue quotes credits server-side and delegates the atomic multi-shot transaction to one scoped RPC",async()=>{
 const f=fixture();const jobs=await f.repos.approvals.enqueue(approval,owner);
 assert.deepEqual(jobs,[{jobId:job,shotIndex:0,status:"queued",idempotentReplay:false}]);
 const read=f.calls.find(x=>x.sql.includes("get_video_generation_approval_for_enqueue_v1"));
 assert.ok(read);assert.equal(read.values[1],owner);
 const enqueue=f.calls.find(x=>x.sql.includes("enqueue_approved_video_generation_v1"));
 assert.ok(enqueue);assert.equal(enqueue.values[0],approval);assert.equal(enqueue.values[1],owner);
 const reservations=JSON.parse(enqueue.values[2]);
 assert.deepEqual(reservations,[{shotIndex:0,requestHash:"b".repeat(64),reservedCredits:150}]);
 assert.equal(enqueue.values[3],900);
 assert.equal(f.calls.length,2);
});

test("failed financial admission fails closed without splitting the transaction across application SQL",async()=>{
 const f=fixture({failAt:"enqueue"});
 await assert.rejects(()=>f.repos.approvals.enqueue(approval,owner),/insufficient credits/);
 assert.equal(f.calls.length,2);
 assert.ok(f.calls[1].sql.includes("enqueue_approved_video_generation_v1"));
});

test("credit quote must be server-side, deterministic and bounded",async()=>{
 const invalid=fixture({quoteCustomerCredits:()=>0});
 await assert.rejects(()=>invalid.repos.approvals.enqueue(approval,owner),e=>e.code==="VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID");
 assert.equal(invalid.calls.length,1);
 const asyncQuote=fixture({quoteCustomerCredits:()=>Promise.resolve(10)});
 await assert.rejects(()=>asyncQuote.repos.approvals.enqueue(approval,owner),/must be synchronous and deterministic/);
 assert.equal(asyncQuote.calls.length,1);
});

test("registration rejects a quote whose shot amounts do not sum to the approval total before database access",async()=>{
 const f=fixture();
 await assert.rejects(()=>f.repos.approvals.register({...base,quotedAmountMicros:1250001}),/do not sum/);
 assert.equal(f.calls.length,0);
});

test("workflow-node enqueue binds the exact request to one Neon job and reserves the user-approved ceiling",async()=>{
 const quotes=[];
 const f=fixture({quoteCustomerCredits:input=>{quotes.push(input);return 300;}});
 const result=await f.repos.approvals.enqueueWorkflowNode({
  quoteId:approval,ownerId:owner,projectId:project,requestId:"workflow-approval-001",
  requestHash:"c".repeat(64),provider:"runway",model:"model-router",operation:"text-to-video",
  input:{prompt:"A cinematic sunrise",durationSeconds:5,resolution:"1080p"},
  estimatedAmount:1.25,approvedMaxAmount:2.5,expiresAt:new Date(Date.now()+60000).toISOString(),
  estimatedCredits:125,routedProvider:"runway",routedModel:"seedance2_5"
 });
 assert.equal(result.backend,"neon-postgres");assert.equal(result.jobId,job);
 const registration=f.calls.find(x=>x.sql.includes("register_video_generation_approval_v1"));
 assert.equal(registration.values[3],"workflow-approval-001:"+approval);
 assert.equal(result.queuedForWorker,true);assert.equal(result.providerCallMadeByApi,false);
 assert.equal(quotes.length,1);
 assert.equal(quotes[0].amountMicros,2500000);
 const enqueue=f.calls.find(x=>x.sql.includes("enqueue_approved_video_generation_v1"));
 const reservation=JSON.parse(enqueue.values[2])[0];
 assert.equal(reservation.reservedCredits,300);
 assert.equal(reservation.shotIndex,0);
 const read=f.calls.find(x=>x.sql.includes("get_video_generation_approval_for_enqueue_v1"));
 assert.ok(read);
});

test("workflow-node enqueue rejects expired quotes, changed model families and ceilings below the quote before database writes",async()=>{
 const f=fixture();
 const baseQuote={quoteId:approval,ownerId:owner,projectId:project,requestId:"workflow-approval-002",
  requestHash:"d".repeat(64),provider:"runway",model:"model-router",operation:"text-to-video",
  input:{prompt:"A cinematic sunrise"},estimatedAmount:1.25,approvedMaxAmount:1.5,
  expiresAt:new Date(Date.now()+60000).toISOString()};
 await assert.rejects(()=>f.repos.approvals.enqueueWorkflowNode({...baseQuote,expiresAt:new Date(Date.now()-1000).toISOString()}),e=>e.code==="VIDEO_WORKFLOW_QUOTE_EXPIRED");
 await assert.rejects(()=>f.repos.approvals.enqueueWorkflowNode({...baseQuote,model:"kling_4"}),e=>e.code==="VIDEO_WORKFLOW_MODEL_UNSUPPORTED");
 await assert.rejects(()=>f.repos.approvals.enqueueWorkflowNode({...baseQuote,approvedMaxAmount:1.2}),e=>e.code==="VIDEO_WORKFLOW_APPROVED_AMOUNT_INVALID");
 await assert.rejects(()=>f.repos.approvals.enqueueWorkflowNode({...baseQuote,quoteState:"consumed"}),e=>e.code==="VIDEO_WORKFLOW_APPROVAL_RECEIPT_INVALID");
 assert.equal(f.calls.filter(x=>/register_video_generation_approval_v1|enqueue_approved_video_generation_v1/.test(x.sql)).length,0);
});

test("per-shot spending ceilings cannot exceed the immutable production ceiling",async()=>{
 const f=fixture();
 await assert.rejects(()=>f.repos.approvals.register({...base,snapshotJson:{shots:[{...snapshot.shots[0],approvedMaxAmountMicros:2000001}]}}),/exceed the production budget ceiling/);
 assert.equal(f.calls.length,0);
});

test("approval readiness check uses catalog metadata without direct table privileges",async()=>{
 const f=fixture();const ready=await f.repos.approvals.checkReadiness();
 assert.equal(ready.ready,true);
 assert.equal(f.calls.length,1);
 assert.match(f.calls[0].sql,/to_regclass/);
});
