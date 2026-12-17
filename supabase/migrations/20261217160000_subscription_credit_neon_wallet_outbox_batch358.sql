-- Batch 358: mirror verified subscription-period credit grants into the
-- existing Neon execution-wallet outbox. Supabase remains the source ledger.
begin;

create or replace function executive_visuals.enqueue_verified_customer_credit_neon_grant_v1()
returns trigger language plpgsql security definer
set search_path=pg_catalog,executive_visuals
as $enqueue_verified_customer_credit_neon_grant_v1$
declare
 payment_row executive_visuals.payment_transactions%rowtype;
 payment_purpose text;
 outbox_key text;
 subscription_id uuid;
 period_start timestamptz;
 period_end timestamptz;
 expected_credits bigint;
begin
 if new.entry_type<>'purchase_grant' or new.payment_transaction_id is null then return new; end if;

 select * into payment_row from executive_visuals.payment_transactions
  where id=new.payment_transaction_id and owner_id=new.owner_id;
 if not found or payment_row.status<>'successful' then return new; end if;
 if new.credit_delta<=0 then raise exception 'CUSTOMER_NEON_GRANT_MUST_BE_POSITIVE'; end if;

 payment_purpose:=coalesce(payment_row.metadata->>'payment_purpose','');
 if payment_purpose='credit_pack_purchase' then
  outbox_key:='credit-pack-neon-wallet:'||payment_row.id::text;
 elsif payment_purpose in ('subscription_purchase','subscription_renewal') then
  if payment_row.provider not in ('flutterwave','paddle','pesapal') then
   raise exception 'SUBSCRIPTION_NEON_GRANT_PROVIDER_UNSUPPORTED';
  end if;
  begin
   subscription_id:=nullif(new.metadata->>'subscription_id','')::uuid;
   period_start:=nullif(new.metadata->>'period_start','')::timestamptz;
   period_end:=nullif(new.metadata->>'period_end','')::timestamptz;
  exception when others then
   raise exception 'SUBSCRIPTION_NEON_GRANT_PERIOD_INVALID';
  end;
  select s.included_credits into expected_credits
   from executive_visuals.customer_subscriptions s
   where s.id=subscription_id and s.owner_id=new.owner_id
     and s.plan_code=new.metadata->>'plan_code';
  if subscription_id is null
     or subscription_id::text is distinct from payment_row.metadata->>'subscription_id'
     or nullif(new.metadata->>'plan_code','') is null
     or new.metadata->>'plan_code' is distinct from payment_row.metadata->>'plan_code'
     or period_start is null or period_end is null or period_end<=period_start
     or expected_credits is null or expected_credits<>new.credit_delta then
   raise exception 'SUBSCRIPTION_NEON_GRANT_EVIDENCE_INVALID';
  end if;
  outbox_key:='subscription-neon-wallet:'||payment_row.id::text;
 else
  return new;
 end if;

 insert into executive_visuals.generation_credit_grant_outbox(
  owner_id,payment_transaction_id,credit_units,idempotency_key
 ) values(new.owner_id,payment_row.id,new.credit_delta,outbox_key)
 on conflict(payment_transaction_id) do nothing;

 if not exists(
  select 1 from executive_visuals.generation_credit_grant_outbox o
  where o.payment_transaction_id=payment_row.id
    and o.owner_id=new.owner_id
    and o.credit_units=new.credit_delta
    and o.idempotency_key=outbox_key
 ) then
  raise exception 'CUSTOMER_NEON_GRANT_OUTBOX_CONFLICT';
 end if;
 return new;
end;
$enqueue_verified_customer_credit_neon_grant_v1$;

drop trigger if exists ev_verified_credit_pack_neon_grant_outbox on executive_visuals.credit_ledger;
drop trigger if exists ev_verified_customer_credit_neon_grant_outbox on executive_visuals.credit_ledger;
drop function if exists executive_visuals.enqueue_verified_credit_pack_neon_grant_v1();

create trigger ev_verified_customer_credit_neon_grant_outbox
 after insert on executive_visuals.credit_ledger
 for each row execute function executive_visuals.enqueue_verified_customer_credit_neon_grant_v1();

-- Backfill verified subscription initial-purchase and renewal grants that were
-- already written to the authoritative Supabase ledger before this relay existed.
insert into executive_visuals.generation_credit_grant_outbox(
 owner_id,payment_transaction_id,credit_units,idempotency_key
)
select l.owner_id,p.id,l.credit_delta,'subscription-neon-wallet:'||p.id::text
from executive_visuals.credit_ledger l
join executive_visuals.payment_transactions p
 on p.id=l.payment_transaction_id and p.owner_id=l.owner_id
join executive_visuals.customer_subscriptions s
 on s.id::text=l.metadata->>'subscription_id' and s.owner_id=l.owner_id
 and s.plan_code=l.metadata->>'plan_code'
where l.entry_type='purchase_grant' and l.credit_delta>0
 and p.status='successful'
 and p.provider in ('flutterwave','paddle','pesapal')
 and p.metadata->>'payment_purpose' in ('subscription_purchase','subscription_renewal')
 and l.metadata->>'subscription_id'=p.metadata->>'subscription_id'
 and l.metadata->>'plan_code'=p.metadata->>'plan_code'
 and nullif(l.metadata->>'period_start','') is not null
 and nullif(l.metadata->>'period_end','') is not null
 and (l.metadata->>'period_end')::timestamptz>(l.metadata->>'period_start')::timestamptz
on conflict(payment_transaction_id) do nothing;

do $subscription_neon_grant_backfill_check$
begin
 if exists(
  select 1
  from executive_visuals.credit_ledger l
  join executive_visuals.payment_transactions p
   on p.id=l.payment_transaction_id and p.owner_id=l.owner_id
  where l.entry_type='purchase_grant' and l.credit_delta>0
   and p.status='successful'
   and p.metadata->>'payment_purpose' in ('subscription_purchase','subscription_renewal')
   and (
    p.provider not in ('flutterwave','paddle','pesapal')
    or l.metadata->>'subscription_id' is distinct from p.metadata->>'subscription_id'
    or l.metadata->>'plan_code' is distinct from p.metadata->>'plan_code'
    or nullif(l.metadata->>'period_start','') is null
    or nullif(l.metadata->>'period_end','') is null
    or (l.metadata->>'period_end')::timestamptz<=(l.metadata->>'period_start')::timestamptz
    or not exists(
     select 1 from executive_visuals.customer_subscriptions s
     where s.id::text=l.metadata->>'subscription_id' and s.owner_id=l.owner_id
       and s.plan_code=l.metadata->>'plan_code'
    )
   )
 ) then
  raise exception 'SUBSCRIPTION_NEON_GRANT_BACKFILL_INVALID';
 end if;

 if exists(
  select 1
  from executive_visuals.credit_ledger l
  join executive_visuals.payment_transactions p
   on p.id=l.payment_transaction_id and p.owner_id=l.owner_id
  join executive_visuals.customer_subscriptions s
   on s.id::text=l.metadata->>'subscription_id' and s.owner_id=l.owner_id
   and s.plan_code=l.metadata->>'plan_code'
  where l.entry_type='purchase_grant' and l.credit_delta>0
   and p.status='successful'
   and p.provider in ('flutterwave','paddle','pesapal')
   and p.metadata->>'payment_purpose' in ('subscription_purchase','subscription_renewal')
   and l.metadata->>'subscription_id'=p.metadata->>'subscription_id'
   and l.metadata->>'plan_code'=p.metadata->>'plan_code'
   and nullif(l.metadata->>'period_start','') is not null
   and nullif(l.metadata->>'period_end','') is not null
   and (l.metadata->>'period_end')::timestamptz>(l.metadata->>'period_start')::timestamptz
   and not exists(
    select 1 from executive_visuals.generation_credit_grant_outbox o
    where o.payment_transaction_id=p.id and o.owner_id=p.owner_id
      and o.credit_units=l.credit_delta
      and o.idempotency_key='subscription-neon-wallet:'||p.id::text
   )
 ) then
  raise exception 'SUBSCRIPTION_NEON_GRANT_BACKFILL_INCOMPLETE';
 end if;
end;
$subscription_neon_grant_backfill_check$;

comment on function executive_visuals.enqueue_verified_customer_credit_neon_grant_v1()
 is 'Mirrors verified credit-pack and subscription-period purchase grants into the existing idempotent Neon wallet outbox.';

comment on table executive_visuals.generation_credit_grant_outbox is
 'Transactional outbox mirroring verified Supabase credit-pack and subscription-period grants into the isolated Neon execution wallet; grants are idempotent and retried.';

revoke all on function executive_visuals.enqueue_verified_customer_credit_neon_grant_v1() from public,anon,authenticated;
commit;
