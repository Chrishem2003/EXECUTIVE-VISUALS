import test from "node:test";
import assert from "node:assert/strict";
import { createCloudCustomerCreditLedger } from "../cloud-customer-credit-ledger.mjs";

test("customer credit settlement sends modern Supabase secret in apikey without Bearer",async()=>{
 const calls=[];
 const ledger=createCloudCustomerCreditLedger({
  url:"https://example.supabase.co",
  serviceRoleKey:"sb_secret_modern",
  fetchImpl:async(url,options)=>{
   calls.push({url,options});
   return new Response(JSON.stringify([{balance:90,adjustment:-10,replayed:false}]),{status:200});
  }
 });
 const result=await ledger.settleJob({
  jobId:"video-job-1",ownerId:"owner-1",provider:"google",actualCredits:10,
  evidence:{provider:"google",evidenceType:"provider_usage_reconciliation",evidenceId:"v1_abcdef123456",evidenceReference:"google-interaction-usage:v1_abcdef123456"}
 });
 assert.deepEqual(result,{balance:90,adjustment:-10,replayed:false});
 assert.equal(calls[0].options.headers.apikey,"sb_secret_modern");
 assert.equal("authorization" in calls[0].options.headers,false);
});

test("customer credit settlement preserves legacy JWT Bearer compatibility",async()=>{
 let headers;
 const ledger=createCloudCustomerCreditLedger({
  url:"https://example.supabase.co",
  serviceRoleKey:"legacy-service-role-jwt",
  fetchImpl:async(_url,options)=>{
   headers=options.headers;
   return new Response(JSON.stringify([{balance:90,adjustment:-10,replayed:false}]),{status:200});
  }
 });
 await ledger.settleJob({
  jobId:"video-job-1",ownerId:"owner-1",provider:"google",actualCredits:10,
  evidence:{provider:"google",evidenceType:"provider_usage_reconciliation",evidenceId:"v1_abcdef123456",evidenceReference:"google-interaction-usage:v1_abcdef123456"}
 });
 assert.equal(headers.apikey,"legacy-service-role-jwt");
 assert.equal(headers.authorization,"Bearer legacy-service-role-jwt");
});


test("customer credit reservation calls the atomic job-scoped reserve RPC",async()=>{
 const calls=[];
 const ledger=createCloudCustomerCreditLedger({
  url:"https://example.supabase.co",serviceRoleKey:"sb_secret_modern",
  fetchImpl:async(url,options)=>{
   calls.push({url,options});
   return new Response(JSON.stringify([{reservation_id:"reservation-1",balance:940,replayed:false}]),{status:200});
  }
 });
 const result=await ledger.reserveJob({jobId:"video-job-1",ownerId:"owner-1",credits:60,idempotencyKey:"video-generation:video-job-1"});
 assert.deepEqual(result,{reservationId:"reservation-1",balance:940,replayed:false});
 assert.match(calls[0].url,/rpc\/reserve_generation_credits$/);
 assert.deepEqual(JSON.parse(calls[0].options.body),{
  p_owner_id:"owner-1",p_job_id:"video-job-1",p_credits:60,p_idempotency_key:"video-generation:video-job-1"
 });
 assert.equal(calls[0].options.headers.apikey,"sb_secret_modern");
});

test("customer credit reservation rejects invalid amounts before making a request",async()=>{
 let called=false;
 const ledger=createCloudCustomerCreditLedger({
  url:"https://example.supabase.co",serviceRoleKey:"sb_secret_modern",
  fetchImpl:async()=>{called=true;return new Response("[]",{status:200});}
 });
 await assert.rejects(()=>ledger.reserveJob({jobId:"job",ownerId:"owner",credits:0,idempotencyKey:"key"}));
 assert.equal(called,false);
});


test("customer credit reservation replays preserve the same job-scoped reservation identity",async()=>{
 let count=0;
 const ledger=createCloudCustomerCreditLedger({
  url:"https://example.supabase.co",serviceRoleKey:"sb_secret_modern",
  fetchImpl:async(_url,options)=>{
   count++;
   assert.equal(JSON.parse(options.body).p_idempotency_key,"video-generation:video-job-1");
   return new Response(JSON.stringify([{reservation_id:"reservation-1",balance:940,replayed:count>1}]),{status:200});
  }
 });
 const first=await ledger.reserveJob({jobId:"video-job-1",ownerId:"owner-1",credits:60,idempotencyKey:"video-generation:video-job-1"});
 const retry=await ledger.reserveJob({jobId:"video-job-1",ownerId:"owner-1",credits:60,idempotencyKey:"video-generation:video-job-1"});
 assert.equal(first.reservationId,retry.reservationId);
 assert.equal(first.replayed,false);
 assert.equal(retry.replayed,true);
 assert.equal(count,2);
});
