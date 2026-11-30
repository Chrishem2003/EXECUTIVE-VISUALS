import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const reservationSql = await readFile(new URL("../../supabase/migrations/20261109230000_cloud_customer_credit_reservations.sql", import.meta.url), "utf8");
const jobSettlementSql = await readFile(new URL("../../supabase/migrations/20261109250000_cloud_customer_credit_job_settlement.sql", import.meta.url), "utf8");
const entitlementSql = await readFile(new URL("../../supabase/migrations/20261111230000_video_generation_entitlement_gate.sql", import.meta.url), "utf8");
const executor = await readFile(new URL("../cloud-video-generation-job-executor.mjs", import.meta.url), "utf8");
const ledger = await readFile(new URL("../cloud-customer-credit-ledger.mjs", import.meta.url), "utf8");

test("premium provider worker reserves credits before the durable provider submission begins", () => {
  assert.match(ledger, /reserve_generation_credits/);
  assert.match(ledger, /p_owner_id:\s*ownerId[\s\S]*?p_job_id:\s*jobId[\s\S]*?p_credits:\s*credits[\s\S]*?p_idempotency_key:\s*idempotencyKey/);
  assert.match(executor, /customerCredits\.reserveJob\([\s\S]*?credits:\s*preflightQuote\.maximumCustomerCredits[\s\S]*?idempotencyKey:\s*"video-generation:"\s*\+\s*job\.id[\s\S]*?ledger\.begin/);
  assert.match(executor, /if \(input\.workflowQuoteId \|\| commercialCreditProvider\)/);
});

test("credit reserve RPC is job-owned, idempotent, balance checked and service-role only", () => {
  assert.match(reservationSql, /create or replace function executive_visuals\.reserve_generation_credits\(/);
  assert.match(reservationSql, /where j\.id=p_job_id and j\.owner_id=p_owner_id/);
  assert.match(reservationSql, /where r\.idempotency_key=p_idempotency_key/);
  assert.match(reservationSql, /if current_balance < p_credits then raise exception 'BILLING_INSUFFICIENT_CREDITS'/);
  assert.match(reservationSql, /revoke all on function executive_visuals\.reserve_generation_credits\(uuid,uuid,bigint,text\) from public,anon,authenticated/);
  assert.match(entitlementSql, /assert_video_generation_entitlement\(p_owner_id\)/);
});

test("settlement cannot overdraft the customer wallet and uses bounded provider evidence", () => {
  assert.match(reservationSql, /if current_balance < -delta then[\s\S]*?BILLING_INSUFFICIENT_CREDITS_FOR_SETTLEMENT/);
  assert.match(reservationSql, /a\.status='active' for update/);
  assert.match(jobSettlementSql, /p_actual_credits > 1000000000/);
  assert.match(jobSettlementSql, /provider_task_receipt/);
  assert.match(jobSettlementSql, /where r\.job_id=p_job_id and r\.owner_id=p_owner_id/);
});

test("credit reservations are additive and do not mutate existing user or financial records", () => {
  assert.doesNotMatch(reservationSql + jobSettlementSql, /\b(drop\s+table|truncate\s+table|delete\s+from)\b/i);
});
