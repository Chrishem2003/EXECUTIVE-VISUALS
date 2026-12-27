import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createNeonWorkflowFinancialQuoteService} from "../neon-workflow-financial-quote-service.mjs";

const owner="123e4567-e89b-42d3-a456-426614174000";
const project="223e4567-e89b-42d3-a456-426614174000";
const workflow="323e4567-e89b-42d3-a456-426614174000";
const run="423e4567-e89b-42d3-a456-426614174000";
const approvalA="523e4567-e89b-42d3-a456-426614174000";
const approvalB="623e4567-e89b-42d3-a456-426614174000";
const snapshot={nodes:[{id:"prompt",kind:"prompt"},{id:"image",kind:"image.generate"},{id:"video",kind:"video.generate"}],
 edges:[{sourceNodeId:"prompt",targetNodeId:"image"},{sourceNodeId:"image",targetNodeId:"video"}],
 runPlan:{includedNodeIds:["prompt","image","video"],executionOrder:["prompt","image","video"]}};
const stable=value=>Array.isArray(value)?"["+value.map(stable).join(",")+"]":value&&typeof value==="object"?"{"+Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+stable(value[k])).join(",")+"}":JSON.stringify(value);
const snapshotHash=createHash("sha256").update(stable(snapshot)).digest("hex");
const nodes=snapshot.runPlan.includedNodeIds.map(nodeId=>({nodeId,status:"pending"}));
const now=()=>new Date("2026-12-01T12:00:00.000Z");
function fixture({resolveApprovedBudget=null,quoteNode=null,creditsForUsd=async({amountMicros})=>Math.ceil(amountMicros/10000),clock=now}={}){
 const calls=[];
 const service=createNeonWorkflowFinancialQuoteService({
  quoteNode:quoteNode||(async({nodeId})=>nodeId==="prompt"?null:{
   provider:nodeId==="image"?"google":"runway",model:nodeId==="image"?"nano-banana-2":"seedance-2.5",
   currency:"USD",estimatedAmount:nodeId==="image"?"0.125":"1.250000",
   request:{prompt:"A cinematic scene",durationSeconds:5}
  }),
  resolveApprovedBudget:resolveApprovedBudget||(async input=>{
   calls.push(input);
   return{approvalId:input.nodeId==="image"?approvalA:approvalB,approvedMaxAmount:"2.000000",expiresAt:"2026-12-01T12:20:00.000Z"};
  }),
  creditsForUsd,now:clock,quoteTtlMinutes:30
 });
 return{service,calls};
}
const input={runId:run,workflowId:workflow,ownerId:owner,projectId:project,revision:3,snapshotHash,snapshot,nodes};

test("quotes every billable provider node against a matching explicit approval and immutable request hash",async()=>{
 const f=fixture();
 const result=await f.service(input);
 assert.equal(result.quote.currency,"USD");
 assert.equal(result.quote.reservedCredits,138);
 assert.equal(result.providerReservations.length,2);
 assert.deepEqual(result.providerReservations.map(line=>line.nodeId),["image","video"]);
 assert.equal(result.providerReservations[0].requestHash,f.calls[0].requestHash);
 assert.equal(result.providerReservations[0].approvalId,approvalA);
 assert.equal(result.providerReservations[1].approvalId,approvalB);
 assert.equal(result.quote.expiresAt,"2026-12-01T12:20:00.000Z");
 assert.match(result.quote.quoteHash,/^[a-f0-9]{64}$/);
 assert.equal(result.quote.quoteSnapshot.totalProviderAmount,"1.375000");
 assert.equal(result.quote.quoteSnapshot.providerLines[0].approvalId,approvalA);
 assert.ok(Object.isFrozen(result.quote));
 assert.ok(Object.isFrozen(result.quote.quoteSnapshot));
 assert.ok(Object.isFrozen(result.quote.quoteSnapshot.providerLines));
 assert.ok(Object.isFrozen(result.quote.quoteSnapshot.providerLines[0]));
 assert.throws(()=>{result.quote.quoteSnapshot.providerLines[0].reservedAmount="99.000000";},TypeError);
 assert.equal(result.quote.quoteSnapshot.providerLines[0].reservedAmount,"0.125000");
});

test("persists verified rate-card source and cost evidence inside the immutable quote hash",async()=>{
 const evidence={rateCardVersion:"2026-12-02.1",billingUnit:"video_second",sourceType:"provider_pricing",verificationStatus:"source_linked",
  sourceReference:"Official provider pricing",sourceUrl:"https://dev.runway.com/pricing",
  sourceCheckedAt:"2026-12-02T10:00:00.000Z",sourceFingerprint:"a".repeat(64),
  effectiveFrom:"2026-12-01T00:00:00.000Z",effectiveTo:null,currency:"USD",
  subtotalMinor:68,minimumGenerationMinor:80,totalMinor:80,
  lines:[{dimension:"outputVideoSeconds",quantity:1,rateMinor:68,amountMinor:68}]};
 const f=fixture({quoteNode:async({nodeId})=>nodeId==="prompt"?null:{
  provider:"runway",model:"seedance2_5",currency:"USD",estimatedAmount:"0.800000",
  request:{model:"seedance2_5",duration:1},pricingEvidence:evidence
 }});
 const result=await f.service(input);
 const line=result.quote.quoteSnapshot.providerLines[0];
 assert.equal(line.pricingEvidence.rateCardVersion,"2026-12-02.1");
 assert.equal(line.pricingEvidence.billingUnit,"video_second");
 assert.equal(line.pricingEvidence.sourceFingerprint,"a".repeat(64));
 assert.equal(line.pricingEvidence.totalMinor,80);
 assert.ok(Object.isFrozen(line.pricingEvidence));
 assert.match(result.quote.quoteHash,/^[a-f0-9]{64}$/);
});
 
test("rejects unverified or financially inconsistent rate-card evidence before quote approval",async()=>{
 const invalid={rateCardVersion:"2026-12-02.1",billingUnit:"video_second",sourceType:"provider_pricing",verificationStatus:"admin_attested",
  sourceReference:"bad",sourceUrl:"https://example.com",sourceCheckedAt:"2026-12-02T10:00:00.000Z",
  sourceFingerprint:"a".repeat(64),effectiveFrom:"2026-12-01T00:00:00.000Z",effectiveTo:null,
  currency:"USD",subtotalMinor:80,minimumGenerationMinor:80,totalMinor:80,
  lines:[{dimension:"video",quantity:1,rateMinor:80,amountMinor:80}]};
 const f=fixture({quoteNode:async({nodeId})=>nodeId==="prompt"?null:{
  provider:"runway",model:"seedance2_5",currency:"USD",estimatedAmount:"0.800000",request:{model:"seedance2_5"},pricingEvidence:invalid
 }});
 await assert.rejects(()=>f.service(input),e=>e.code==="WORKFLOW_FINANCIAL_QUOTE_EVIDENCE_INVALID");
});
 
test("does not invent or issue provider budget approvals",async()=>{
 const f=fixture({resolveApprovedBudget:async()=>null});
 await assert.rejects(()=>f.service(input),error=>error.code==="WORKFLOW_PROVIDER_BUDGET_APPROVAL_REQUIRED");
});

test("rejects an approval that is below the provider estimate",async()=>{
 const f=fixture({resolveApprovedBudget:async()=>({approvalId:approvalA,approvedMaxAmount:"0.10",expiresAt:"2026-12-01T12:20:00.000Z"})});
 await assert.rejects(()=>f.service(input),error=>error.code==="WORKFLOW_PROVIDER_BUDGET_APPROVAL_INSUFFICIENT");
});

test("rejects expired approvals and mismatched snapshot hashes",async()=>{
 const expired=fixture({resolveApprovedBudget:async()=>({approvalId:approvalA,approvedMaxAmount:"2.00",expiresAt:"2026-12-01T11:59:59.000Z"})});
 await assert.rejects(()=>expired.service(input),error=>error.code==="WORKFLOW_PROVIDER_BUDGET_APPROVAL_EXPIRED");
 await assert.rejects(()=>fixture().service({...input,snapshotHash:"f".repeat(64)}),error=>error.code==="WORKFLOW_SNAPSHOT_HASH_MISMATCH");
});

test("requires every run-plan node exactly once and at least one billable quote",async()=>{
 const f=fixture();
 await assert.rejects(()=>f.service({...input,nodes:nodes.slice(1)}),error=>error.code==="WORKFLOW_FINANCIAL_QUOTE_NODES_INVALID");
 const empty=fixture({quoteNode:async()=>null});
 await assert.rejects(()=>empty.service(input),error=>error.code==="WORKFLOW_FINANCIAL_QUOTE_EMPTY");
});

test("rejects invalid credit policy output and malformed provider estimates",async()=>{
 const invalidCredits=fixture({creditsForUsd:async()=>0});
 await assert.rejects(()=>invalidCredits.service(input),error=>error.code==="WORKFLOW_FINANCIAL_CREDIT_QUOTE_INVALID");
 const invalidProvider=fixture({quoteNode:async()=>({provider:"unknown provider",model:"x",currency:"USD",estimatedAmount:1,request:{}})});
 await assert.rejects(()=>invalidProvider.service(input),error=>error.code==="WORKFLOW_FINANCIAL_QUOTE_ADAPTER_INVALID");
});

test("rejects non-JSON and oversized provider request snapshots",async()=>{
 const tooLarge=fixture({quoteNode:async()=>({provider:"runway",model:"seedance-2.5",currency:"USD",estimatedAmount:1,request:{prompt:"x".repeat(300_000)}})});
 await assert.rejects(()=>tooLarge.service(input),error=>error.code==="WORKFLOW_FINANCIAL_QUOTE_ADAPTER_INVALID");
});

test("campaign customer-price credits are reserved independently of provider-cost approvals",async()=>{
 const f=fixture({creditsForUsd:async()=>7});
 const result=await f.service({...input,creditReservation:{kind:"campaign_customer_price",credits:900}});
 assert.equal(result.quote.reservedCredits,900);
 assert.equal(result.quote.quoteSnapshot.totalProviderAmount,"1.375000");
 assert.equal(result.quote.quoteSnapshot.creditReservationKind,"campaign_customer_price");
});
test("rejects untrusted or malformed campaign customer-credit reservation overrides",async()=>{
 const f=fixture();
 await assert.rejects(()=>f.service({...input,creditReservation:{kind:"provider_cost",credits:900}}),error=>error.code==="WORKFLOW_FINANCIAL_CREDIT_QUOTE_INVALID");
 await assert.rejects(()=>f.service({...input,creditReservation:{kind:"campaign_customer_price",credits:0}}),error=>error.code==="WORKFLOW_FINANCIAL_CREDIT_QUOTE_INVALID");
});

test("campaign reservation quote time keeps durable financial admission hashes stable across acceptance retries",async()=>{
 const quotedAt="2026-12-01T12:00:00.000Z";
 const first=fixture({clock:()=>new Date("2026-12-01T12:01:00.000Z")});
 const second=fixture({clock:()=>new Date("2026-12-01T12:05:00.000Z")});
 const reservation={kind:"campaign_customer_price",credits:900,quotedAt};
 const a=await first.service({...input,creditReservation:reservation});
 const b=await second.service({...input,creditReservation:reservation});
 assert.equal(a.quote.quoteHash,b.quote.quoteHash);
 assert.equal(a.quote.expiresAt,b.quote.expiresAt);
 assert.equal(a.quote.expiresAt,"2026-12-01T12:20:00.000Z");
});
