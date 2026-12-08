import test from "node:test";
import assert from "node:assert/strict";
import {createNeonWorkflowProviderCostSettlementResolver} from "../neon-workflow-provider-cost-settlement.mjs";

const owner="123e4567-e89b-42d3-a456-426614174000";
const project="223e4567-e89b-42d3-a456-426614174000";
const runId="323e4567-e89b-42d3-a456-426614174000";
const jobId="423e4567-e89b-42d3-a456-426614174000";
const approvalA="523e4567-e89b-42d3-a456-426614174000";
const approvalB="623e4567-e89b-42d3-a456-426614174000";
const hash="a".repeat(64);
const fingerprint="b".repeat(64);
function reservation({nodeId="video",provider="runway",model="seedance2_5",approvalId=approvalA,amount="2.000000"}={}){
 return {nodeId,provider,model,currency:"USD",requestHash:hash,approvalId,reservedAmount:amount,
  pricingEvidence:{rateCardVersion:"2026-12-02.1",sourceFingerprint:fingerprint}};
}
function context({reservations=[reservation()],reservedCredits=300}={}){
 return {state:"reserved",currency:"USD",reservedCredits,quoteHash:"c".repeat(64),projectId:project,
  quoteSnapshot:{providerLines:reservations.map(line=>({...line}))},providerReservations:reservations};
}
function fixture({resolveProviderEvidence=null,creditsForUsd=async({amountMicros})=>Math.ceil(amountMicros/10000)}={}){
 const calls=[];
 const resolver=createNeonWorkflowProviderCostSettlementResolver({
  resolveProviderEvidence:resolveProviderEvidence||(async({reservation:line,quoteLine})=>{
   calls.push({line,quoteLine});
   return {actualAmount:"1.250000",evidenceType:"provider_task_receipt",
    evidenceReference:"provider://runway/tasks/task-123",evidenceId:"receipt-123",providerTaskId:"task-123"};
  }),
  creditsForUsd
 });
 return{resolver,calls};
}
const base={run:{id:runId,ownerId:owner,projectId:project},job:{id:jobId,owner_id:owner},financialContext:context(),
 outputs:{video:{providerTaskId:"task-123"}},checkpoints:[],status:"completed",output:{video:{ok:true}}};

test("settles deterministic zero-cost workflows without provider evidence or customer credits",async()=>{
 const zeroContext={state:"reserved",currency:"USD",reservedCredits:0,quoteHash:"c".repeat(64),projectId:project,
  quoteSnapshot:{providerLines:[],reservedCredits:0,totalProviderAmount:"0.000000",totalProviderAmountMicros:0},providerReservations:[]};
 const f=fixture();
 const result=await f.resolver({...base,financialContext:zeroContext,outputs:{branch:{true:"ready"},export:{assetId:"asset-1"}},checkpoints:[],
  status:"completed",output:{branch:{true:"ready"},export:{assetId:"asset-1"}}});
 assert.deepEqual(result,{actualCredits:0,providerEvidence:[]});
});

test("rejects provider submission evidence when a workflow has no billable reservation",async()=>{
 const zeroContext={state:"reserved",currency:"USD",reservedCredits:0,quoteHash:"c".repeat(64),projectId:project,
  quoteSnapshot:{providerLines:[],reservedCredits:0,totalProviderAmount:"0.000000",totalProviderAmountMicros:0},providerReservations:[]};
 const f=fixture();
 await assert.rejects(f.resolver({...base,financialContext:zeroContext,outputs:{video:{providerTaskId:"unreserved-task"}},
  checkpoints:[],status:"completed"}),error=>error.code==="WORKFLOW_UNQUOTED_PROVIDER_OPERATION");
});

test("reconciles one independently verified provider receipt against its immutable reservation",async()=>{
 const f=fixture();
 const result=await f.resolver(base);
 assert.equal(result.actualCredits,125);
 assert.equal(result.providerEvidence.length,1);
 assert.deepEqual(result.providerEvidence[0],{nodeId:"video",provider:"runway",model:"seedance2_5",currency:"USD",
  actualAmount:"1.250000",evidenceType:"provider_task_receipt",
  evidenceReference:"provider://runway/tasks/task-123",evidenceId:"receipt-123",providerTaskId:"task-123"});
 assert.equal(f.calls.length,1);
 assert.equal(f.calls[0].quoteLine.pricingEvidence.sourceFingerprint,fingerprint);
});

test("settles every admitted provider node exactly once and converts the aggregate actual cost",async()=>{
 const reservations=[reservation(),reservation({nodeId:"image",provider:"google",model:"nano-banana-2",approvalId:approvalB,amount:"1.000000"})];
 const f=fixture({resolveProviderEvidence:async({reservation:line})=>({
  actualAmount:line.nodeId==="video"?"1.250000":"0.500000",evidenceType:"provider_usage_reconciliation",
  evidenceReference:"usage://"+line.nodeId,evidenceId:"usage-"+line.nodeId,providerTaskId:"task-"+line.nodeId
 })});
 const result=await f.resolver({...base,financialContext:context({reservations})});
 assert.equal(result.actualCredits,175);
 assert.deepEqual(result.providerEvidence.map(x=>x.nodeId),["video","image"]);
});

test("requires independently verified no-charge evidence rather than inferring it from a missing output",async()=>{
 let creditCalls=0;
 const f=fixture({resolveProviderEvidence:async()=>({actualAmount:"0",evidenceType:"verified_no_submission",
  evidenceReference:"audit://provider-no-submission/123",evidenceId:"no-submit-123"}) ,
  creditsForUsd:async()=>{creditCalls++;return 1;}});
 const result=await f.resolver({...base,status:"failed",output:null,error:{code:"PROVIDER_NOT_SUBMITTED"}});
 assert.equal(result.actualCredits,0);
 assert.equal(result.providerEvidence[0].actualAmount,"0.000000");
 assert.equal(creditCalls,0);
});

test("fails closed when evidence is missing, over reservation, or has no provider task receipt",async()=>{
 await assert.rejects(fixture({resolveProviderEvidence:async()=>null}).resolver(base),e=>e.code==="WORKFLOW_PROVIDER_EVIDENCE_MISSING");
 await assert.rejects(fixture({resolveProviderEvidence:async()=>({actualAmount:"2.000001",evidenceType:"provider_task_receipt",evidenceReference:"invoice",evidenceId:"r",providerTaskId:"task"})}).resolver(base),e=>e.code==="WORKFLOW_PROVIDER_ACTUAL_COST_EXCEEDS_RESERVATION");
 await assert.rejects(fixture({resolveProviderEvidence:async()=>({actualAmount:"1",evidenceType:"provider_invoice",evidenceReference:"invoice",evidenceId:"r"})}).resolver(base),e=>e.code==="WORKFLOW_PROVIDER_TASK_RECEIPT_REQUIRED");
});

test("rejects mismatched scope, duplicate evidence IDs and non-zero no-charge receipts",async()=>{
 await assert.rejects(fixture({resolveProviderEvidence:async()=>({nodeId:"other",actualAmount:"1",evidenceType:"provider_task_receipt",evidenceReference:"x",evidenceId:"r",providerTaskId:"t"})}).resolver(base),e=>e.code==="WORKFLOW_PROVIDER_EVIDENCE_SCOPE_MISMATCH");
 const reservations=[reservation(),reservation({nodeId:"image",provider:"google",model:"nano-banana-2",approvalId:approvalB})];
 await assert.rejects(fixture({resolveProviderEvidence:async()=>({actualAmount:"1",evidenceType:"provider_task_receipt",evidenceReference:"x",evidenceId:"same",providerTaskId:"t"})}).resolver({...base,financialContext:context({reservations})}),e=>e.code==="WORKFLOW_PROVIDER_EVIDENCE_DUPLICATE");
 await assert.rejects(fixture({resolveProviderEvidence:async()=>({actualAmount:"0.01",evidenceType:"verified_no_charge_failure",evidenceReference:"x",evidenceId:"r"})}).resolver(base),e=>e.code==="WORKFLOW_NO_CHARGE_EVIDENCE_HAS_COST");
});

test("rejects inconsistent immutable quote lines and credit settlement above the reserved amount",async()=>{
 const broken=context();
 broken.quoteSnapshot.providerLines[0].requestHash="d".repeat(64);
 await assert.rejects(fixture().resolver({...base,financialContext:broken}),e=>e.code==="WORKFLOW_FINANCIAL_CONTEXT_MISMATCH");
 await assert.rejects(fixture({creditsForUsd:async()=>301}).resolver(base),e=>e.code==="WORKFLOW_ACTUAL_CREDIT_OVER_RESERVATION");
 await assert.rejects(fixture({creditsForUsd:async()=>0}).resolver(base),e=>e.code==="WORKFLOW_ACTUAL_CREDIT_OVER_RESERVATION");
});

test("requires the exact reserved context, terminal status and both trusted callbacks",async()=>{
 assert.throws(()=>createNeonWorkflowProviderCostSettlementResolver({}),/authoritative provider-evidence resolver/);
 assert.throws(()=>createNeonWorkflowProviderCostSettlementResolver({resolveProviderEvidence:async()=>null}),/shared server-side USD-to-credit policy/);
 await assert.rejects(fixture().resolver({...base,status:"running"}),e=>e.code==="WORKFLOW_FINANCIAL_CONTEXT_INVALID");
 await assert.rejects(fixture().resolver({...base,financialContext:{...base.financialContext,state:"settled"}}),e=>e.code==="WORKFLOW_FINANCIAL_CONTEXT_INVALID");
});
