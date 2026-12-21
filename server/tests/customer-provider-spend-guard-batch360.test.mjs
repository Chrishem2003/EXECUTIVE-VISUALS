import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createFinancialIntelligenceApi} from "../financial-intelligence-api.mjs";

const migration=await readFile(new URL("../../supabase/migrations/20261217170000_customer_provider_spend_guard_batch360.sql",import.meta.url),"utf8");

test("account provider-spend guard is additive and disabled until explicitly activated",()=>{
 assert.match(migration,/customer_provider_spend_guard_config[\s\S]*?enabled boolean not null default false/i);
 assert.match(migration,/values\(true,false\) on conflict\(singleton\) do nothing/i);
 assert.doesNotMatch(migration,/\b(drop\s+table|truncate\s+table|delete\s+from)\b/i);
});

test("monthly caps require immutable 20-account p95 evidence and an approval digest",()=>{
 assert.match(migration,/sample_active_accounts integer not null check\(sample_active_accounts>=20\)/i);
 assert.match(migration,/evidence_hash text not null/i);
 assert.match(migration,/approval_hash text not null/i);
 assert.match(migration,/active boolean not null default true/i);
 assert.match(migration,/ev_customer_provider_spend_active_limit_scope/);
 assert.match(migration,/where active=true/);
 assert.match(migration,/monthly_limit_amount <= p95_provider_cost_minor::numeric \/ 100/i);
 assert.match(migration,/CUSTOMER_PROVIDER_SPEND_LIMIT_EVIDENCE_IMMUTABLE/);
});

test("quote-backed job reservation locks one unambiguous active subscription-period cap",()=>{
 assert.match(migration,/before insert on executive_visuals\.video_generation_budget_reservations/i);
 assert.match(migration,/workflowQuoteId/);
 assert.match(migration,/status in\('active','trialing'\)/i);
 assert.match(migration,/v_subscription_count<>1/);
 assert.match(migration,/period_start=v_period_start[\s\S]*?period_end=v_period_end[\s\S]*?for update/i);
 assert.match(migration,/CUSTOMER_PROVIDER_SPEND_LIMIT_NOT_CONFIGURED/);
 assert.match(migration,/CUSTOMER_PROVIDER_SPEND_SUBSCRIPTION_AMBIGUOUS/);
});

test("concurrent reservations count outstanding approvals and settled actual provider cost",()=>{
 assert.match(migration,/select \* into v_limit[\s\S]*?for update/i);
 assert.match(migration,/state='reserved' then reserved_amount/i);
 assert.match(migration,/state='settled' then actual_amount/i);
 assert.match(migration,/v_committed\+new\.reserved_amount>v_limit\.monthly_limit_amount/i);
 assert.match(migration,/unique\(quote_id\)/i);
 assert.match(migration,/job_id uuid not null unique references executive_visuals\.jobs\(id\)/i);
});

test("provider settlement and cancellation release the corresponding monthly commitment",()=>{
 assert.match(migration,/after update of state,actual_amount on executive_visuals\.video_generation_budget_reservations/i);
 assert.match(migration,/set state='settled',actual_amount=new\.actual_amount/i);
 assert.match(migration,/set state='released',actual_amount=null/i);
 assert.match(migration,/CUSTOMER_PROVIDER_SPEND_SETTLEMENT_CONFLICT/);
 assert.match(migration,/CUSTOMER_PROVIDER_SPEND_ACTUAL_INVALID/);
});

test("spend summary exposes reserved, settled and remaining amounts without revealing raw evidence",()=>{
 assert.match(migration,/get_customer_provider_spend_summary_v1/);
 assert.match(migration,/v_guard_enabled boolean/);
 assert.ok(migration.includes("if not coalesce(v_guard_enabled,false)"));
 assert.match(migration,/'reservedAmount',v_reserved/);
 assert.match(migration,/'settledAmount',v_settled/);
 assert.match(migration,/'remainingAmount',greatest/);
 assert.match(migration,/grant execute on function executive_visuals\.get_customer_provider_spend_summary_v1\(uuid\) to service_role/i);
});

test("guard tables and functions are inaccessible to client roles",()=>{
 for(const table of ["customer_provider_spend_guard_config","customer_provider_spend_limits","customer_provider_spend_reservations"]){
  assert.match(migration,new RegExp("alter table executive_visuals\\."+table+" enable row level security","i"));
  assert.match(migration,new RegExp("revoke all on executive_visuals\\."+table+" from public,anon,authenticated","i"));
 }
 assert.match(migration,/revoke all on function executive_visuals\.get_customer_provider_spend_summary_v1\(uuid\) from public,anon,authenticated/i);
});


const testOwner="11111111-1111-4111-8111-111111111111";
function json(data,status=200){return new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json"}});}
function financeApi(fetchImpl,billingEnabled=false){
 return createFinancialIntelligenceApi({
  supabaseUrl:"https://project.supabase.co",serviceRoleKey:"service-role-test",
  flutterwaveClientId:"client-test",flutterwaveClientSecret:"client-secret-test",
  billingEnabled,fetchImpl
 });
}

test("provider spend endpoint is owner-scoped, validated and available in read-only mode",async()=>{
 const calls=[];
 const api=financeApi(async(url,options={})=>{
  calls.push({url:String(url),body:options.body?JSON.parse(options.body):null});
  if(String(url).endsWith("/rpc/get_customer_provider_spend_summary_v1"))return json({
   available:true,currency:"USD",periodStart:"2026-11-01T00:00:00.000Z",periodEnd:"2026-12-01T00:00:00.000Z",
   monthlyLimitAmount:100,reservedAmount:15,settledAmount:35,committedAmount:50,
   remainingAmount:50,utilizationPercent:50,sampleActiveAccounts:25
  });
  throw new Error("Unexpected request: "+String(url));
 });
 const result=await api.handle({method:"GET",path:"/api/billing/provider-spend",ownerId:testOwner});
 assert.equal(result.status,200);
 assert.equal(result.body.spend.committedAmount,50);
 assert.equal(result.body.spend.remainingAmount,50);
 assert.equal(result.body.spend.sampleActiveAccounts,25);
 assert.equal(calls.length,1);
 assert.equal(calls[0].body.p_owner_id,testOwner);
});

test("provider spend endpoint reports unavailable without inventing a limit",async()=>{
 const api=financeApi(async url=>{
  if(String(url).endsWith("/rpc/get_customer_provider_spend_summary_v1"))
   return json({available:false,reason:"spend_limit_not_configured"});
  throw new Error("Unexpected request: "+String(url));
 });
 const result=await api.handle({method:"GET",path:"/api/billing/provider-spend",ownerId:testOwner});
 assert.equal(result.status,200);
 assert.deepEqual(result.body.spend,{available:false,reason:"spend_limit_not_configured"});
});

test("provider spend endpoint rejects inconsistent totals, invalid p95 sample and negative amounts",async()=>{
 for(const mutate of [
  value=>({...value,committedAmount:49}),
  value=>({...value,sampleActiveAccounts:19}),
  value=>({...value,reservedAmount:-1}),
  value=>({...value,remainingAmount:5}),
  value=>({...value,currency:"EUR"}),
  value=>({...value,periodEnd:"invalid"})
 ]){
  const base={available:true,currency:"USD",periodStart:"2026-11-01T00:00:00.000Z",periodEnd:"2026-12-01T00:00:00.000Z",
   monthlyLimitAmount:100,reservedAmount:15,settledAmount:35,committedAmount:50,remainingAmount:50,
   utilizationPercent:50,sampleActiveAccounts:25};
  const api=financeApi(async url=>{
   if(String(url).endsWith("/rpc/get_customer_provider_spend_summary_v1"))return json(mutate(base));
   throw new Error("Unexpected request: "+String(url));
  });
  const result=await api.handle({method:"GET",path:"/api/billing/provider-spend",ownerId:testOwner});
  assert.notEqual(result.status,200);
 }
});


test("provider spend endpoint reports the guard disabled rather than claiming an unenforced ceiling",async()=>{
 const api=financeApi(async url=>{
  if(String(url).endsWith("/rpc/get_customer_provider_spend_summary_v1"))
   return json({available:false,reason:"guard_disabled"});
  throw new Error("Unexpected request: "+String(url));
 });
 const result=await api.handle({method:"GET",path:"/api/billing/provider-spend",ownerId:testOwner});
 assert.deepEqual(result.body.spend,{available:false,reason:"guard_disabled"});
});
