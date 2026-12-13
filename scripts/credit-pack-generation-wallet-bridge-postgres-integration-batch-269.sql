-- Batch 268 integration test. Run only against disposable billing PostgreSQL.
begin;
insert into auth.users(id,email)
values('62626868-6262-4262-8626-626268682680','batch268-credit-sync@example.test')
on conflict(id) do nothing;
insert into executive_visuals.billing_products(product_code,name,description,amount_minor,currency,credit_units,active)
values('batch268-neon-sync-pack','Batch 268 Neon sync pack','Disposable outbox integration fixture',18000,'UGX',6000,true)
on conflict(product_code) do update set amount_minor=excluded.amount_minor,currency=excluded.currency,
 credit_units=excluded.credit_units,active=true,updated_at=now();
set role service_role;
do $batch268$
declare v_owner_id constant uuid:='62626868-6262-4262-8626-626268682680';
 payment jsonb; settled jsonb; first_claim record; second_claim record;
 payment_id uuid; neon_ledger uuid:='72626868-7262-4262-8626-726268682680';
 outbox_count integer; outbox_status text; attempts_count integer; billing_grant_count integer; billing_balance bigint;
begin
 payment:=executive_visuals.reserve_credit_pack_purchase(v_owner_id,'batch268-neon-sync-pack','pesapal',
  'batch268-credit-sync@example.test','batch268-sync-idempotency-0001','EVP-BATCH268-SYNC-0001');
 payment_id:=(payment->>'paymentId')::uuid;
 settled:=executive_visuals.finalize_credit_pack_purchase(payment_id,'pesapal-batch268-transaction-001',
  jsonb_build_object('status','succeeded','amount_minor',18000,'currency','UGX','reference',payment->>'txRef'),now());
 if settled->>'status'<>'successful' or settled->>'creditGrantInserted'<>'true' then
  raise exception 'Verified purchase did not finalize before the outbox trigger';
 end if;
 select count(*) into outbox_count from executive_visuals.generation_credit_grant_outbox
  where payment_transaction_id=payment_id and owner_id=v_owner_id and credit_units=6000
   and idempotency_key='credit-pack-neon-wallet:'||payment_id::text and status='pending';
 if outbox_count<>1 then raise exception 'Verified credit grant did not create exactly one pending Neon outbox record'; end if;

 select count(*),coalesce(sum(amount),0) into billing_grant_count,billing_balance
  from executive_visuals.billing_credit_ledger
  where owner_id=v_owner_id and event_type='grant'
   and idempotency_key='credit-pack-billing-wallet:'||payment_id::text
   and evidence->>'paymentTransactionId'=payment_id::text;
 if billing_grant_count<>1 or billing_balance<>6000 then
  raise exception 'Verified credit pack was not mirrored exactly once into the Supabase generation wallet';
 end if;

 select * into first_claim from executive_visuals.claim_generation_credit_grants_v1('batch268-worker',10,90)
  where payment_transaction_id=payment_id;
 if first_claim.id is null or first_claim.lease_token is null then raise exception 'Outbox row was not claimed'; end if;
 if (executive_visuals.retry_generation_credit_grant_v1(first_claim.id,'batch268-worker',first_claim.lease_token,'NEON_TEMPORARY_FAILURE')->>'retried')::boolean is not true then
  raise exception 'Retry did not return the grant to pending'; end if;

 -- Advance the disposable fixture clock past the bounded retry delay.
 update executive_visuals.generation_credit_grant_outbox set available_at=clock_timestamp() where id=first_claim.id;

 select * into second_claim from executive_visuals.claim_generation_credit_grants_v1('batch268-worker',10,90)
  where payment_transaction_id=payment_id;
 if second_claim.id is null or second_claim.lease_token is null
    or second_claim.id<>first_claim.id or second_claim.lease_token=first_claim.lease_token then
  raise exception 'Outbox retry did not issue a fresh lease for the same idempotent grant'; end if;
 if (executive_visuals.complete_generation_credit_grant_v1(second_claim.id,'batch268-worker',second_claim.lease_token,
   neon_ledger,6000)->>'completed')::boolean is not true then
  raise exception 'Outbox delivery acknowledgement failed'; end if;

 settled:=executive_visuals.finalize_credit_pack_purchase(payment_id,'pesapal-batch268-transaction-001',
  jsonb_build_object('status','succeeded','amount_minor',18000,'currency','UGX','reference',payment->>'txRef'),now());
 select count(*),max(status),max(attempts) into outbox_count,outbox_status,attempts_count
  from executive_visuals.generation_credit_grant_outbox where payment_transaction_id=payment_id;
 if outbox_count<>1 or outbox_status<>'delivered' or attempts_count<>2 then
  raise exception 'Outbox replay duplicated or regressed the delivered Neon wallet grant'; end if;
 select count(*),coalesce(sum(amount),0) into billing_grant_count,billing_balance
  from executive_visuals.billing_credit_ledger
  where owner_id=v_owner_id and event_type='grant'
   and idempotency_key='credit-pack-billing-wallet:'||payment_id::text;
 if billing_grant_count<>1 or billing_balance<>6000 then
  raise exception 'Payment replay duplicated the Supabase generation-wallet credit grant';
 end if;
end;
$batch268$;
reset role;
rollback;
