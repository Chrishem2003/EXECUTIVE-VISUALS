-- Batch 268 and 358 integration test. Run only against disposable billing PostgreSQL.
begin;
-- Exception-safe parser used to model historical billing metadata.
create or replace function executive_visuals.try_parse_subscription_period_v1(p_value text)
returns timestamptz language plpgsql stable strict set search_path=pg_catalog
as $test_try_parse_subscription_period_v1$
begin
 return p_value::timestamptz;
exception when others then
 return null;
end;
$test_try_parse_subscription_period_v1$;

-- Legacy self-service fixtures can predate complete period evidence. They remain in
-- the authoritative Supabase ledger but must not be guessed into the Neon wallet.
do $batch358_legacy_evidence$
begin
 if executive_visuals.try_parse_subscription_period_v1('not-a-timestamp') is not null then
  raise exception 'Malformed historical billing period was accepted by safe timestamp validation';
 end if;
 if not exists(
  select 1
  from executive_visuals.payment_transactions p
  join executive_visuals.credit_ledger l
    on l.payment_transaction_id=p.id and l.owner_id=p.owner_id
  where p.tx_ref in ('EVS-SQL-INITIAL-01','EVS-SQL-REFERRAL-01','EVR-SQL-RENEWAL-01')
    and l.entry_type='purchase_grant'
    and (p.provider not in ('flutterwave','paddle','pesapal')
      or nullif(l.metadata->>'period_start','') is null
      or nullif(l.metadata->>'period_end','') is null)
 ) then
  raise exception 'Expected incomplete legacy subscription-period fixture was not present';
 end if;
 if exists(
  select 1
  from executive_visuals.payment_transactions p
  where p.tx_ref in ('EVS-SQL-INITIAL-01','EVS-SQL-REFERRAL-01','EVR-SQL-RENEWAL-01')
   and exists(
    select 1 from executive_visuals.credit_ledger l
    where l.payment_transaction_id=p.id and l.owner_id=p.owner_id
      and l.entry_type='purchase_grant'
      and (p.provider not in ('flutterwave','paddle','pesapal')
        or nullif(l.metadata->>'period_start','') is null
        or nullif(l.metadata->>'period_end','') is null
        or executive_visuals.try_parse_subscription_period_v1(l.metadata->>'period_end') is null
         or executive_visuals.try_parse_subscription_period_v1(l.metadata->>'period_start') is null
         or executive_visuals.try_parse_subscription_period_v1(l.metadata->>'period_end')
          <=executive_visuals.try_parse_subscription_period_v1(l.metadata->>'period_start'))
   )
   and not exists(
    select 1
    from executive_visuals.credit_ledger l
    join executive_visuals.customer_subscriptions s
      on s.id::text=l.metadata->>'subscription_id' and s.owner_id=l.owner_id
      and s.plan_code=l.metadata->>'plan_code'
      and s.provider=p.provider
    where l.payment_transaction_id=p.id and l.owner_id=p.owner_id
      and l.entry_type='purchase_grant' and l.credit_delta>0
      and p.status='successful'
      and p.provider in ('flutterwave','paddle','pesapal')
      and p.metadata->>'payment_purpose' in ('subscription_purchase','subscription_renewal')
      and l.metadata->>'subscription_id'=p.metadata->>'subscription_id'
      and l.metadata->>'plan_code'=p.metadata->>'plan_code'
      and s.included_credits=l.credit_delta
      and nullif(l.metadata->>'period_start','') is not null
      and nullif(l.metadata->>'period_end','') is not null
      and executive_visuals.try_parse_subscription_period_v1(l.metadata->>'period_end')
        >executive_visuals.try_parse_subscription_period_v1(l.metadata->>'period_start')
   )
   and exists(
    select 1 from executive_visuals.generation_credit_grant_outbox o
    where o.payment_transaction_id=p.id and o.owner_id=p.owner_id
      and o.idempotency_key like 'subscription-neon-wallet:%'
   )
 ) then
  raise exception 'Incomplete legacy subscription evidence was incorrectly mirrored to Neon';
 end if;
end;
$batch358_legacy_evidence$;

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
 v_plan_id uuid:='82626868-8262-4262-8626-826268682680';
 v_subscription_id uuid:='92626868-9262-4262-8626-926268682680';
 v_subscription_payment_id uuid; v_renewal_payment_id uuid;
 v_subscription_claim record; v_renewal_claim record; v_claim record;
 outbox_count integer; outbox_status text; attempts_count integer;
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
 -- Verified subscription initial-purchase and renewal grants use the same
 -- transactional outbox, but have a distinct idempotency namespace.
 insert into executive_visuals.subscription_plans(
  id,plan_code,name,description,status,billing_interval,amount_minor,currency,
  included_credits,entitlements,is_public
 ) values(
  v_plan_id,'batch358-monthly','Batch 358 Monthly','Disposable monthly subscription grant fixture',
  'active','monthly',25000,'UGX',12000,'{"ai_generation":true,"limits":{"maxConcurrentJobs":2}}'::jsonb,true
 ) on conflict(plan_code) do update set
  status='active',billing_interval='monthly',amount_minor=25000,currency='UGX',
  included_credits=12000,entitlements=excluded.entitlements,is_public=true
 returning id into v_plan_id;

 insert into executive_visuals.customer_subscriptions(
  id,owner_id,plan_id,plan_code,plan_version,status,billing_interval,amount_minor,currency,
  included_credits,entitlements_snapshot,provider,provider_subscription_id,current_period_start,current_period_end
 ) values(
  v_subscription_id,v_owner_id,v_plan_id,'batch358-monthly',1,'active','monthly',25000,'UGX',
  12000,'{"ai_generation":true,"limits":{"maxConcurrentJobs":2}}'::jsonb,'paddle','sub_aaaaaaaaaaaaaaaaaaaaaaaaaa',
  '2026-12-01T00:00:00Z'::timestamptz,'2027-01-01T00:00:00Z'::timestamptz
 );

 insert into executive_visuals.payment_transactions(
  owner_id,provider,provider_transaction_id,tx_ref,amount_minor,currency,status,
  payment_method,customer_email,description,metadata,paid_at,verified_at
 ) values(
  v_owner_id,'paddle','txn_aaaaaaaaaaaaaaaaaaaaaaaaaa','EVS-BATCH358-INITIAL',25000,'UGX','successful',
  'card','batch268-credit-sync@example.test','Verified initial subscription payment',
  jsonb_build_object('payment_purpose','subscription_purchase','subscription_id',v_subscription_id,
    'plan_code','batch358-monthly','provider','paddle'),now(),now()
 ) returning id into v_subscription_payment_id;

 insert into executive_visuals.credit_ledger(
  owner_id,entry_type,credit_delta,idempotency_key,payment_transaction_id,reason,metadata
 ) values(
  v_owner_id,'purchase_grant',12000,'subscription-purchase:'||v_subscription_payment_id::text,
  v_subscription_payment_id,'Verified included credits for initial subscription period',
  jsonb_build_object('subscription_id',v_subscription_id,'plan_code','batch358-monthly',
    'period_start','2026-12-01T00:00:00Z'::timestamptz,
    'period_end','2027-01-01T00:00:00Z'::timestamptz,'provider','paddle')
 );

 insert into executive_visuals.payment_transactions(
  owner_id,provider,provider_transaction_id,tx_ref,amount_minor,currency,status,
  payment_method,customer_email,description,metadata,paid_at,verified_at
 ) values(
  v_owner_id,'paddle','txn_bbbbbbbbbbbbbbbbbbbbbbbbbb','EVS-BATCH358-RENEWAL',25000,'UGX','successful',
  'card','batch268-credit-sync@example.test','Verified subscription renewal payment',
  jsonb_build_object('payment_purpose','subscription_renewal','subscription_id',v_subscription_id,
    'plan_code','batch358-monthly','provider','paddle','provider_subscription_id','sub_aaaaaaaaaaaaaaaaaaaaaaaaaa'),now(),now()
 ) returning id into v_renewal_payment_id;

 insert into executive_visuals.credit_ledger(
  owner_id,entry_type,credit_delta,idempotency_key,payment_transaction_id,reason,metadata
 ) values(
  v_owner_id,'purchase_grant',12000,'subscription-renewal:'||v_renewal_payment_id::text,
  v_renewal_payment_id,'Verified included credits for renewed subscription period',
  jsonb_build_object('subscription_id',v_subscription_id,'plan_code','batch358-monthly',
    'period_start','2027-01-01T00:00:00Z'::timestamptz,
    'period_end','2027-02-01T00:00:00Z'::timestamptz,'provider','paddle')
 );

 select count(*) into outbox_count from executive_visuals.generation_credit_grant_outbox
  where payment_transaction_id in (v_subscription_payment_id,v_renewal_payment_id)
   and idempotency_key in (
    'subscription-neon-wallet:'||v_subscription_payment_id::text,
    'subscription-neon-wallet:'||v_renewal_payment_id::text
   ) and credit_units=12000 and status='pending';
 if outbox_count<>2 then
  raise exception 'Verified initial and renewal subscription grants did not create two pending Neon outbox records';
 end if;

 for v_claim in select * from executive_visuals.claim_generation_credit_grants_v1('batch358-subscription-worker',10,90)
 loop
  if v_claim.payment_transaction_id=v_subscription_payment_id then v_subscription_claim:=v_claim; end if;
  if v_claim.payment_transaction_id=v_renewal_payment_id then v_renewal_claim:=v_claim; end if;
 end loop;
 if v_subscription_claim.id is null or v_renewal_claim.id is null then
  raise exception 'Subscription-period outbox records were not both claimable';
 end if;
 if (executive_visuals.complete_generation_credit_grant_v1(
  v_subscription_claim.id,'batch358-subscription-worker',v_subscription_claim.lease_token,
  'a2626868-a262-4262-8626-a26268682680'::uuid,12000)->>'completed')::boolean is not true then
  raise exception 'Initial subscription credit mirror was not acknowledged';
 end if;
 if (executive_visuals.complete_generation_credit_grant_v1(
  v_renewal_claim.id,'batch358-subscription-worker',v_renewal_claim.lease_token,
  'b2626868-b262-4262-8626-b26268682680'::uuid,24000)->>'completed')::boolean is not true then
  raise exception 'Renewal subscription credit mirror was not acknowledged';
 end if;
 select count(*) into outbox_count from executive_visuals.generation_credit_grant_outbox
  where payment_transaction_id in (v_subscription_payment_id,v_renewal_payment_id)
   and status='delivered' and delivered_at is not null and neon_ledger_id is not null;
 if outbox_count<>2 then raise exception 'Subscription grant outbox delivery receipts were not persisted'; end if;

end;
$batch268$;
reset role;
drop function executive_visuals.try_parse_subscription_period_v1(text);

rollback;
