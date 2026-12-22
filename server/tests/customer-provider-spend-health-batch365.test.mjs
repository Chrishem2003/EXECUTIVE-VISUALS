import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createFinancialIntelligenceApi} from "../financial-intelligence-api.mjs";

const owner="11111111-1111-4111-8111-111111111111";
const migration=await readFile(new URL("../../supabase/migrations/20261222220000_customer_provider_spend_health_batch365.sql",import.meta.url),"utf8");
function json(data,status=200){return new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json"}});}
function api(fetchImpl){return createFinancialIntelligenceApi({supabaseUrl:"https://project.supabase.co",serviceRoleKey:"service-role-test",billingEnabled:true,fetchImpl});}
const healthy={
 available:true,
 spend:{available:true,currency:"USD",periodStart:"2026-12-01T00:00:00.000Z",periodEnd:"2027-01-01T00:00:00.000Z",
  planCode:"professional",planVersion:3,monthlyLimitAmount:100,reservedAmount:10,settledAmount:60,
  committedAmount:70,remainingAmount:30,utilizationPercent:70,sampleActiveAccounts:25},
 forecast:{projectedPeriodEndAmount:120,confidence:"medium",elapsedPercent:50,projectedOverBudget:true,actualBudgetStatus:"healthy"},
 alerts:[{thresholdPercent:50,severity:"notice",committedAmount:70,limitAmount:100,createdAt:"2026-12-15T00:00:00.000Z"}]
};

test("provider spend health returns reconciled spend, forecast and threshold events for the authenticated owner",async()=>{
 let rpcBody=null;
 const service=api(async(url,options={})=>{
  if(String(url).endsWith("/rpc/get_customer_provider_spend_health_v1")){
   rpcBody=JSON.parse(options.body);
   return json(healthy);
  }
  throw new Error("Unexpected request: "+String(url));
 });
 const result=await service.handle({method:"GET",path:"/api/billing/provider-spend/health",ownerId:owner});
 assert.equal(result.status,200);
 assert.deepEqual(rpcBody,{p_owner_id:owner});
 assert.equal(result.body.health.available,true);
 assert.equal(result.body.health.spend.committedAmount,70);
 assert.equal(result.body.health.spend.remainingAmount,30);
 assert.equal(result.body.health.forecast.projectedPeriodEndAmount,120);
 assert.equal(result.body.health.forecast.projectedOverBudget,true);
 assert.equal(result.body.health.alerts[0].thresholdPercent,50);
});

test("provider spend health safely reports unavailable guard or cap state without fabricating a forecast",async()=>{
 const service=api(async url=>{
  if(String(url).endsWith("/rpc/get_customer_provider_spend_health_v1"))return json({available:false,reason:"guard_disabled",alerts:[],forecast:null});
  throw new Error("Unexpected request: "+String(url));
 });
 const result=await service.handle({method:"GET",path:"/api/billing/provider-spend/health",ownerId:owner});
 assert.equal(result.status,200);
 assert.deepEqual(result.body.health,{available:false,reason:"guard_disabled",alerts:[]});
});

test("provider spend health rejects inconsistent accounting and malformed alert events",async()=>{
 const invalid={...healthy,spend:{...healthy.spend,committedAmount:80}};
 const service=api(async url=>{
  if(String(url).endsWith("/rpc/get_customer_provider_spend_health_v1"))return json(invalid);
  throw new Error("Unexpected request: "+String(url));
 });
 const result=await service.handle({method:"GET",path:"/api/billing/provider-spend/health",ownerId:owner});
 assert.equal(result.status,502);
 assert.equal(result.body.error.code,"CUSTOMER_PROVIDER_SPEND_HEALTH_INVALID");
});

test("database alert events are append-only, tenant-scoped and idempotent per threshold and period",()=>{
 assert.match(migration,/unique\(owner_id,spend_limit_id,threshold_percent\)/);
 assert.match(migration,/enable row level security/);
 assert.match(migration,/revoke all on executive_visuals\.customer_provider_spend_health_alerts from public,anon,authenticated/);
 assert.match(migration,/CUSTOMER_PROVIDER_SPEND_HEALTH_ALERT_IMMUTABLE/);
 assert.match(migration,/before update or delete on executive_visuals\.customer_provider_spend_health_alerts/);
 assert.match(migration,/on conflict\(owner_id,spend_limit_id,threshold_percent\) do nothing/);
 assert.match(migration,/values \(50,'notice'\),\(80,'warning'\),\(100,'critical'\)/);
});

test("forecast is based on settled actuals plus active reservations and reports confidence",()=>{
 assert.match(migration,/get_customer_provider_spend_summary_v1\(p_owner_id\)/);
 assert.match(migration,/v_committed:=\(v_summary->>'committedAmount'\)::numeric/);
 assert.match(migration,/projectedPeriodEndAmount/);
 assert.match(migration,/when v_elapsed_ratio>=0\.75 then 'high'/);
 assert.match(migration,/when v_elapsed_ratio>=0\.40 then 'medium' else 'low'/);
 assert.match(migration,/projectedOverBudget/);
 assert.match(migration,/revoke all on function executive_visuals\.get_customer_provider_spend_health_v1\(uuid\)\s+from public,anon,authenticated/);
});
