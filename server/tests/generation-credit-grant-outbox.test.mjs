import test from "node:test";
import assert from "node:assert/strict";
import {createGenerationCreditGrantOutboxRelay} from "../generation-credit-grant-outbox.mjs";

const owner="123e4567-e89b-42d3-a456-426614174000";
const payment="223e4567-e89b-42d3-a456-426614174000";
const outbox="323e4567-e89b-42d3-a456-426614174000";
const lease="423e4567-e89b-42d3-a456-426614174000";
const ledger="523e4567-e89b-42d3-a456-426614174000";
const worker="credit-sync-worker-1";
function response(value,ok=true){return{ok,status:ok?200:503,json:async()=>value};}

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
 assert.throws(()=>createGenerationCreditGrantOutboxRelay({supabaseUrl:"http://example.supabase.co",serviceRoleKey:"server-only-test-secret",workerId:worker,neonFinancials:{grantCredits:async()=>({ledgerId:ledger,balance:1})}}),/HTTPS origin/);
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

test("relay rejects URL credentials, paths, queries and fragments",()=>{
 for(const supabaseUrl of [
  "https://user:password@example.supabase.co",
  "https://example.supabase.co/rest/v1",
  "https://example.supabase.co?apikey=leak",
  "https://example.supabase.co#fragment"
 ]){
  assert.throws(()=>createGenerationCreditGrantOutboxRelay({
   supabaseUrl,serviceRoleKey:"server-only-test-secret",workerId:worker,
   neonFinancials:{grantCredits:async()=>({ledgerId:ledger,balance:1})}
  }),/HTTPS origin/);
 }
});

test("outbox RPC requests carry a bounded abort signal and clear the timer after success",async()=>{
 let options;
 const relay=createGenerationCreditGrantOutboxRelay({
  supabaseUrl:"https://example.supabase.co/",serviceRoleKey:"server-only-test-secret",
  workerId:worker,timeoutMs:1000,
  neonFinancials:{grantCredits:async()=>({ledgerId:ledger,balance:1})},
  fetchImpl:async(_url,value)=>{options=value;return response([]);}
 });
 assert.deepEqual(await relay.drain(),{claimed:0,delivered:0,retried:0,failed:0});
 assert.ok(options.signal instanceof AbortSignal);
 assert.equal(options.signal.aborted,false);
 assert.equal(options.headers.apikey,"server-only-test-secret");
});

test("outbox RPC timeout is reported with a stable code and no secret material",async()=>{
 const relay=createGenerationCreditGrantOutboxRelay({
  supabaseUrl:"https://example.supabase.co",serviceRoleKey:"server-only-test-secret",
  workerId:worker,timeoutMs:1000,
  neonFinancials:{grantCredits:async()=>({ledgerId:ledger,balance:1})},
  fetchImpl:async(_url,{signal})=>new Promise((_resolve,reject)=>{
   signal.addEventListener("abort",()=>reject(Object.assign(new Error("aborted"),{name:"AbortError"})),{once:true});
  })
 });
 await assert.rejects(relay.drain(),error=>{
  assert.equal(error.code,"CREDIT_GRANT_OUTBOX_TIMEOUT");
  assert.equal(error.message.includes("server-only-test-secret"),false);
  return true;
 });
});

test("outbox RPC malformed JSON is normalized without leaking response or credentials",async()=>{
 const relay=createGenerationCreditGrantOutboxRelay({
  supabaseUrl:"https://example.supabase.co",serviceRoleKey:"server-only-test-secret",
  workerId:worker,neonFinancials:{grantCredits:async()=>({ledgerId:ledger,balance:1})},
  fetchImpl:async()=>({ok:true,json:async()=>{throw new Error("server-only-test-secret malformed");}})
 });
 await assert.rejects(relay.drain(),error=>{
  assert.equal(error.code,"CREDIT_GRANT_OUTBOX_INVALID_RESPONSE");
  assert.equal(error.message.includes("server-only-test-secret"),false);
  return true;
 });
});

test("verified subscription-period grant is mirrored into Neon with a separate idempotency namespace",async()=>{
 const calls=[],grants=[];
 const relay=createGenerationCreditGrantOutboxRelay({
  supabaseUrl:"https://example.supabase.co",serviceRoleKey:"server-only-test-secret",
  workerId:worker,neonFinancials:{grantCredits:async value=>{grants.push(value);return{ledgerId:ledger,balance:12900,replayed:false};}},
  fetchImpl:async(url,options)=>{calls.push({url,body:JSON.parse(options.body)});return response(
   url.endsWith("claim_generation_credit_grants_v1")?[{
    id:outbox,owner_id:owner,payment_transaction_id:payment,credit_units:"12000",
    idempotency_key:"subscription-neon-wallet:"+payment,lease_token:lease
   }]:{completed:true}
  );}
 });
 assert.deepEqual(await relay.drain(),{claimed:1,delivered:1,retried:0,failed:0});
 assert.equal(grants[0].amount,12000);
 assert.equal(grants[0].idempotencyKey,"subscription-neon-wallet:"+payment);
 assert.equal(grants[0].evidence.source,"verified_subscription_payment");
 assert.equal(grants[0].evidence.paymentTransactionId,payment);
 assert.equal(calls[1].body.p_neon_ledger_id,ledger);
});

test("subscription grant migration keeps credit-pack grants and backfills verified subscription periods",async()=>{
 const {readFile}=await import("node:fs/promises");
 const sql=await readFile(new URL("../../supabase/migrations/20261217160000_subscription_credit_neon_wallet_outbox_batch358.sql",import.meta.url),"utf8");
 assert.match(sql,/credit_pack_purchase/);
 assert.match(sql,/subscription_purchase/);
 assert.match(sql,/subscription_renewal/);
 assert.match(sql,/flutterwave.*paddle.*pesapal/s);
 assert.match(sql,/expected_credits<>new\.credit_delta/);
 assert.match(sql,/subscription-neon-wallet:/);
 assert.match(sql,/credit-pack-neon-wallet:/);
 assert.match(sql,/period_start/);
 assert.match(sql,/period_end/);
 assert.match(sql,/try_parse_subscription_period_v1/);
 assert.match(sql,/exception when others then/);
 assert.match(sql,/s\.provider=p\.provider/);
 assert.match(sql,/s\.included_credits=l\.credit_delta/);
 assert.match(sql,/SUBSCRIPTION_NEON_GRANT_EVIDENCE_INVALID/);
 assert.match(sql,/on conflict\(payment_transaction_id\) do nothing/);
});
