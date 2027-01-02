import test from "node:test";
import assert from "node:assert/strict";
import {compareCommercialProductionCandidates,evaluateProductionEntitlement,parseVideoModelQualityEvidence,quoteCustomerCredits,resolveCustomerCreditPolicy} from "../customer-credit-economics.mjs";

const policy={currency:"USD",creditValueMinor:1,minorUnitsPerMajor:100,targetMarginBps:6000,paymentFeeBps:300,retryReserveBps:500,infrastructureReserveBps:300,fixedPaymentFeeMinor:30,pricingVersion:"test-v1"};
const providerQuote={available:true,estimated:true,currency:"USD",amount:2.35,pricing:{sourceUrl:"https://provider.example/pricing"}};

test("converts a provider estimate to a rounded-up customer credit quote with reserves and margin",()=>{
 const quote=quoteCustomerCredits(providerQuote,policy);
 assert.equal(quote.available,true);
 assert.equal(quote.billable,false);
 assert.equal(quote.authorizationRequired,true);
 assert.equal(quote.providerCostMinor,235);
 assert.equal(quote.retryReserveMinor,12);
 assert.equal(quote.infrastructureReserveMinor,8);
 assert.equal(quote.fullyLoadedCostMinor,255);
 assert.ok(quote.customerCredits>quote.providerCostMinor);
 assert.ok(quote.estimatedMarginBps>=6000);
 assert.equal(quote.pricingVersion,"test-v1");
});

test("rounds fractional provider estimates upward instead of understating delivery cost",()=>{
 const fractional=quoteCustomerCredits({...providerQuote,amount:2.3500001},policy);
 assert.equal(fractional.available,true);
 assert.equal(fractional.providerCostMinor,236);
 const subMicro=quoteCustomerCredits({...providerQuote,amount:0.0000001},policy);
 assert.equal(subMicro.available,true);
 assert.equal(subMicro.providerCostMinor,1);
 assert.ok(fractional.estimatedMarginBps>=policy.targetMarginBps);
});

test("uses decimal-safe upward rounding for exponent and sub-micro provider amounts",()=>{
 const scientific=quoteCustomerCredits({...providerQuote,amount:1e-7},policy);
 assert.equal(scientific.available,true);
 assert.equal(scientific.providerCostMinor,1);
 const decimal=quoteCustomerCredits({...providerQuote,amount:2.3500001},policy);
 assert.equal(decimal.available,true);
 assert.equal(decimal.providerCostMinor,236);
 const tiny=quoteCustomerCredits({...providerQuote,amount:1e-100},policy);
 assert.equal(tiny.available,true);
 assert.equal(tiny.providerCostMinor,1);
 const zero=quoteCustomerCredits({...providerQuote,amount:0},policy);
 assert.equal(zero.available,true);
 assert.equal(zero.providerCostMinor,0);
});

test("fails closed when provider rates or customer credit pricing are unavailable",()=>{
 assert.equal(quoteCustomerCredits({...providerQuote,available:false},policy).available,false);
 assert.equal(quoteCustomerCredits(providerQuote,null).available,false);
 assert.match(quoteCustomerCredits(providerQuote,{...policy,currency:"UGX"}).reason,/currency/);
 assert.equal(resolveCustomerCreditPolicy({}).configured,false);
 assert.equal(resolveCustomerCreditPolicy({
  CUSTOMER_CREDIT_CURRENCY:"USD",
  CUSTOMER_CREDIT_VALUE_MINOR:"1",CUSTOMER_CREDIT_MINOR_UNITS_PER_MAJOR:"100",
  CUSTOMER_CREDIT_TARGET_MARGIN_BPS:"6000",CUSTOMER_CREDIT_PAYMENT_FEE_BPS:"300",
  CUSTOMER_CREDIT_RETRY_RESERVE_BPS:"500",CUSTOMER_CREDIT_INFRA_RESERVE_BPS:"300",
  CUSTOMER_CREDIT_FIXED_PAYMENT_FEE_MINOR:"30",CUSTOMER_CREDIT_PRICING_VERSION:"v1"
 }).configured,true);
});

test("rejects impossible margin, malformed money and unsafe quantities",()=>{
 assert.equal(quoteCustomerCredits(providerQuote,{...policy,targetMarginBps:9500}).available,false);
 assert.equal(quoteCustomerCredits({...providerQuote,amount:NaN},policy).available,false);
 assert.equal(quoteCustomerCredits(providerQuote,{...policy,creditValueMinor:0}).available,false);
});

test("subscription entitlement checks are server-snapshot based and fail closed",()=>{
 const now=()=>new Date("2026-12-17T12:00:00.000Z");
 const subscription={status:"active",plan_code:"studio",plan_version:1,current_period_end:"2027-01-01T00:00:00.000Z",entitlements_snapshot:{ai_generation:true,max_video_seconds:30,allowed_resolutions:["720p"]}};
 assert.equal(evaluateProductionEntitlement({subscription,now,request:{durationSeconds:20,resolution:"720p"},creditBalance:100}).allowed,true);
 assert.equal(evaluateProductionEntitlement({subscription:{...subscription,status:"past_due"},now,request:{durationSeconds:5}}).code,"SUBSCRIPTION_REQUIRED");
 assert.equal(evaluateProductionEntitlement({subscription:{...subscription,entitlements_snapshot:{ai_generation:false}},now,request:{durationSeconds:5}}).code,"AI_GENERATION_NOT_INCLUDED");
 assert.equal(evaluateProductionEntitlement({subscription,now,request:{durationSeconds:31,resolution:"720p"}}).code,"PLAN_DURATION_LIMIT");
 assert.equal(evaluateProductionEntitlement({subscription,now,request:{durationSeconds:5,resolution:"4k"}}).code,"PLAN_RESOLUTION_LIMIT");
});

test("trusted quality evidence parser rejects client-shaped, duplicate, unverified and under-sampled records",()=>{
 const evidence=parseVideoModelQualityEvidence(JSON.stringify([
  {provider:"runway",model:"model-a",verified:true,sampleCount:40,qualityScore:0.95,p95LatencyMs:400,evaluationVersion:"eval-1",evidenceReference:"https://evidence.example/eval-1",evidenceSha256:"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},
  {provider:"runway",model:"model-a",verified:true,sampleCount:40,qualityScore:0.95,p95LatencyMs:400,evaluationVersion:"eval-1",evidenceReference:"https://evidence.example/eval-1",evidenceSha256:"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},
  {provider:"runway",model:"model-b",verified:false,sampleCount:100,qualityScore:0.99,p95LatencyMs:100,evaluationVersion:"eval-2",evidenceReference:"https://evidence.example/eval-2",evidenceSha256:"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"},
  {provider:"runway",model:"model-c",verified:true,sampleCount:4,qualityScore:0.99,p95LatencyMs:100,evaluationVersion:"eval-3",evidenceReference:"https://evidence.example/eval-3",evidenceSha256:"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"},
  {provider:"runway",model:"model-d",verified:true,sampleCount:40,qualityScore:0.95,p95LatencyMs:100,evaluationVersion:"eval-4",evidenceReference:"http://insecure.example/eval-4",evidenceSha256:"dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"}
 ]));
 assert.equal(evidence.configured,true);
 assert.equal(evidence.records.length,1);
 assert.equal(evidence.rejectedCount,4);
 assert.equal(parseVideoModelQualityEvidence("not-json").configured,false);
});

test("candidate recommendation requires measured quality evidence and never auto-routes",()=>{
 const result=compareCommercialProductionCandidates({candidates:[
  {id:"cheap-unproven",provider:"p",model:"a",creditQuote:{available:true,customerCredits:30},qualityEvidence:{verified:true,sampleCount:3,qualityScore:0.99,p95LatencyMs:100,evaluationVersion:"e1"}},
  {id:"qualified",provider:"p",model:"b",creditQuote:{available:true,customerCredits:50},qualityEvidence:{verified:true,sampleCount:50,qualityScore:0.95,p95LatencyMs:350,evaluationVersion:"e2"}},
  {id:"best-quality-costlier",provider:"p",model:"c",creditQuote:{available:true,customerCredits:60},qualityEvidence:{verified:true,sampleCount:60,qualityScore:0.98,p95LatencyMs:200,evaluationVersion:"e3"}}
 ]});
 assert.equal(result.mode,"recommendation_only");
 assert.equal(result.automaticRouting,false);
 assert.equal(result.recommended.id,"qualified");
 assert.equal(result.candidates.find(x=>x.id==="cheap-unproven").eligible,false);
});

test("no model is recommended without sufficient independent evaluation evidence",()=>{
 const result=compareCommercialProductionCandidates({candidates:[
  {id:"a",creditQuote:{available:true,customerCredits:10}},
  {id:"b",creditQuote:{available:true,customerCredits:20}}
 ]});
 assert.equal(result.recommended,null);
});


test("includes VAT on percentage and fixed payment fees in the general customer-credit quote",()=>{
 const vatPolicy={...policy,paymentFeeVatBps:1800};
 const quote=quoteCustomerCredits(providerQuote,vatPolicy);
 assert.equal(quote.available,true);
 assert.equal(quote.paymentFeeBps,300);
 assert.equal(quote.paymentFeeVatBps,1800);
 assert.equal(quote.effectivePaymentFeeBps,354);
 assert.equal(quote.fixedPaymentFeeMinor,30);
 assert.equal(quote.fixedPaymentFeeWithVatMinor,36);
 const expectedFee=Math.ceil(quote.customerPriceMinor*354/10000)+36;
 assert.equal(quote.estimatedPaymentFeeMinor,expectedFee);
 assert.ok(quote.estimatedMarginBps>=policy.targetMarginBps);
});

test("defaults absent payment-fee VAT to zero and rejects out-of-range VAT",()=>{
 const {paymentFeeVatBps,...legacyPolicy}=policy;
 assert.equal(quoteCustomerCredits(providerQuote,legacyPolicy).paymentFeeVatBps,0);
 assert.equal(quoteCustomerCredits(providerQuote,{...policy,paymentFeeVatBps:5001}).available,false);
 assert.equal(quoteCustomerCredits(providerQuote,{...policy,targetMarginBps:9200,paymentFeeVatBps:1800}).available,false,
  "VAT-inclusive payment fees that breach the margin ceiling must fail closed");
 assert.equal(resolveCustomerCreditPolicy({
  CUSTOMER_CREDIT_CURRENCY:"USD",CUSTOMER_CREDIT_VALUE_MINOR:"1",CUSTOMER_CREDIT_MINOR_UNITS_PER_MAJOR:"100",
  CUSTOMER_CREDIT_TARGET_MARGIN_BPS:"6000",CUSTOMER_CREDIT_PAYMENT_FEE_BPS:"300",
  CUSTOMER_CREDIT_RETRY_RESERVE_BPS:"500",CUSTOMER_CREDIT_INFRA_RESERVE_BPS:"300",
  CUSTOMER_CREDIT_FIXED_PAYMENT_FEE_MINOR:"30",CUSTOMER_CREDIT_PRICING_VERSION:"v1"
 }).policy.paymentFeeVatBps,0);
});

test("expired or unverifiable active and trial subscriptions cannot start paid production",()=>{
 const now=()=>new Date("2026-12-17T12:00:00.000Z");
 const valid={status:"active",plan_code:"studio",plan_version:1,current_period_end:"2027-01-01T00:00:00.000Z",
  entitlements_snapshot:{ai_generation:true}};
 const request={durationSeconds:5,resolution:"720p"};
 assert.equal(evaluateProductionEntitlement({subscription:valid,request,now}).allowed,true);
 assert.equal(evaluateProductionEntitlement({subscription:{...valid,current_period_end:"2026-12-17T11:59:59.000Z"},request,now}).code,"SUBSCRIPTION_EXPIRED");
 assert.equal(evaluateProductionEntitlement({subscription:{...valid,current_period_end:null},request,now}).code,"SUBSCRIPTION_EXPIRED");
 assert.equal(evaluateProductionEntitlement({subscription:{...valid,status:"trialing",current_period_end:"2026-12-17T11:00:00.000Z"},request,now}).code,"SUBSCRIPTION_EXPIRED");
 assert.equal(evaluateProductionEntitlement({subscription:{...valid,plan_version:0},request,now}).code,"SUBSCRIPTION_IDENTITY_INVALID");
 assert.equal(evaluateProductionEntitlement({subscription:{...valid,plan_code:"../../invalid"},request,now}).code,"SUBSCRIPTION_IDENTITY_INVALID");
});

test("paid production entitlement response returns the verified subscription expiry",()=>{
 const subscription={status:"trialing",plan_code:"starter",plan_version:2,current_period_end:"2027-01-01T00:00:00.000Z",
  entitlements_snapshot:{ai_generation:true}};
 const result=evaluateProductionEntitlement({subscription,request:{durationSeconds:5},now:()=>new Date("2026-12-17T12:00:00.000Z")});
 assert.equal(result.allowed,true);
 assert.equal(result.expiresAt,"2027-01-01T00:00:00.000Z");
});
