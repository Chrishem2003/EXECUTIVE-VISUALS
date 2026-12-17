import test from "node:test";
import assert from "node:assert/strict";
import {simulateSubscriptionAllowances,PROPOSED_SUBSCRIPTION_PLANS} from "../subscription-allowance-profitability.mjs";

const base={
 targetGrossMarginBps:7000,paymentFeeBps:350,fixedPaymentFeeMinor:30,
 refundReserveBps:200,supportReserveMinor:20,infrastructureReserveMinor:30
};
const evidence={
 status:"verified_measured",approved:false,source:"reconciled provider usage ledger",
 rateCardVersion:"runway-2026-11-v1",sampleJobs:100,sampleCredits:50000,totalProviderCostMinor:1000,evidenceDigest:"b".repeat(64),
 periodStart:"2026-10-01T00:00:00.000Z",periodEnd:"2026-11-01T00:00:00.000Z",
 sampleActiveAccounts:20,p95ProviderCostPerActiveAccountMinor:1000
};

test("uses the four fixed-price tiers but leaves allowances unset without approved measured cost evidence",()=>{
 const result=simulateSubscriptionAllowances(base);
 assert.deepEqual(PROPOSED_SUBSCRIPTION_PLANS.map(p=>p.monthlyPriceMinor),[900,2900,7900,19900]);
 assert.equal(result.estimateType,"scenario_forecast_not_actual");
 assert.equal(result.creditAllowanceCalculated,false);
 assert.deepEqual(result.plans.map(p=>p.estimatedIncludedCredits),[null,null,null,null]);
 assert.ok(result.plans.every(p=>p.publishable===false&&p.allowanceStatus==="awaiting_approved_cost_evidence"));
});

test("applies VAT to percentage and fixed payment fees before calculating contribution",()=>{
 const result=simulateSubscriptionAllowances({...base,paymentFeeVatBps:1800,plans:[{planCode:"professional_creator",name:"Professional Creator",monthlyPriceMinor:2900,currency:"USD"}]});
 assert.equal(result.plans[0].paymentFeeMinor,156);
 assert.equal(result.assumptions.paymentFeeVatBps,1800);
 assert.equal(result.plans[0].publishable,false);
});

test("calculates conservative credit scenarios from verified evidence while keeping plans unpublished",()=>{
 const result=simulateSubscriptionAllowances({...base,providerCostPerCustomerCreditMinor:2,costEvidence:evidence});
 assert.equal(result.creditAllowanceCalculated,true);
 assert.deepEqual(result.plans.map(p=>p.estimatedIncludedCredits),[98,381,500,500]);
 assert.deepEqual(result.plans.map(p=>p.accountProviderSpendCapMinor),[196,763,1000,1000]);
 assert.ok(result.plans.every(p=>p.approvalPacket?.proposal.costEvidence.p95ProviderCostPerActiveAccountMinor===1000));
 assert.deepEqual(result.plans.map(p=>p.providerCostBudgetMinor),[196,763,2180,5582]);
 assert.ok(result.plans.every(p=>p.publishable===false));
 assert.equal(result.costEvidence.status,"verified_measured");
 assert.equal(result.costEvidence.approved,false);
 assert.equal(result.costEvidence.rateCardVersion,"runway-2026-11-v1");
});

test("rejects a subscription unit-cost assumption below the invoice-backed measured average",()=>{
 const higherMeasuredCost={...evidence,totalProviderCostMinor:100001};
 assert.throws(()=>simulateSubscriptionAllowances({
  ...base,providerCostPerCustomerCreditMinor:2,costEvidence:higherMeasuredCost
 }),{code:"SUBSCRIPTION_ECONOMICS_EVIDENCE_INVALID"});
 const conservative=simulateSubscriptionAllowances({
  ...base,providerCostPerCustomerCreditMinor:3,costEvidence:higherMeasuredCost
 });
 assert.equal(conservative.costEvidence.minimumMeasuredCostPerCreditMinor,3);
 assert.ok(conservative.plans.every(plan=>plan.publishable===false));
});

test("rejects stale and future-dated invoice evidence before calculating allowances",()=>{
 const now=()=>new Date("2026-12-16T00:00:00.000Z");
 for(const stale of [{periodStart:"2026-05-01T00:00:00.000Z",periodEnd:"2026-08-01T00:00:00.000Z"},{periodEnd:"2026-12-17T00:00:00.000Z"}]){
  assert.throws(()=>simulateSubscriptionAllowances({...base,now,providerCostPerCustomerCreditMinor:2,costEvidence:{...evidence,...stale}}),
   {code:"SUBSCRIPTION_ECONOMICS_EVIDENCE_STALE"});
 }
 const fresh=simulateSubscriptionAllowances({...base,now,providerCostPerCustomerCreditMinor:2,costEvidence:evidence});
 assert.equal(fresh.costEvidence.status,"verified_measured");
});

test("rejects approval-marked, incomplete or time-inverted cost evidence",()=>{
 for(const costEvidence of [
  {...evidence,approved:true},
  {...evidence,status:"forecast"},
  {...evidence,source:""},
  {...evidence,rateCardVersion:""},
  {...evidence,sampleJobs:0},
  {...evidence,evidenceDigest:"bad"},
  {...evidence,totalProviderCostMinor:0},
  {...evidence,periodEnd:evidence.periodStart}
 ]){
  assert.throws(()=>simulateSubscriptionAllowances({...base,providerCostPerCustomerCreditMinor:2,costEvidence}),
   {code:"SUBSCRIPTION_ECONOMICS_EVIDENCE_INVALID"});
 }
});

test("rejects missing or impossible financial assumptions and malformed plan definitions",()=>{
 assert.throws(()=>simulateSubscriptionAllowances({paymentFeeBps:350}),{code:"SUBSCRIPTION_ECONOMICS_INPUT_INVALID"});
 assert.throws(()=>simulateSubscriptionAllowances({...base,targetGrossMarginBps:10000}),{code:"SUBSCRIPTION_ECONOMICS_INPUT_INVALID"});
 assert.throws(()=>simulateSubscriptionAllowances({...base,paymentFeeBps:9000,refundReserveBps:2000}),{code:"SUBSCRIPTION_ECONOMICS_INPUT_INVALID"});
 assert.throws(()=>simulateSubscriptionAllowances({...base,plans:[{...PROPOSED_SUBSCRIPTION_PLANS[0],currency:"UGX"}]}),{code:"SUBSCRIPTION_ECONOMICS_INPUT_INVALID"});
 assert.throws(()=>simulateSubscriptionAllowances({...base,plans:[PROPOSED_SUBSCRIPTION_PLANS[0],PROPOSED_SUBSCRIPTION_PLANS[0]]}),{code:"SUBSCRIPTION_ECONOMICS_INPUT_INVALID"});
 assert.throws(()=>simulateSubscriptionAllowances({...base,providerCostPerCustomerCreditMinor:0,costEvidence:evidence}),{code:"SUBSCRIPTION_ECONOMICS_INPUT_INVALID"});
});

test("ceil-rounds payment and refund reserves and never returns a negative provider budget",()=>{
 const result=simulateSubscriptionAllowances({
  plans:[{planCode:"starter_creator",name:"Starter",monthlyPriceMinor:900,currency:"USD"}],
  targetGrossMarginBps:9000,paymentFeeBps:1000,fixedPaymentFeeMinor:100,
  refundReserveBps:1000,supportReserveMinor:1000,infrastructureReserveMinor:1000
 });
 const [plan]=result.plans;
 assert.equal(plan.paymentFeeMinor,190);
 assert.equal(plan.refundReserveMinor,90);
 assert.equal(plan.providerCostBudgetMinor,0);
 assert.equal(plan.estimatedIncludedCredits,null);
});


test("does not calculate or approve included credits without twenty-account p95 cost evidence",()=>{
 const withoutP95={...evidence};
 delete withoutP95.sampleActiveAccounts;
 delete withoutP95.p95ProviderCostPerActiveAccountMinor;
 const result=simulateSubscriptionAllowances({...base,providerCostPerCustomerCreditMinor:2,costEvidence:withoutP95});
 assert.equal(result.creditAllowanceCalculated,false);
 assert.ok(result.plans.every(plan=>plan.estimatedIncludedCredits===null));
 assert.ok(result.plans.every(plan=>plan.approvalPacket===null));
 assert.ok(result.plans.every(plan=>plan.allowanceStatus==="awaiting_p95_account_cost_evidence"));
});

test("rejects malformed or impossible p95 active-account evidence",()=>{
 for(const changes of [
  {sampleActiveAccounts:4},
  {p95ProviderCostPerActiveAccountMinor:0},
  {p95ProviderCostPerActiveAccountMinor:1001}
 ]){
  assert.throws(()=>simulateSubscriptionAllowances({...base,providerCostPerCustomerCreditMinor:2,costEvidence:{...evidence,...changes}}),
   {code:"SUBSCRIPTION_ECONOMICS_EVIDENCE_INVALID"});
 }
});
