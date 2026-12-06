import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration=await readFile(new URL("../../supabase/migrations/20261206150000_elevenlabs_audio_credit_reservations.sql",import.meta.url),"utf8");
const ledger=await readFile(new URL("../cloud-customer-credit-ledger.mjs",import.meta.url),"utf8");
const neonMigration=await readFile(new URL("../../database/neon/migrations/0012_audio_provider_cost_ceilings.sql",import.meta.url),"utf8");

test("ElevenLabs audio reservations are independent of video job rows and scoped to owner/project/operation",()=>{
 assert.match(migration,/create table if not exists executive_visuals\.billing_audio_credit_reservations/);
 assert.match(migration,/owner_id uuid not null references executive_visuals\.billing_credit_accounts/);
 assert.match(migration,/project_scope_id text not null/);
 assert.match(migration,/provider text not null default 'elevenlabs'/);
 assert.match(migration,/operation text not null check \(operation in \('speech\.generate','sound_effect\.generate','dubbing\.create'\)\)/);
 assert.match(migration,/request_hash text not null check \(request_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/);
 assert.match(migration,/quote_id uuid not null unique/);
 assert.doesNotMatch(migration,/job_id uuid references executive_visuals\.jobs/);
});

test("audio reservation RPC is balance checked, idempotent, RLS protected and service-role only",()=>{
 assert.match(migration,/alter table executive_visuals\.billing_audio_credit_reservations enable row level security/);
 assert.match(migration,/revoke all on executive_visuals\.billing_audio_credit_reservations from public, anon, authenticated/);
 assert.match(migration,/reserve_audio_generation_credits\(/);
 assert.match(migration,/where r\.idempotency_key=p_idempotency_key/);
 assert.match(migration,/if current_balance < p_reserved_credits then raise exception 'BILLING_INSUFFICIENT_CREDITS'/);
 assert.match(migration,/grant execute on function executive_visuals\.reserve_audio_generation_credits[\s\S]*?to service_role/);
});

test("audio settlement enforces provider evidence, cost ceiling, no overdraft and exact replay",()=>{
 assert.match(migration,/settle_audio_generation_credit_reservation\(/);
 assert.match(migration,/BILLING_AUDIO_PROVIDER_COST_EXCEEDS_RESERVED_CEILING/);
 assert.match(migration,/BILLING_INSUFFICIENT_CREDITS_FOR_AUDIO_SETTLEMENT/);
 assert.match(migration,/provider_usage_reconciliation/);
 assert.match(migration,/verified_no_charge_cancellation/);
 assert.match(migration,/reservation\.evidence<>p_evidence/);
 assert.match(migration,/grant execute on function executive_visuals\.settle_audio_generation_credit_reservation[\s\S]*?to service_role/);
});

test("server credit ledger exposes dedicated audio reserve, settle and verified release methods",()=>{
 assert.match(ledger,/async reserveAudio\(/);
 assert.match(ledger,/reserve_audio_generation_credits/);
 assert.match(ledger,/async settleAudio\(/);
 assert.match(ledger,/settle_audio_generation_credit_reservation/);
 assert.match(ledger,/async releaseAudio\(/);
 assert.match(ledger,/verified_no_charge_cancellation/);
});

test("Neon audio journal migration persists provider ceilings and immutable commercial policy snapshots",()=>{
 assert.match(neonMigration,/add column if not exists provider_cost_ceiling_usd numeric/);
 assert.match(neonMigration,/add column if not exists commercial_policy_snapshot jsonb/);
 assert.match(neonMigration,/jsonb_typeof\(commercial_policy_snapshot\) = 'object'/);
 assert.doesNotMatch(neonMigration,/\b(drop\s+table|truncate\s+table|delete\s+from)\b/i);
});

test("audio credit migration is additive and never deletes existing financial records",()=>{
 assert.doesNotMatch(migration,/\b(drop\s+table|truncate\s+table|delete\s+from)\b/i);
});
