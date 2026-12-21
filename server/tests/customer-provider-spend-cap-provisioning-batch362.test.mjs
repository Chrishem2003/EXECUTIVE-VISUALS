import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createFinancialIntelligenceApi} from "../financial-intelligence-api.mjs";

const actor="11111111-1111-4111-8111-111111111111";
const proposalId="22222222-2222-4222-8222-222222222222";
const migration=await readFile(new URL("../../supabase/migrations/20261221200000_customer_provider_spend_cap_provisioning_batch362.sql",import.meta.url),"utf8");
function json(data,status=200){return new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json"}});}
function api(fetchImpl){return createFinancialIntelligenceApi({supabaseUrl:"https://project.supabase.co",serviceRoleKey:"service-role-test",billingEnabled:true,fetchImpl});}
const freshUser={assuranceLevel:"aal2",authTime:Math.floor(Date.now()/1000)};

test("caps can only be provisioned from an already dual-approved allowance proposal",()=>{
 assert.match(migration,/get_subscription_allowance_approval_status\(p_proposal_id\)/);
 assert.match(migration,/v_approval_status->>'status' is distinct from 'approved'/);
 assert.match(migration,/eligibleToPublish/);
 assert.ok(migration.includes("subscription_allowance_publications"));
 assert.ok(migration.includes("proposal_hash=v_proposal_row.proposal_hash"));
 assert.match(migration,/evidenceDigest/);
 assert.match(migration,/p95ProviderCostPerActiveAccountMinor/);
 assert.match(migration,/sampleActiveAccounts/);
 assert.match(migration,/subscription_allowance_approvals/);
 assert.match(migration,/approval_hash/);
});

test("cap amount is bounded by both the p95 account cost and the approved plan margin budget",()=>{
 assert.match(migration,/v_payment_before_vat:=ceil\(v_price::numeric\*v_payment_fee\/10000\)\+v_fixed/);
 assert.match(migration,/v_total_ceiling:=floor\(v_net\*\(10000-v_margin\)\/10000\)/);
 assert.match(migration,/v_provider_budget:=greatest\(v_total_ceiling-v_support-v_infrastructure,0\)/);
 assert.match(migration,/v_cap_minor:=least\(v_provider_budget,v_p95\)/);
 assert.match(migration,/v_cap_minor::numeric\/100/);
});

test("all active subscription caps are provisioned atomically and existing conflicts abort",()=>{
 assert.match(migration,/status in\('active','trialing'\)/);
 assert.match(migration,/count\(\*\),count\(distinct owner_id\)/);
 assert.match(migration,/for update/);
 assert.match(migration,/CUSTOMER_PROVIDER_SPEND_EXISTING_CAP_CONFLICT/);
 assert.match(migration,/customer_provider_spend_cap_provision_runs/);
 assert.match(migration,/CUSTOMER_PROVIDER_SPEND_CAP_PROVISION_AUDIT_IMMUTABLE/);
});

test("provisioning is unavailable to billing admins without the platform owner or platform admin role",async()=>{
 let rpcCalled=false;
 const service=api(async url=>{
  if(String(url).includes("/platform_admins?"))return json([{role:"billing_admin"}]);
  if(String(url).includes("/rpc/"))rpcCalled=true;
  throw new Error("Unexpected request");
 });
 const result=await service.handle({method:"POST",path:"/api/admin/finance/provider-spend/caps/provision",ownerId:actor,user:freshUser,body:{proposalId}});
 assert.equal(result.status,403);
 assert.equal(result.body.error.code,"SPEND_CAP_PROVISIONER_REQUIRED");
 assert.equal(rpcCalled,false);
});

test("provisioning requires recent AAL2 and rejects stale sessions before the RPC",async()=>{
 let rpcCalled=false;
 const service=api(async url=>{
  if(String(url).includes("/platform_admins?"))return json([{role:"platform_admin"}]);
  if(String(url).includes("/rpc/"))rpcCalled=true;
  throw new Error("Unexpected request");
 });
 const result=await service.handle({method:"POST",path:"/api/admin/finance/provider-spend/caps/provision",ownerId:actor,user:{assuranceLevel:"aal2",authTime:Math.floor(Date.now()/1000)-900},body:{proposalId}});
 assert.equal(result.status,403);
 assert.equal(result.body.error.code,"RECENT_AAL2_REQUIRED");
 assert.equal(rpcCalled,false);
});

test("provisioning passes only the authenticated actor and exact approved proposal ID to the RPC",async()=>{
 let rpcBody=null;
 const service=api(async(url,options={})=>{
  const target=String(url);
  if(target.includes("/platform_admins?"))return json([{role:"platform_admin"}]);
  if(target.endsWith("/rpc/provision_customer_provider_spend_caps_from_approved_allowance_v1")){
   rpcBody=JSON.parse(options.body);
   return json({proposalId,subscriptionCount:24,createdCount:24,existingCount:0,monthlyCapMinor:12000,p95ProviderCostMinor:18000,sampleActiveAccounts:25});
  }
  throw new Error("Unexpected request: "+target);
 });
 const result=await service.handle({method:"POST",path:"/api/admin/finance/provider-spend/caps/provision",ownerId:actor,user:freshUser,body:{proposalId,monthlyLimitAmount:0.01,evidenceHash:"f".repeat(64)}});
 assert.equal(result.status,201);
 assert.deepEqual(rpcBody,{p_actor_id:actor,p_proposal_id:proposalId});
 assert.equal(result.body.provisioning.createdCount,24);
});

test("provisioning validates proposal IDs before attempting a database mutation",async()=>{
 let rpcCalled=false;
 const service=api(async url=>{
  if(String(url).includes("/platform_admins?"))return json([{role:"owner"}]);
  if(String(url).includes("/rpc/"))rpcCalled=true;
  throw new Error("Unexpected request");
 });
 const result=await service.handle({method:"POST",path:"/api/admin/finance/provider-spend/caps/provision",ownerId:actor,user:freshUser,body:{proposalId:"not-a-uuid"}});
 assert.equal(result.status,400);
 assert.equal(result.body.error.code,"SPEND_CAP_PROPOSAL_ID_INVALID");
 assert.equal(rpcCalled,false);
});
