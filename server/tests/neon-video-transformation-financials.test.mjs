import test from "node:test";
import assert from "node:assert/strict";
import { createNeonVideoTransformationFinancials } from "../neon-video-transformation-financials.mjs";

const owner="11111111-1111-4111-8111-111111111111";
const project="22222222-2222-4222-8222-222222222222";
const jobId="33333333-3333-4333-8333-333333333333";
const taskId="44444444-4444-4444-8444-444444444444";
const planId="55555555-5555-4555-8555-555555555555";
const leaseToken="66666666-6666-4666-8666-666666666666";
const reservationId="77777777-7777-4777-8777-777777777777";
const creditReservationId="88888888-8888-4888-8888-888888888888";
const settlementId="99999999-9999-4999-8999-999999999999";
const ledgerId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const job={id:jobId,owner_id:owner,project_id:project};
const lease={jobId,workerId:"worker-transform",leaseToken};
const plan={id:planId};
const task={id:taskId};
const adapter={id:"runway:aleph2",provider:"runway",model:"aleph2"};
const approval={approvedBudgetMicros:2_000_000,currency:"USD",approvedCustomerCredits:200,estimatedCustomerCredits:100,customerCreditPolicyVersion:"neon-customer-credit-v1",customerCreditsPerUsd:100};
function quote({currency,amountMicros}){
 if(currency!=="USD"||!Number.isSafeInteger(amountMicros)||amountMicros<0)throw Object.assign(new Error("invalid"),{code:"VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID"});
 return Math.ceil(amountMicros*100/1_000_000);
}
Object.defineProperties(quote,{creditsPerUsd:{value:100},policyVersion:{value:"neon-customer-credit-v1"}});
function fixture(rowsBySql={}){
 const calls=[];
 const pool={query:async(sql,values=[])=>{
  calls.push({sql,values});
  for(const [needle,rows] of Object.entries(rowsBySql))if(sql.includes(needle))return {rows};
  throw new Error("Unexpected SQL: "+sql);
 }};
 return {financials:createNeonVideoTransformationFinancials({pool,quoteCustomerCredits:quote}),calls};
}
const customerCreditQuote={credits:200,creditsPerUsd:100,policyVersion:"neon-customer-credit-v1"};

test("reserves the server-recomputed customer credits against the exact approved provider budget",async()=>{
 const {financials,calls}=fixture({"reserve_video_transformation_customer_credits_v1":[{
  reservation_id:reservationId,credit_reservation_id:creditReservationId,available_credits:800,replayed:false
 }]});
 const result=await financials.reserve({job,plan,task,adapter,approval,customerCreditQuote,lease});
 assert.equal(result.reserved,true);
 assert.equal(result.reservedCredits,200);
 assert.equal(result.availableCredits,800);
 assert.equal(result.replayed,false);
 assert.equal(calls.length,1);
 assert.equal(calls[0].values[11],2_000_000);
 assert.equal(calls[0].values[12],200);
 assert.equal(JSON.parse(calls[0].values[14]).policyVersion,"neon-customer-credit-v1");
});

test("rejects a caller-supplied customer-credit quote that differs from the server policy",async()=>{
 const {financials,calls}=fixture();
 await assert.rejects(()=>financials.reserve({job,plan,task,adapter,approval,
  customerCreditQuote:{...customerCreditQuote,credits:199},lease}),
  error=>error.code==="VIDEO_CUSTOMER_CREDIT_QUOTE_INVALID");
 assert.equal(calls.length,0);
});

test("settles verified actual provider cost with the same customer-credit policy and immutable evidence",async()=>{
 const {financials,calls}=fixture({"settle_video_transformation_customer_credits_v1":[{
  settlement_id:settlementId,ledger_entry_id:ledgerId,balance:650,adjustment:50,replayed:false
 }]});
 const result=await financials.settle({job,taskId,providerTaskId:"provider-task-1",provider:"runway",model:"aleph2",
  actualCostMicros:1_500_000,currency:"USD",customerCreditPolicyVersion:"neon-customer-credit-v1",customerCreditsPerUsd:100,evidenceReference:"usage-evidence-1",evidenceId:"usage-evidence-1",lease});
 assert.equal(result.settled,true);
 assert.equal(result.settlementId,settlementId);
 assert.equal(result.ledgerEntryId,ledgerId);
 assert.equal(result.actualCredits,150);
 assert.equal(calls[0].values[6],1_500_000);
 assert.equal(calls[0].values[7],150);
 assert.equal(JSON.parse(calls[0].values[8]).providerTaskId,"provider-task-1");
 assert.equal(JSON.parse(calls[0].values[8]).customerCreditPolicyVersion,"neon-customer-credit-v1");
 assert.equal(JSON.parse(calls[0].values[8]).customerCreditsPerUsd,100);
});

test("supports fully refunded provider cost as a zero-credit settlement",async()=>{
 const {financials,calls}=fixture({"settle_video_transformation_customer_credits_v1":[{
  settlement_id:settlementId,ledger_entry_id:null,balance:500,adjustment:200,replayed:false
 }]});
 const result=await financials.settle({job,taskId,providerTaskId:"provider-task-1",provider:"runway",model:"aleph2",
  actualCostMicros:0,currency:"USD",customerCreditPolicyVersion:"neon-customer-credit-v1",customerCreditsPerUsd:100,evidenceReference:"fully-refunded",evidenceId:"fully-refunded",lease});
 assert.equal(result.actualCredits,0);
 assert.equal(result.ledgerEntryId,null);
 assert.equal(calls[0].values[7],0);
});

test("releases only verified pre-submission reservations and never fabricates a refund",async()=>{
 const {financials,calls}=fixture({"release_unsubmitted_video_transformation_credits_v1":[{
  release_id:settlementId,released:true,balance:1000
 }]});
 const result=await financials.releaseVerified({job,lease,code:"RUNWAY_REJECTED_BEFORE_TASK"});
 assert.equal(result.released,true);
 assert.equal(result.releaseId,settlementId);
 assert.equal(JSON.parse(calls[0].values[5]).evidenceType,"verified_no_submission");
});


test("records final provider cost for failed tasks and accounts for budget overruns",async()=>{
 const {financials,calls}=fixture({"record_video_transformation_terminal_cost_v1":[{
  cost_receipt_id:settlementId,actual_amount_micros:2_500_000,budget_overrun_micros:500_000,replayed:false
 }]});
 const result=await financials.recordTerminalCost({job,taskId,providerTaskId:"provider-task-1",provider:"runway",model:"aleph2",
  providerStatus:"failed",actualCostMicros:2_500_000,currency:"USD",evidenceReference:"task-cost-evidence",
  evidenceId:"task-cost-evidence",lease});
 assert.equal(result.recorded,true);
 assert.equal(result.costReceiptId,settlementId);
 assert.equal(result.actualCostMicros,2_500_000);
 assert.equal(result.budgetOverrunMicros,500_000);
 const proof=JSON.parse(calls[0].values[7]);
 assert.equal(proof.evidenceType,"provider_task_cost");
 assert.equal(proof.status,"failed");
 assert.equal(proof.providerTaskId,"provider-task-1");
});

test("releases a failed task reservation only when final provider cost is exactly zero",async()=>{
 const {financials,calls}=fixture({
  "release_unsubmitted_video_transformation_credits_v1":[{release_id:null,released:false,balance:800}],
  "release_zero_cost_failed_video_transformation_credits_v1":[{release_id:settlementId,released:true,balance:1000,replayed:false}]
 });
 const result=await financials.releaseVerified({job,lease,code:"VIDEO_TRANSFORM_PROVIDER_FAILED",taskId});
 assert.equal(result.released,true);
 assert.equal(result.releaseId,settlementId);
 assert.equal(result.reason,"verified_zero_provider_cost");
 assert.equal(calls.length,2);
 assert.equal(JSON.parse(calls[1].values[5]).evidenceType,"verified_zero_provider_cost");
});

test("reports all required migration and RPC readiness signals",async()=>{
 const {financials}=fixture({
  "get_video_transformation_financial_readiness_v1":[{
   reservation_table_ready:true,cost_ledger_ready:true,settlement_receipt_ready:true,
   reserve_rpc_ready:true,settle_rpc_ready:true,release_rpc_ready:true
  }],
  "get_video_transformation_failure_reconciliation_readiness_v1":[{
   cost_record_rpc_ready:true,zero_cost_release_rpc_ready:true,cost_recorded_state_ready:true,multi_action_receipts_ready:true
  }]
 });
 const result=await financials.checkReadiness();
 assert.equal(result.ready,true);
});
