import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const migration=await readFile(new URL("../../supabase/migrations/20261217170000_customer_provider_spend_guard_batch360.sql",import.meta.url),"utf8");

test("account provider-spend guard is additive and disabled until explicitly activated",()=>{
 assert.match(migration,/customer_provider_spend_guard_config[\s\S]*?enabled boolean not null default false/i);
 assert.match(migration,/values\(true,false\) on conflict\(singleton\) do nothing/i);
 assert.doesNotMatch(migration,/\b(drop\s+table|truncate\s+table|delete\s+from)\b/i);
});

test("monthly caps require immutable 20-account p95 evidence and an approval digest",()=>{
 assert.match(migration,/sample_active_accounts integer not null check\(sample_active_accounts>=20\)/i);
 assert.match(migration,/evidence_hash text not null check\(evidence_hash ~ '\^\[a-f0-9\]\{64\}\$'\)/i);
 assert.match(migration,/approval_hash text not null check\(approval_hash ~ '\^\[a-f0-9\]\{64\}\$'\)/i);
 assert.match(migration,/monthly_limit_amount <= p95_provider_cost_minor::numeric \/ 100/i);
 assert.match(migration,/CUSTOMER_PROVIDER_SPEND_LIMIT_EVIDENCE_IMMUTABLE/);
 assert.match(migration,/new\.active/);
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
 assert.match(migration,/unique\(job_id\)/i);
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
