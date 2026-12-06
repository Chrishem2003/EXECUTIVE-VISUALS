import test from "node:test";
import assert from "node:assert/strict";
import { createCloudCustomerCreditLedger } from "../cloud-customer-credit-ledger.mjs";

const OWNER="123e4567-e89b-42d3-a456-426614174000";
const QUOTE="123e4567-e89b-42d3-a456-426614174001";
const RESERVATION="123e4567-e89b-42d3-a456-426614174002";
const PROJECT="project-scope-001";
const REQUEST_HASH="a".repeat(64);
const EVIDENCE={provider:"elevenlabs",evidenceType:"provider_usage_reconciliation",evidenceId:"elevenlabs-usage-001",evidenceReference:"elevenlabs:speech.generate:receipt-001"};

test("audio credit reservation uses the dedicated project-scoped RPC and exact quote ceiling",async()=>{
 const calls=[];
 const ledger=createCloudCustomerCreditLedger({url:"https://example.supabase.co",serviceRoleKey:"sb_secret_modern",
  fetchImpl:async(url,options)=>{calls.push({url,options});return new Response(JSON.stringify([{reservation_id:RESERVATION,balance:900,replayed:false}]),{status:200});}});
 const result=await ledger.reserveAudio({ownerId:OWNER,projectScopeId:PROJECT,operation:"speech.generate",requestHash:REQUEST_HASH,quoteId:QUOTE,reservedCredits:100,providerCostCeilingUsd:0.42,idempotencyKey:"audio:speech:request-001",evidence:{modelId:"eleven_multilingual_v2"}});
 assert.deepEqual(result,{reservationId:RESERVATION,balance:900,replayed:false,quoteId:QUOTE});
 assert.match(calls[0].url,/rpc\/reserve_audio_generation_credits$/);
 assert.deepEqual(JSON.parse(calls[0].options.body),{
  p_owner_id:OWNER,p_project_scope_id:PROJECT,p_provider:"elevenlabs",p_operation:"speech.generate",
  p_request_hash:REQUEST_HASH,p_quote_id:QUOTE,p_reserved_credits:100,p_provider_cost_ceiling_usd:0.42,
  p_idempotency_key:"audio:speech:request-001",p_evidence:{modelId:"eleven_multilingual_v2"}
 });
 assert.equal(calls[0].options.headers.apikey,"sb_secret_modern");
});

test("audio reservation validates model operation, quote, request hash and cost cap before RPC",async()=>{
 let called=false;
 const ledger=createCloudCustomerCreditLedger({url:"https://example.supabase.co",serviceRoleKey:"sb_secret_modern",
  fetchImpl:async()=>{called=true;return new Response("[]",{status:200});}});
 await assert.rejects(()=>ledger.reserveAudio({ownerId:OWNER,projectScopeId:PROJECT,operation:"video.generate",requestHash:REQUEST_HASH,quoteId:QUOTE,reservedCredits:10,providerCostCeilingUsd:1,idempotencyKey:"bad"}));
 await assert.rejects(()=>ledger.reserveAudio({ownerId:OWNER,projectScopeId:PROJECT,operation:"speech.generate",requestHash:"bad",quoteId:QUOTE,reservedCredits:10,providerCostCeilingUsd:1,idempotencyKey:"bad"}));
 await assert.rejects(()=>ledger.reserveAudio({ownerId:OWNER,projectScopeId:PROJECT,operation:"speech.generate",requestHash:REQUEST_HASH,quoteId:QUOTE,reservedCredits:10,providerCostCeilingUsd:0,idempotencyKey:"bad"}));
 assert.equal(called,false);
});

test("audio settlement requires provider usage evidence and returns settled wallet state",async()=>{
 const calls=[];
 const ledger=createCloudCustomerCreditLedger({url:"https://example.supabase.co",serviceRoleKey:"sb_secret_modern",
  fetchImpl:async(url,options)=>{calls.push({url,options});return new Response(JSON.stringify([{balance:940,adjustment:40,replayed:false,state:"settled"}]),{status:200});}});
 const result=await ledger.settleAudio({reservationId:RESERVATION,actualCredits:60,actualCostUsd:0.31,evidence:EVIDENCE});
 assert.deepEqual(result,{balance:940,adjustment:40,replayed:false,state:"settled",settled:true});
 assert.match(calls[0].url,/rpc\/settle_audio_generation_credit_reservation$/);
 assert.deepEqual(JSON.parse(calls[0].options.body),{p_reservation_id:RESERVATION,p_actual_credits:60,p_actual_cost_usd:0.31,p_evidence:EVIDENCE});
});

test("audio reservation release is an explicit verified-no-charge settlement",async()=>{
 let body;
 const ledger=createCloudCustomerCreditLedger({url:"https://example.supabase.co",serviceRoleKey:"sb_secret_modern",
  fetchImpl:async(_url,options)=>{body=JSON.parse(options.body);return new Response(JSON.stringify([{balance:1000,adjustment:100,replayed:false,state:"released"}]),{status:200});}});
 const result=await ledger.releaseAudio({reservationId:RESERVATION,reasonCode:"ELEVENLABS_REQUEST_REJECTED"});
 assert.equal(result.state,"released");
 assert.equal(body.p_actual_credits,0);assert.equal(body.p_actual_cost_usd,0);
 assert.equal(body.p_evidence.evidenceType,"verified_no_charge_cancellation");
 assert.equal(body.p_evidence.evidenceId,"no-charge:"+RESERVATION);
});

test("audio settlement rejects missing or non-ElevenLabs evidence before RPC",async()=>{
 let called=false;
 const ledger=createCloudCustomerCreditLedger({url:"https://example.supabase.co",serviceRoleKey:"sb_secret_modern",
  fetchImpl:async()=>{called=true;return new Response("[]",{status:200});}});
 await assert.rejects(()=>ledger.settleAudio({reservationId:RESERVATION,actualCredits:1,actualCostUsd:0.1,evidence:{...EVIDENCE,provider:"other"}}));
 await assert.rejects(()=>ledger.settleAudio({reservationId:RESERVATION,actualCredits:1,actualCostUsd:0.1,evidence:{provider:"elevenlabs"}}));
 assert.equal(called,false);
});
