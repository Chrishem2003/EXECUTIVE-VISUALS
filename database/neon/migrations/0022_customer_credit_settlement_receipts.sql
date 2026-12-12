-- Batch 251: return the actual customer-credit reservation and optional immutable ledger entry receipt.
-- Source-controlled only. Apply to the isolated Neon staging branch only after separate explicit approval.
begin;

create or replace function executive_visuals.settle_video_generation_customer_credits_receipt_v1(
 p_job_id uuid,p_owner_id uuid,p_provider text,p_actual_credits bigint,p_evidence jsonb
) returns table(
 balance bigint,adjustment bigint,replayed boolean,settlement_receipt_id uuid,ledger_entry_id uuid
)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare settled record; credit_row executive_visuals.billing_credit_reservations; entry_id uuid;
begin
 select * into settled
 from executive_visuals.settle_video_generation_customer_credits_v1(
  p_job_id,p_owner_id,p_provider,p_actual_credits,p_evidence
 );
 select * into credit_row from executive_visuals.billing_credit_reservations
  where job_id=p_job_id and owner_id=p_owner_id for update;
 if credit_row.id is null or credit_row.state<>'settled' or credit_row.actual_credits is distinct from p_actual_credits
  or credit_row.evidence->>'evidenceId' is distinct from p_evidence->>'evidenceId'
  or credit_row.evidence->>'evidenceReference' is distinct from p_evidence->>'evidenceReference' then
  raise exception 'VIDEO_CUSTOMER_CREDIT_SETTLEMENT_RECEIPT_INVALID';
 end if;
 select id into entry_id from executive_visuals.billing_credit_ledger
  where owner_id=p_owner_id and idempotency_key='credit-finalize:'||credit_row.id::text;
 return query select settled.balance,settled.adjustment,settled.replayed,credit_row.id,entry_id;
end $$;

create or replace function executive_visuals.customer_credit_settlement_receipt_ready_v1()
returns boolean language sql stable security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regprocedure('executive_visuals.settle_video_generation_customer_credits_receipt_v1(uuid,uuid,text,bigint,jsonb)') is not null
  and to_regclass('executive_visuals.billing_credit_reservations') is not null
  and to_regclass('executive_visuals.billing_credit_ledger') is not null;
$$;

revoke all on function executive_visuals.settle_video_generation_customer_credits_receipt_v1(uuid,uuid,text,bigint,jsonb) from public;
revoke all on function executive_visuals.customer_credit_settlement_receipt_ready_v1() from public;
grant execute on function executive_visuals.settle_video_generation_customer_credits_receipt_v1(uuid,uuid,text,bigint,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.customer_credit_settlement_receipt_ready_v1() to executive_visuals_worker_login;

commit;
