import test from "node:test";
import assert from "node:assert/strict";
import {createFinancialIntelligenceApi} from "../financial-intelligence-api.mjs";

const owner="11111111-1111-4111-8111-111111111111";
const periodMonth="2026-11-01";
const uuid=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
function json(data,status=200){return new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json"}});}
function api(fetchImpl){return createFinancialIntelligenceApi({supabaseUrl:"https://project.supabase.co",serviceRoleKey:"service-role-test",billingEnabled:true,fetchImpl});}
function fixture(count=5){
 const usageEvents=[],invoiceAttributions=[],creditReservations=[];
 for(let i=1;i<=count;i++){
  const jobId=uuid(100+i),usageId=uuid(200+i);
  usageEvents.push({id:usageId,job_id:jobId,owner_id:uuid(500+i),status:"succeeded",period_month:periodMonth});
  invoiceAttributions.push({usage_event_id:usageId,amount_minor:100,currency:"USD",invoice_import_id:uuid(300+i),invoice_line_id:uuid(400+i)});
  creditReservations.push({job_id:jobId,actual_credits:1000,state:"settled"});
 }
 return {usageEvents,invoiceAttributions,creditReservations};
}
function evidenceFetch(data,requests=[]){
 return async url=>{
  const target=String(url);requests.push(target);
  if(target.includes("/platform_admins?"))return json([{role:"billing_admin"}]);
  if(target.includes("/ai_usage_cost_events?")&&target.includes("period_month=eq."))return json(data.usageEvents);
  if(target.includes("/ai_usage_cost_events?")&&target.includes("job_id=in."))return json(data.usageEvents);
  if(target.includes("/financial_cost_attribution_links?"))return json(data.invoiceAttributions);
  if(target.includes("/billing_credit_reservations?"))return json(data.creditReservations);
  throw new Error("Unexpected request: "+target);
 }
}
const assumptions={periodMonth,targetGrossMarginBps:7000,paymentFeeBps:350,paymentFeeVatBps:1800,fixedPaymentFeeMinor:30,refundReserveBps:200,supportReserveMinor:20,infrastructureReserveMinor:30};

test("invoice-backed allowance endpoint derives cost only from complete invoice-attributed settled jobs",async()=>{
 const data=fixture(20),requests=[];
 const service=api(evidenceFetch(data,requests));
 const result=await service.handle({method:"POST",path:"/api/admin/finance/subscription-allowance-simulation",ownerId:owner,body:assumptions});
 assert.equal(result.status,200,JSON.stringify(result.body));
 assert.equal(result.body.costEvidenceSummary.status,"verified_measured");
 assert.equal(result.body.costEvidenceSummary.sampleJobs,20);
 assert.equal(result.body.costEvidenceSummary.sampleCredits,20000);
 assert.equal(result.body.costEvidenceSummary.totalProviderCostMinor,2000);
 assert.equal(result.body.costEvidenceSummary.providerCostPerCustomerCreditMinor,1);
 assert.equal(result.body.costEvidenceSummary.sampleComplete,true);
 assert.equal(result.body.costEvidenceSummary.evidenceDigest.length,64);
 assert.equal(result.body.costEvidenceSummary.periodStart,"2026-11-01T00:00:00.000Z");
 assert.equal(result.body.costEvidenceSummary.periodEnd,"2026-12-01T00:00:00.000Z");
 assert.ok(Number.isFinite(Date.parse(result.body.costEvidenceSummary.evidenceCapturedAt)));
 assert.deepEqual(result.body.costEvidenceSummary.queryCoverage,{
  candidateUsageEvents:{rowsReturned:20,rowCapReached:false},
  allUsageEvents:{queried:true,rowsReturned:20,rowCapReached:false},
  invoiceAttributions:{queried:true,rowsReturned:20,rowCapReached:false},
  creditReservations:{queried:true,rowsReturned:20,rowCapReached:false}
 });
 assert.deepEqual(result.body.assumptions,{periodMonth,targetGrossMarginBps:7000,paymentFeeBps:350,paymentFeeVatBps:1800,
  fixedPaymentFeeMinor:30,refundReserveBps:200,supportReserveMinor:20,infrastructureReserveMinor:30});
 assert.equal(result.body.simulation.creditAllowanceCalculated,true);
 assert.equal(result.body.simulation.plans[0].sampleActiveAccounts,20);
 assert.equal(result.body.simulation.plans[0].p95ProviderCostPerActiveAccountMinor,100);
 assert.ok(result.body.simulation.plans.every(plan=>plan.publishable===false));
 assert.ok(result.body.simulation.plans.every(plan=>Number.isSafeInteger(plan.estimatedIncludedCredits)));
 assert.ok(requests.some(url=>url.includes("/financial_cost_attribution_links?")));
 assert.ok(requests.some(url=>url.includes("/billing_credit_reservations?")));
});

test("fewer than five verified jobs blocks allowance quantities without substituting estimates",async()=>{
 const data=fixture(4);
 const result=await api(evidenceFetch(data)).handle({method:"POST",path:"/api/admin/finance/subscription-allowance-simulation",ownerId:owner,body:assumptions});
 assert.equal(result.status,200);
 assert.equal(result.body.costEvidenceSummary.status,"insufficient_sample");
 assert.equal(result.body.costEvidenceSummary.sampleJobs,4);
 assert.equal(result.body.simulation.creditAllowanceCalculated,false);
 assert.ok(result.body.simulation.plans.every(plan=>plan.estimatedIncludedCredits===null&&plan.publishable===false));
});

test("browser cannot supply provider cost or invoice evidence",async()=>{
 const service=api(async url=>{
  if(String(url).includes("/platform_admins?"))return json([{role:"billing_admin"}]);
  throw new Error("Evidence queries must not run for browser-supplied costs.");
 });
 const result=await service.handle({method:"POST",path:"/api/admin/finance/subscription-allowance-simulation",ownerId:owner,body:{...assumptions,providerCostPerCustomerCreditMinor:1,costEvidence:{status:"verified_measured"}}});
 assert.equal(result.status,400);
 assert.equal(result.body.error.code,"SUBSCRIPTION_ECONOMICS_INPUT_INVALID");
});

test("non-finance administrators cannot read invoice-backed subscription cost evidence",async()=>{
 const service=api(async url=>{
  if(String(url).includes("/platform_admins?"))return json([{role:"support"}]);
  throw new Error("Unauthorized request must stop before invoice queries.");
 });
 const result=await service.handle({method:"POST",path:"/api/admin/finance/subscription-allowance-simulation",ownerId:owner,body:assumptions});
 assert.equal(result.status,403);
 assert.equal(result.body.error.code,"FINANCIAL_ADMIN_REQUIRED");
});

test("a row-capped invoice sample is marked incomplete and produces no allowance",async()=>{
 const data=fixture(1000),requests=[];
 const service=api(async url=>{
  const target=String(url);requests.push(target);
  if(target.includes("/platform_admins?"))return json([{role:"billing_admin"}]);
  if(target.includes("/ai_usage_cost_events?")&&target.includes("period_month=eq."))return json(data.usageEvents);
  throw new Error("Truncated sample must not trigger additional evidence queries.");
 });
 const result=await service.handle({method:"POST",path:"/api/admin/finance/subscription-allowance-simulation",ownerId:owner,body:assumptions});
 assert.equal(result.status,200);
 assert.equal(result.body.costEvidenceSummary.status,"sample_incomplete");
 assert.equal(result.body.costEvidenceSummary.sampleComplete,false);
 assert.equal(result.body.costEvidenceSummary.queryCoverage.candidateUsageEvents.rowCapReached,true);
 assert.equal(result.body.costEvidenceSummary.queryCoverage.allUsageEvents.queried,false);
 assert.equal(result.body.costEvidenceSummary.queryCoverage.invoiceAttributions.queried,false);
 assert.equal(result.body.costEvidenceSummary.queryCoverage.creditReservations.queried,false);
 assert.equal(result.body.costEvidenceSummary.evidenceDigest,null);
 assert.equal(result.body.costEvidenceSummary.providerCostPerCustomerCreditMinor,null);
 assert.equal(result.body.simulation.creditAllowanceCalculated,false);
 assert.equal(requests.filter(url=>url.includes("/ai_usage_cost_events?")).length,1);
});
