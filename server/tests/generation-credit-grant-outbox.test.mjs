import test from "node:test";
import assert from "node:assert/strict";
import {createGenerationCreditGrantOutboxRelay} from "../generation-credit-grant-outbox.mjs";

const owner="123e4567-e89b-42d3-a456-426614174000";
const payment="223e4567-e89b-42d3-a456-426614174000";
const outbox="323e4567-e89b-42d3-a456-426614174000";
const lease="423e4567-e89b-42d3-a456-426614174000";
const ledger="523e4567-e89b-42d3-a456-426614174000";
const worker="credit-sync-worker-1";
function response(value,ok=true){return{ok,status:ok?200:503,text:async()=>typeof value==="string"?value:JSON.stringify(value)};}

test("verified credit-pack outbox grant is mirrored to Neon and acknowledged",async()=>{
 const calls=[],grants=[];
 const relay=createGenerationCreditGrantOutboxRelay({
  supabaseUrl:"https://example.supabase.co",serviceRoleKey:"server-only-test-secret",
  workerId:worker,neonFinancials:{grantCredits:async value=>{grants.push(value);return{ledgerId:ledger,balance:900,replayed:false};}},
  fetchImpl:async(url,options)=>{calls.push({url,body:JSON.parse(options.body)});return response(
   url.endsWith("claim_generation_credit_grants_v1")?[{id:outbox,owner_id:owner,payment_transaction_id:payment,credit_units:"5000",idempotency_key:"credit-pack-neon-wallet:"+payment,lease_token:lease}]:{completed:true}
  );}
 });
 assert.deepEqual(await relay.drain(),{claimed:1,delivered:1,retried:0,failed:0});
 assert.equal(grants[0].ownerId,owner);assert.equal(grants[0].amount,5000);
 assert.equal(grants[0].idempotencyKey,"credit-pack-neon-wallet:"+payment);
 assert.equal(calls[1].body.p_outbox_id,outbox);assert.equal(calls[1].body.p_neon_ledger_id,ledger);
});

test("Neon acknowledgement loss retries the outbox using the same idempotency key",async()=>{
 const calls=[],grants=[];
 const relay=createGenerationCreditGrantOutboxRelay({
  supabaseUrl:"https://example.supabase.co",serviceRoleKey:"server-only-test-secret",workerId:worker,
  neonFinancials:{grantCredits:async value=>{grants.push(value);return{ledgerId:ledger,balance:900,replayed:true};}},
  fetchImpl:async(url,options)=>{calls.push(url);if(url.endsWith("claim_generation_credit_grants_v1"))return response([{id:outbox,owner_id:owner,payment_transaction_id:payment,credit_units:5000,idempotency_key:"credit-pack-neon-wallet:"+payment,lease_token:lease}]);return response({completed:false});}
 });
 assert.deepEqual(await relay.drain(),{claimed:1,delivered:0,retried:0,failed:1});
 assert.equal(grants[0].idempotencyKey,"credit-pack-neon-wallet:"+payment);
 assert.equal(calls.length,3);assert.ok(calls[2].endsWith("retry_generation_credit_grant_v1"));
});

test("provider wallet grant failure schedules retry without losing the payment outbox",async()=>{
 const calls=[];
 const relay=createGenerationCreditGrantOutboxRelay({
  supabaseUrl:"https://example.supabase.co",serviceRoleKey:"server-only-test-secret",workerId:worker,
  neonFinancials:{grantCredits:async()=>{throw Object.assign(new Error("temporary"),{code:"NEON_FINANCIAL_DATABASE_ERROR"});}},
  fetchImpl:async(url)=>{calls.push(url);return response(url.endsWith("claim_generation_credit_grants_v1")?
   [{id:outbox,owner_id:owner,payment_transaction_id:payment,credit_units:5000,idempotency_key:"credit-pack-neon-wallet:"+payment,lease_token:lease}]:{retried:true});}
 });
 assert.deepEqual(await relay.drain(),{claimed:1,delivered:0,retried:1,failed:0});
 assert.ok(calls[1].endsWith("retry_generation_credit_grant_v1"));
});

test("relay rejects unsafe configuration and malformed claimed rows",async()=>{
 assert.throws(()=>createGenerationCreditGrantOutboxRelay({supabaseUrl:"http://example.supabase.co"}),/HTTPS/);
 const relay=createGenerationCreditGrantOutboxRelay({
  supabaseUrl:"https://example.supabase.co",serviceRoleKey:"server-only-test-secret",workerId:worker,
  neonFinancials:{grantCredits:async()=>{throw new Error("must not grant");}},
  fetchImpl:async()=>response([{id:"bad",owner_id:owner,payment_transaction_id:payment,credit_units:5,idempotency_key:"bad",lease_token:lease}])
 });
 assert.deepEqual(await relay.drain(),{claimed:1,delivered:0,retried:0,failed:1});
});

test("a structurally malformed claimed grant is released through the bounded retry/dead-letter path",async()=>{
 const calls=[];
 const relay=createGenerationCreditGrantOutboxRelay({
  supabaseUrl:"https://example.supabase.co",serviceRoleKey:"server-only-test-secret",workerId:worker,
  neonFinancials:{grantCredits:async()=>{throw new Error("must not grant malformed row");}},
  fetchImpl:async(url,options)=>{
   calls.push({url,body:JSON.parse(options.body)});
   return response(url.endsWith("claim_generation_credit_grants_v1")?
    [{id:outbox,owner_id:owner,payment_transaction_id:payment,credit_units:0,
      idempotency_key:"credit-pack-neon-wallet:"+payment,lease_token:lease}]:{retried:true});
  }
 });
 assert.deepEqual(await relay.drain(),{claimed:1,delivered:0,retried:1,failed:0});
 assert.equal(calls[1].body.p_error_code,"CREDIT_GRANT_OUTBOX_INVALID_ROW");
});

test("rejects local, IP-literal, credentialed, queried and nonstandard-port Supabase endpoints",()=>{
 for(const supabaseUrl of [
  "http://example.supabase.co","https://localhost","https://db.local",
  "https://127.0.0.1","https://[::1]","https://user:pass@example.supabase.co",
  "https://example.supabase.co?apikey=secret","https://example.supabase.co/path",
  "https://example.supabase.co:8443"
 ]){
  assert.throws(()=>createGenerationCreditGrantOutboxRelay({supabaseUrl}),/public HTTPS Supabase origin/);
 }
});

test("rejects malformed credentials, invalid worker IDs and unsafe request timeouts",()=>{
 const common={supabaseUrl:"https://example.supabase.co",neonFinancials:{grantCredits:async()=>({})}};
 assert.throws(()=>createGenerationCreditGrantOutboxRelay({...common,serviceRoleKey:"bad"}),/server-side Supabase credential/);
 assert.throws(()=>createGenerationCreditGrantOutboxRelay({...common,serviceRoleKey:"x".repeat(20)+String.fromCharCode(10)}),/server-side Supabase credential/);
 assert.throws(()=>createGenerationCreditGrantOutboxRelay({...common,serviceRoleKey:"x".repeat(20),workerId:"bad worker"}),/worker identity/);
 assert.throws(()=>createGenerationCreditGrantOutboxRelay({...common,serviceRoleKey:"x".repeat(20),workerId:worker,timeoutMs:100}),/timeout/);
});

test("rejects oversized claim batches and invalid JSON responses before granting",async()=>{
 let grants=0;
 const oversized=createGenerationCreditGrantOutboxRelay({
  supabaseUrl:"https://example.supabase.co",serviceRoleKey:"server-only-test-secret",workerId:worker,
  neonFinancials:{grantCredits:async()=>{grants++;return{ledgerId:ledger,balance:1};}},
  fetchImpl:async()=>response(new Array(2).fill({}),true)
 });
 await assert.rejects(()=>oversized.drain({limit:1}),{code:"CREDIT_GRANT_OUTBOX_INVALID_RECEIPT"});
 const malformed=createGenerationCreditGrantOutboxRelay({
  supabaseUrl:"https://example.supabase.co",serviceRoleKey:"server-only-test-secret",workerId:worker,
  neonFinancials:{grantCredits:async()=>{grants++;return{ledgerId:ledger,balance:1};}},
  fetchImpl:async()=>response("{not-json",true)
 });
 await assert.rejects(()=>malformed.drain(),{code:"CREDIT_GRANT_OUTBOX_RESPONSE_INVALID"});
 assert.equal(grants,0);
});

test("bounds and parses RPC responses before using database receipts",async()=>{
 const relay=createGenerationCreditGrantOutboxRelay({
  supabaseUrl:"https://example.supabase.co",serviceRoleKey:"server-only-test-secret",workerId:worker,
  neonFinancials:{grantCredits:async()=>{throw new Error("must not grant");}},
  fetchImpl:async()=>response("x".repeat(256*1024+1),true)
 });
 await assert.rejects(()=>relay.drain(),{code:"CREDIT_GRANT_OUTBOX_RESPONSE_INVALID"});
});

test("maps transport aborts to a retryable relay timeout without exposing credentials",async()=>{
 const relay=createGenerationCreditGrantOutboxRelay({
  supabaseUrl:"https://example.supabase.co",serviceRoleKey:"server-only-test-secret",workerId:worker,
  neonFinancials:{grantCredits:async()=>({})},
  fetchImpl:async()=>{throw Object.assign(new Error("aborted"),{name:"AbortError"});}
 });
 await assert.rejects(()=>relay.drain(),{code:"CREDIT_GRANT_OUTBOX_TIMEOUT"});
});

test("rejects failed database responses without forwarding provider or secret details",async()=>{
 const relay=createGenerationCreditGrantOutboxRelay({
  supabaseUrl:"https://example.supabase.co",serviceRoleKey:"server-only-test-secret",workerId:worker,
  neonFinancials:{grantCredits:async()=>({})},
  fetchImpl:async()=>response("internal database detail",false)
 });
 await assert.rejects(()=>relay.drain(),error=>{
  assert.equal(error.code,"CREDIT_GRANT_OUTBOX_DATABASE_ERROR");
  assert.equal(error.message,"Credit grant outbox database operation failed.");
  return true;
});
});

test("enforces the RPC response cap while streaming, before buffering an oversized body",async()=>{
 const body=new ReadableStream({
  start(controller){controller.enqueue(new TextEncoder().encode("x".repeat(256*1024+1)));controller.close();}
 });
 const relay=createGenerationCreditGrantOutboxRelay({
  supabaseUrl:"https://example.supabase.co",serviceRoleKey:"server-only-test-secret",workerId:worker,
  neonFinancials:{grantCredits:async()=>{throw new Error("must not grant");}},
  fetchImpl:async()=>({ok:true,status:200,body,text:async()=>"unreachable"})
 });
 await assert.rejects(()=>relay.drain(),{code:"CREDIT_GRANT_OUTBOX_RESPONSE_INVALID"});
});
