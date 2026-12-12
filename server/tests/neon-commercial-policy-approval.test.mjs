import test from "node:test";
import assert from "node:assert/strict";
import { createNeonVideoGenerationRepositories } from "../neon-postgres-video-approvals.mjs";

const id="11111111-1111-4111-8111-111111111111";
const ownerId="22222222-2222-4222-8222-222222222222";
const projectId="33333333-3333-4333-8333-333333333333";
const requestHash="a".repeat(64);
const policy=Object.freeze({
  provider:"replicate",model:"test-video-model",operation:"video.generate",
  policyVersion:"commercial-v1",pricingVersion:"replicate-rate-2026-11",
  sourceUrl:"https://replicate.com/pricing",operatingCostUsd:0.01,
  paymentFeeRate:0.03,paymentFeeFixedUsd:0.3,targetGrossMargin:0.45,
  minimumMarkup:0.2,creditsPerUsd:100
});
const approval=({includePolicy=true}={})=>({
  id,ownerId,projectId,idempotencyKey:"approval:replicate:0001",requestHash,
  currency:"USD",quotedAmountMicros:1_000_000,budgetCeilingMicros:1_200_000,
  snapshotJson:{shots:[{
    provider:"replicate",model:"test-video-model",estimatedCostMicros:1_000_000,
    approvedMaxAmountMicros:1_200_000,
    ...(includePolicy?{commercialPolicySnapshot:policy}:{})
  }]}
});
function poolFor(){
  const calls=[];
  return {calls,query:async(sql,values)=>{
    calls.push({sql,values});
    return {rows:[{id,owner_id:ownerId,project_id:projectId,request_hash:requestHash,
      snapshot_json:JSON.parse(values[5]),currency:"USD",quoted_amount_micros:"1000000",
      budget_ceiling_micros:"1200000",status:"approved"}]};
  }};
}

test("governed provider approval stores exact commercial policy and rate-card snapshot",async()=>{
  const pool=poolFor();
  const repositories=createNeonVideoGenerationRepositories({pool,quoteCustomerCredits:()=>100});
  const result=await repositories.approvals.register(approval());
  assert.equal(result.id,id);
  assert.equal(pool.calls.length,1);
  const stored=JSON.parse(pool.calls[0].values[5]).shots[0].commercialPolicySnapshot;
  assert.deepEqual(stored,policy);
});

test("governed provider approval rejects missing commercial policy before database write",async()=>{
  const pool=poolFor();
  const repositories=createNeonVideoGenerationRepositories({pool,quoteCustomerCredits:()=>100});
  await assert.rejects(()=>repositories.approvals.register(approval({includePolicy:false})),
    /complete, bounded immutable commercial policy and rate-card snapshot/);
  assert.equal(pool.calls.length,0);
});


function enqueuePool(){
 const calls=[];
 const shot=approval().snapshotJson.shots[0];
 return {calls,query:async(sql,values)=>{
  calls.push({sql,values});
  if(String(sql).includes("get_video_generation_approval_for_enqueue_v1")){
   return {rows:[{approval:{id,owner_id:ownerId,project_id:projectId,request_hash:requestHash,
    snapshot_json:{shots:[shot]},currency:"USD",budget_ceiling_micros:"1200000"},
    shots:[{shot_index:0,provider:"replicate",model:"test-video-model",request_hash:requestHash,
      estimated_cost_micros:"1000000",reserved_credits:null,budget_approval_id:null}]}]};
  }
  return {rows:[{receipts:[{jobId:"44444444-4444-4444-8444-444444444444",shotIndex:0,status:"queued",idempotentReplay:false}]}]};
 }};
}

test("governed enqueue rejects a credit conversion that is not bound to the server policy",async()=>{
 const pool=enqueuePool();
 const repositories=createNeonVideoGenerationRepositories({pool,quoteCustomerCredits:()=>100});
 await assert.rejects(()=>repositories.approvals.enqueue(id,ownerId),
  error=>error.code==="VIDEO_COMMERCIAL_CREDIT_POLICY_MISMATCH");
 assert.equal(pool.calls.length,1,"no reservation RPC may run when credit conversion differs");
});

test("governed enqueue forwards the immutable policy snapshot only when credit conversion matches",async()=>{
 const pool=enqueuePool();
 const quote=()=>100;quote.creditsPerUsd=100;
 const repositories=createNeonVideoGenerationRepositories({pool,quoteCustomerCredits:quote});
 const receipts=await repositories.approvals.enqueue(id,ownerId);
 assert.equal(receipts.length,1);
 const reservations=JSON.parse(pool.calls[1].values[2]);
 assert.deepEqual(reservations[0].commercialPolicySnapshot,policy);
});
