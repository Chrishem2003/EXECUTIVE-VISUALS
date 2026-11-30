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
