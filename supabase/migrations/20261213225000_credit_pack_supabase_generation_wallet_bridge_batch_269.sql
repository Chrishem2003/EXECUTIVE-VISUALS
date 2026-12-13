-- Batch 269: make verified prepaid credit packs spendable by Supabase cloud generation
-- and project shared wallets, while retaining the Batch 268 Neon outbox mirror.
begin;

create or replace function executive_visuals.enqueue_verified_credit_pack_neon_grant_v1()
returns trigger language plpgsql security definer
set search_path=pg_catalog,executive_visuals
as $enqueue_verified_credit_pack_neon_grant_v1$
declare payment_row executive_visuals.payment_transactions%rowtype;
begin
 if new.entry_type<>'purchase_grant' or new.payment_transaction_id is null then return new; end if;
 select * into payment_row from executive_visuals.payment_transactions
  where id=new.payment_transaction_id and owner_id=new.owner_id;
 if not found or payment_row.status<>'successful'
    or payment_row.metadata->>'payment_purpose'<>'credit_pack_purchase' then return new; end if;
 if new.credit_delta<=0 then raise exception 'CREDIT_PACK_GENERATION_GRANT_MUST_BE_POSITIVE'; end if;

 -- This grant is committed atomically with the customer-facing purchase grant.
 -- The same immutable payment ID is used on every replay.
 perform * from executive_visuals.grant_generation_credits(
  new.owner_id,new.credit_delta,
  'credit-pack-billing-wallet:'||payment_row.id::text,
  'Verified prepaid credit pack',
  jsonb_build_object('source','verified_credit_pack_purchase','paymentTransactionId',payment_row.id::text)
 );

 -- Batch 268's Neon relay is a durable mirror, not the source of truth.
 insert into executive_visuals.generation_credit_grant_outbox(
  owner_id,payment_transaction_id,credit_units,idempotency_key
 ) values(
  new.owner_id,payment_row.id,new.credit_delta,'credit-pack-neon-wallet:'||payment_row.id::text
 ) on conflict(payment_transaction_id) do nothing;
 return new;
end;
$enqueue_verified_credit_pack_neon_grant_v1$;

-- Backfill existing verified credit-pack purchases into the Supabase generation
-- ledger. This also makes previously purchased credits usable by project pools.
do $backfill_verified_credit_pack_generation_credits$
declare row_value record;
begin
 for row_value in
  select distinct l.owner_id,p.id as payment_id,l.credit_delta
  from executive_visuals.credit_ledger l
  join executive_visuals.payment_transactions p
   on p.id=l.payment_transaction_id and p.owner_id=l.owner_id
  where l.entry_type='purchase_grant' and l.credit_delta>0
   and p.status='successful' and p.metadata->>'payment_purpose'='credit_pack_purchase'
 loop
  perform * from executive_visuals.grant_generation_credits(
   row_value.owner_id,row_value.credit_delta,
   'credit-pack-billing-wallet:'||row_value.payment_id::text,
   'Verified prepaid credit pack',
   jsonb_build_object('source','verified_credit_pack_purchase','paymentTransactionId',row_value.payment_id::text)
  );
  insert into executive_visuals.generation_credit_grant_outbox(
   owner_id,payment_transaction_id,credit_units,idempotency_key
  ) values(
   row_value.owner_id,row_value.payment_id,row_value.credit_delta,
   'credit-pack-neon-wallet:'||row_value.payment_id::text
  ) on conflict(payment_transaction_id) do nothing;
 end loop;
end;
$backfill_verified_credit_pack_generation_credits$;

revoke all on function executive_visuals.enqueue_verified_credit_pack_neon_grant_v1() from public,anon,authenticated;
commit;
