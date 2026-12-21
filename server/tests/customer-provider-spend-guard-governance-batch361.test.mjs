import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createFinancialIntelligenceApi} from "../financial-intelligence-api.mjs";

const actor="11111111-1111-4111-8111-111111111111";
const approvalId="22222222-2222-4222-8222-222222222222";
const migration=await readFile(new URL("../../supabase/migrations/20261221180000_customer_provider_spend_guard_dual_approval_batch361.sql",import.meta.url),"utf8");
function json(data,status=200){return new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json"}});}
function api(fetchImpl){return createFinancialIntelligenceApi({supabaseUrl:"https://project.supabase.co",serviceRoleKey:"service-role-test",billingEnabled:true,fetchImpl});}
const freshUser={assuranceLevel:"aal2",authTime:Math.floor(Date.now()/1000)};

test("guard activation requires two distinct administrators and an unchanged full subscription coverage snapshot",()=>{
 assert.match(migration,/requested_by uuid not null/i);
 assert.match(migration,/approved_by uuid references auth\.users\(id\)/i);
 assert.match(migration,/approved_by<>requested_by/i);
 assert.match(migration,/CUSTOMER_PROVIDER_SPEND_SELF_APPROVAL_FORBIDDEN/);
 assert.match(migration,/CUSTOMER_PROVIDER_SPEND_CAP_COVERAGE_INCOMPLETE/);
 assert.match(migration,/CUSTOMER_PROVIDER_SPEND_CAP_COVERAGE_CHANGED/);
 assert.match(migration,/v_fingerprint<>v_approval\.coverage_fingerprint/);
 assert.match(migration,/update executive_visuals\.customer_provider_spend_guard_config[\s\S]*?set enabled=true/i);
});

test("activation governance uses append-only audit evidence and service-role-only RPCs",()=>{
 assert.match(migration,/customer_provider_spend_guard_audit_events/);
 assert.match(migration,/CUSTOMER_PROVIDER_SPEND_GUARD_AUDIT_IMMUTABLE/);
 assert.match(migration,/before update or delete on executive_visuals\.customer_provider_spend_guard_audit_events/i);
 assert.match(migration,/enable row level security/i);
 assert.match(migration,/grant execute on function executive_visuals\.request_customer_provider_spend_guard_activation_v1\(uuid,text\) to service_role/i);
 assert.match(migration,/grant execute on function executive_visuals\.approve_customer_provider_spend_guard_activation_v1\(uuid,uuid\) to service_role/i);
 assert.doesNotMatch(migration,/grant execute on function executive_visuals\.(request|approve)_customer_provider_spend_guard_activation_v1\([^)]*\) to authenticated/i);
});

test("activation request rejects administrators without a recent AAL2 session",async()=>{
 let rpcCalled=false;
 const service=api(async url=>{
  if(String(url).includes("/platform_admins?"))return json([{role:"billing_admin"}]);
  if(String(url).includes("/rpc/"))rpcCalled=true;
  throw new Error("Unexpected request");
 });
 const result=await service.handle({method:"POST",path:"/api/admin/finance/provider-spend/activation/request",ownerId:actor,user:{assuranceLevel:"aal1",authTime:freshUser.authTime},body:{reason:"Enable approved spend caps"}});
 assert.equal(result.status,403);
 assert.equal(result.body.error.code,"RECENT_AAL2_REQUIRED");
 assert.equal(rpcCalled,false);
});

test("activation request is audited by the database after recent AAL2 and admin authorization",async()=>{
 let requestBody=null;
 const service=api(async(url,options={})=>{
  const target=String(url);
  if(target.includes("/platform_admins?"))return json([{role:"billing_admin"}]);
  if(target.endsWith("/rpc/request_customer_provider_spend_guard_activation_v1")){
   requestBody=JSON.parse(options.body);
   return json({approvalId,status:"pending",coveredSubscriptionCount:24,createdAt:"2026-12-21T10:00:00Z"});
  }
  throw new Error("Unexpected request: "+target);
 });
 const result=await service.handle({method:"POST",path:"/api/admin/finance/provider-spend/activation/request",ownerId:actor,user:freshUser,body:{reason:"Enable verified monthly account spend caps"}});
 assert.equal(result.status,201);
 assert.equal(requestBody.p_actor_id,actor);
 assert.equal(requestBody.p_reason,"Enable verified monthly account spend caps");
 assert.equal(result.body.approval.status,"pending");
});

test("activation approval requires a second fresh-AAL2 administrator and returns the committed state",async()=>{
 let requestBody=null;
 const service=api(async(url,options={})=>{
  const target=String(url);
  if(target.includes("/platform_admins?"))return json([{role:"owner"}]);
  if(target.endsWith("/rpc/approve_customer_provider_spend_guard_activation_v1")){
   requestBody=JSON.parse(options.body);
   return json({approvalId,status:"approved",approvedBy:actor,guardEnabled:true});
  }
  throw new Error("Unexpected request: "+target);
 });
 const result=await service.handle({method:"POST",path:"/api/admin/finance/provider-spend/activation/approve",ownerId:actor,user:freshUser,body:{approvalId}});
 assert.equal(result.status,200);
 assert.equal(requestBody.p_actor_id,actor);
 assert.equal(requestBody.p_approval_id,approvalId);
 assert.equal(result.body.approval.guardEnabled,true);
});

test("activation approval rejects stale AAL2 sessions before calling the database",async()=>{
 let rpcCalled=false;
 const service=api(async url=>{
  if(String(url).includes("/platform_admins?"))return json([{role:"owner"}]);
  if(String(url).includes("/rpc/"))rpcCalled=true;
  throw new Error("Unexpected request");
 });
 const result=await service.handle({method:"POST",path:"/api/admin/finance/provider-spend/activation/approve",ownerId:actor,user:{assuranceLevel:"aal2",authTime:Math.floor(Date.now()/1000)-900},body:{approvalId}});
 assert.equal(result.status,403);
 assert.equal(result.body.error.code,"RECENT_AAL2_REQUIRED");
 assert.equal(rpcCalled,false);
});
