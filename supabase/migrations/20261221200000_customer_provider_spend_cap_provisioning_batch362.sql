-- Batch 362: provision customer spend caps only from a fully dual-approved,
-- invoice-backed subscription allowance proposal. All current subscriptions
-- are provisioned atomically; conflicting existing caps abort the whole run.
begin;

create table if not exists executive_visuals.customer_provider_spend_cap_provision_runs(
 id uuid primary key default gen_random_uuid(),
 proposal_id uuid not null references executive_visuals.subscription_allowance_proposals(id) on delete restrict,
 actor_id uuid not null references auth.users(id) on delete restrict,
 subscription_count integer not null check(subscription_count>0),
 created_count integer not null check(created_count>=0),
 existing_count integer not null check(existing_count>=0),
 monthly_cap_minor bigint not null check(monthly_cap_minor>0),
 p95_provider_cost_minor bigint not null check(p95_provider_cost_minor>0),
 sample_active_accounts integer not null check(sample_active_accounts>=20),
 evidence_hash text not null check(evidence_hash ~ '^[a-f0-9]{64}$'),
 approval_hash text not null check(approval_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz not null default clock_timestamp(),
 check(created_count+existing_count=subscription_count)
);
alter table executive_visuals.customer_provider_spend_cap_provision_runs enable row level security;
revoke all on executive_visuals.customer_provider_spend_cap_provision_runs from public,anon,authenticated,service_role;
grant select,insert on executive_visuals.customer_provider_spend_cap_provision_runs to service_role;

create or replace function executive_visuals.protect_customer_provider_spend_cap_provision_run_v1()
returns trigger language plpgsql set search_path=pg_catalog
as $protect_customer_provider_spend_cap_provision_run_v1$
begin
 raise exception 'CUSTOMER_PROVIDER_SPEND_CAP_PROVISION_AUDIT_IMMUTABLE';
end;
$protect_customer_provider_spend_cap_provision_run_v1$;
revoke all on function executive_visuals.protect_customer_provider_spend_cap_provision_run_v1()
 from public,anon,authenticated,service_role;
drop trigger if exists ev_customer_provider_spend_cap_provision_run_immutable
 on executive_visuals.customer_provider_spend_cap_provision_runs;
create trigger ev_customer_provider_spend_cap_provision_run_immutable
 before update or delete on executive_visuals.customer_provider_spend_cap_provision_runs
 for each row execute function executive_visuals.protect_customer_provider_spend_cap_provision_run_v1();

create or replace function executive_visuals.provision_customer_spend_caps_from_approved_allowance_v1(
 p_actor_id uuid,p_proposal_id uuid
) returns jsonb
language plpgsql security definer
set search_path=pg_catalog,executive_visuals,public
as $provision_customer_spend_caps$
declare
 v_proposal_row executive_visuals.subscription_allowance_proposals%rowtype;
 v_approval_status jsonb;
 v_proposal jsonb;
 v_evidence jsonb;
 v_assumptions jsonb;
 v_p95 bigint;
 v_sample integer;
 v_evidence_hash text;
 v_approval_hash text;
 v_price bigint;
 v_margin integer;
 v_payment_fee integer;
 v_payment_vat integer;
 v_refund integer;
 v_fixed bigint;
 v_support bigint;
 v_infrastructure bigint;
 v_payment_before_vat numeric;
 v_payment_total numeric;
 v_refund_total numeric;
 v_net numeric;
 v_total_ceiling numeric;
 v_provider_budget numeric;
 v_cap_minor bigint;
 v_sub record;
 v_existing executive_visuals.customer_provider_spend_limits%rowtype;
 v_subscription_count integer;
 v_owner_count integer;
 v_created integer:=0;
 v_existing_count integer:=0;
begin
 if p_actor_id is null or p_proposal_id is null then raise exception 'CUSTOMER_PROVIDER_SPEND_CAP_PROVISION_INPUT_INVALID'; end if;
 if not exists(select 1 from executive_visuals.platform_admins
   where user_id=p_actor_id and role in('owner','platform_admin')) then
  raise exception 'CUSTOMER_PROVIDER_SPEND_CAP_PROVISIONER_REQUIRED';
 end if;
 select * into v_proposal_row from executive_visuals.subscription_allowance_proposals
  where id=p_proposal_id for share;
 if not found then raise exception 'CUSTOMER_PROVIDER_SPEND_APPROVED_PROPOSAL_NOT_FOUND'; end if;
 if not exists(select 1 from executive_visuals.subscription_allowance_publications
   where proposal_id=p_proposal_id and proposal_hash=v_proposal_row.proposal_hash
    and source_plan_version=v_proposal_row.plan_version) then
  raise exception 'CUSTOMER_PROVIDER_SPEND_ALLOWANCE_NOT_PUBLISHED';
 end if;
 v_approval_status:=executive_visuals.get_subscription_allowance_approval_status(p_proposal_id);
 if v_approval_status->>'status' is distinct from 'approved'
    or coalesce((v_approval_status->>'eligibleToPublish')::boolean,false) is not true then
  raise exception 'CUSTOMER_PROVIDER_SPEND_ALLOWANCE_DUAL_APPROVAL_REQUIRED';
 end if;
 v_proposal:=v_proposal_row.proposal;
 v_evidence:=v_proposal->'costEvidence';
 v_assumptions:=v_proposal->'assumptions';
 if v_proposal_row.currency<>'USD' or v_evidence->>'status' is distinct from 'verified_measured'
    or coalesce((v_evidence->>'approved')::boolean,true) is distinct from false then
  raise exception 'CUSTOMER_PROVIDER_SPEND_COST_EVIDENCE_INVALID';
 end if;
 v_p95:=nullif(v_evidence->>'p95ProviderCostPerActiveAccountMinor','')::bigint;
 v_sample:=nullif(v_evidence->>'sampleActiveAccounts','')::integer;
 v_evidence_hash:=v_evidence->>'evidenceDigest';
 if v_p95 is null or v_p95<=0 or v_sample is null or v_sample<20 or v_evidence_hash is null or v_evidence_hash !~ '^[a-f0-9]{64}$' then
  raise exception 'CUSTOMER_PROVIDER_SPEND_P95_EVIDENCE_REQUIRED';
 end if;
 v_price:=v_proposal_row.monthly_price_minor;
 v_margin:=nullif(v_assumptions->>'targetGrossMarginBps','')::integer;
 v_payment_fee:=coalesce(nullif(v_assumptions->>'paymentFeeBps','')::integer,0);
 v_payment_vat:=coalesce(nullif(v_assumptions->>'paymentFeeVatBps','')::integer,0);
 v_refund:=coalesce(nullif(v_assumptions->>'refundReserveBps','')::integer,0);
 v_fixed:=coalesce(nullif(v_assumptions->>'fixedPaymentFeeMinor','')::bigint,0);
 v_support:=coalesce(nullif(v_assumptions->>'supportReserveMinor','')::bigint,0);
 v_infrastructure:=coalesce(nullif(v_assumptions->>'infrastructureReserveMinor','')::bigint,0);
 if v_margin is null or v_margin<0 or v_margin>9500 or v_payment_fee<0 or v_payment_fee>10000
    or v_payment_vat<0 or v_payment_vat>3000 or v_refund<0 or v_refund>10000
    or v_fixed<0 or v_support<0 or v_infrastructure<0 then
  raise exception 'CUSTOMER_PROVIDER_SPEND_PROPOSAL_ASSUMPTIONS_INVALID';
 end if;
 v_payment_before_vat:=ceil(v_price::numeric*v_payment_fee/10000)+v_fixed;
 v_payment_total:=v_payment_before_vat+ceil(v_payment_before_vat*v_payment_vat/10000);
 v_refund_total:=ceil(v_price::numeric*v_refund/10000);
 v_net:=greatest(v_price-v_payment_total-v_refund_total,0);
 v_total_ceiling:=floor(v_net*(10000-v_margin)/10000);
 v_provider_budget:=greatest(v_total_ceiling-v_support-v_infrastructure,0);
 v_cap_minor:=least(v_provider_budget,v_p95);
 if v_cap_minor<=0 then raise exception 'CUSTOMER_PROVIDER_SPEND_MARGIN_BUDGET_ZERO'; end if;

 select encode(digest(convert_to(v_proposal_row.proposal_hash||':'||
   (select string_agg(stage||':'||actor_id::text||':'||decision, '|' order by stage)
    from executive_visuals.subscription_allowance_approvals where proposal_id=p_proposal_id),'UTF8'),'sha256'),'hex')
 into v_approval_hash;
 if v_approval_hash is null or v_approval_hash !~ '^[a-f0-9]{64}$' then
  raise exception 'CUSTOMER_PROVIDER_SPEND_APPROVAL_HASH_INVALID';
 end if;

 select count(*),count(distinct owner_id) into v_subscription_count,v_owner_count
 from executive_visuals.customer_subscriptions
 where status in('active','trialing') and current_period_start<=clock_timestamp()
  and current_period_end>clock_timestamp();
 if v_subscription_count=0 or v_subscription_count<>v_owner_count then
  raise exception 'CUSTOMER_PROVIDER_SPEND_SUBSCRIPTION_COVERAGE_AMBIGUOUS';
 end if;

 for v_sub in
  select owner_id,current_period_start,current_period_end
  from executive_visuals.customer_subscriptions
  where status in('active','trialing') and current_period_start<=clock_timestamp()
   and current_period_end>clock_timestamp()
  order by owner_id for update
 loop
  select * into v_existing from executive_visuals.customer_provider_spend_limits
   where owner_id=v_sub.owner_id and period_start=v_sub.current_period_start
    and period_end=v_sub.current_period_end and active=true for update;
  if v_existing.id is not null then
   if v_existing.currency<>'USD' or v_existing.monthly_limit_amount<>v_cap_minor::numeric/100
      or v_existing.p95_provider_cost_minor<>v_p95 or v_existing.sample_active_accounts<>v_sample
      or v_existing.evidence_hash<>v_evidence_hash or v_existing.approval_hash<>v_approval_hash then
    raise exception 'CUSTOMER_PROVIDER_SPEND_EXISTING_CAP_CONFLICT';
   end if;
   v_existing_count:=v_existing_count+1;
  else
   insert into executive_visuals.customer_provider_spend_limits(
    owner_id,period_start,period_end,currency,monthly_limit_amount,active,
    p95_provider_cost_minor,sample_active_accounts,evidence_hash,approval_hash,approved_by
   ) values(
    v_sub.owner_id,v_sub.current_period_start,v_sub.current_period_end,'USD',
    v_cap_minor::numeric/100,true,v_p95,v_sample,v_evidence_hash,v_approval_hash,p_actor_id
   );
   v_created:=v_created+1;
  end if;
 end loop;

 insert into executive_visuals.customer_provider_spend_cap_provision_runs(
  proposal_id,actor_id,subscription_count,created_count,existing_count,monthly_cap_minor,
  p95_provider_cost_minor,sample_active_accounts,evidence_hash,approval_hash
 ) values(p_proposal_id,p_actor_id,v_subscription_count,v_created,v_existing_count,v_cap_minor,
  v_p95,v_sample,v_evidence_hash,v_approval_hash);
 return jsonb_build_object('proposalId',p_proposal_id,'subscriptionCount',v_subscription_count,
  'createdCount',v_created,'existingCount',v_existing_count,'monthlyCapMinor',v_cap_minor,
  'p95ProviderCostMinor',v_p95,'sampleActiveAccounts',v_sample,
  'evidenceHash',v_evidence_hash,'approvalHash',v_approval_hash);
end;
$provision_customer_spend_caps$;

revoke all on function executive_visuals.provision_customer_spend_caps_from_approved_allowance_v1(uuid,uuid)
 from public,anon,authenticated;
grant execute on function executive_visuals.provision_customer_spend_caps_from_approved_allowance_v1(uuid,uuid)
 to service_role;

commit;
 then
  raise exception 'CUSTOMER_PROVIDER_SPEND_P95_EVIDENCE_REQUIRED';
 end if;
 v_price:=v_proposal_row.monthly_price_minor;
 v_margin:=nullif(v_assumptions->>'targetGrossMarginBps','')::integer;
 v_payment_fee:=coalesce(nullif(v_assumptions->>'paymentFeeBps','')::integer,0);
 v_payment_vat:=coalesce(nullif(v_assumptions->>'paymentFeeVatBps','')::integer,0);
 v_refund:=coalesce(nullif(v_assumptions->>'refundReserveBps','')::integer,0);
 v_fixed:=coalesce(nullif(v_assumptions->>'fixedPaymentFeeMinor','')::bigint,0);
 v_support:=coalesce(nullif(v_assumptions->>'supportReserveMinor','')::bigint,0);
 v_infrastructure:=coalesce(nullif(v_assumptions->>'infrastructureReserveMinor','')::bigint,0);
 if v_margin is null or v_margin<0 or v_margin>9500 or v_payment_fee<0 or v_payment_fee>10000
    or v_payment_vat<0 or v_payment_vat>3000 or v_refund<0 or v_refund>10000
    or v_fixed<0 or v_support<0 or v_infrastructure<0 then
  raise exception 'CUSTOMER_PROVIDER_SPEND_PROPOSAL_ASSUMPTIONS_INVALID';
 end if;
 v_payment_before_vat:=ceil(v_price::numeric*v_payment_fee/10000)+v_fixed;
 v_payment_total:=v_payment_before_vat+ceil(v_payment_before_vat*v_payment_vat/10000);
 v_refund_total:=ceil(v_price::numeric*v_refund/10000);
 v_net:=greatest(v_price-v_payment_total-v_refund_total,0);
 v_total_ceiling:=floor(v_net*(10000-v_margin)/10000);
 v_provider_budget:=greatest(v_total_ceiling-v_support-v_infrastructure,0);
 v_cap_minor:=least(v_provider_budget,v_p95);
 if v_cap_minor<=0 then raise exception 'CUSTOMER_PROVIDER_SPEND_MARGIN_BUDGET_ZERO'; end if;

 select encode(digest(convert_to(v_proposal_row.proposal_hash||':'||
   (select string_agg(stage||':'||actor_id::text||':'||decision, '|' order by stage)
    from executive_visuals.subscription_allowance_approvals where proposal_id=p_proposal_id),'UTF8'),'sha256'),'hex')
 into v_approval_hash;
 if v_approval_hash is null or v_approval_hash !~ '^[a-f0-9]{64}$' then
  raise exception 'CUSTOMER_PROVIDER_SPEND_APPROVAL_HASH_INVALID';
 end if;

 select count(*),count(distinct owner_id) into v_subscription_count,v_owner_count
 from executive_visuals.customer_subscriptions
 where status in('active','trialing') and current_period_start<=clock_timestamp()
  and current_period_end>clock_timestamp();
 if v_subscription_count=0 or v_subscription_count<>v_owner_count then
  raise exception 'CUSTOMER_PROVIDER_SPEND_SUBSCRIPTION_COVERAGE_AMBIGUOUS';
 end if;

 for v_sub in
  select owner_id,current_period_start,current_period_end
  from executive_visuals.customer_subscriptions
  where status in('active','trialing') and current_period_start<=clock_timestamp()
   and current_period_end>clock_timestamp()
  order by owner_id for update
 loop
  select * into v_existing from executive_visuals.customer_provider_spend_limits
   where owner_id=v_sub.owner_id and period_start=v_sub.current_period_start
    and period_end=v_sub.current_period_end and active=true for update;
  if v_existing.id is not null then
   if v_existing.currency<>'USD' or v_existing.monthly_limit_amount<>v_cap_minor::numeric/100
      or v_existing.p95_provider_cost_minor<>v_p95 or v_existing.sample_active_accounts<>v_sample
      or v_existing.evidence_hash<>v_evidence_hash or v_existing.approval_hash<>v_approval_hash then
    raise exception 'CUSTOMER_PROVIDER_SPEND_EXISTING_CAP_CONFLICT';
   end if;
   v_existing_count:=v_existing_count+1;
  else
   insert into executive_visuals.customer_provider_spend_limits(
    owner_id,period_start,period_end,currency,monthly_limit_amount,active,
    p95_provider_cost_minor,sample_active_accounts,evidence_hash,approval_hash,approved_by
   ) values(
    v_sub.owner_id,v_sub.current_period_start,v_sub.current_period_end,'USD',
    v_cap_minor::numeric/100,true,v_p95,v_sample,v_evidence_hash,v_approval_hash,p_actor_id
   );
   v_created:=v_created+1;
  end if;
 end loop;

 insert into executive_visuals.customer_provider_spend_cap_provision_runs(
  proposal_id,actor_id,subscription_count,created_count,existing_count,monthly_cap_minor,
  p95_provider_cost_minor,sample_active_accounts,evidence_hash,approval_hash
 ) values(p_proposal_id,p_actor_id,v_subscription_count,v_created,v_existing_count,v_cap_minor,
  v_p95,v_sample,v_evidence_hash,v_approval_hash);
 return jsonb_build_object('proposalId',p_proposal_id,'subscriptionCount',v_subscription_count,
  'createdCount',v_created,'existingCount',v_existing_count,'monthlyCapMinor',v_cap_minor,
  'p95ProviderCostMinor',v_p95,'sampleActiveAccounts',v_sample,
  'evidenceHash',v_evidence_hash,'approvalHash',v_approval_hash);
end;
$provision_customer_spend_caps$;

revoke all on function executive_visuals.provision_customer_spend_caps_from_approved_allowance_v1(uuid,uuid)
 from public,anon,authenticated;
grant execute on function executive_visuals.provision_customer_spend_caps_from_approved_allowance_v1(uuid,uuid)
 to service_role;

commit;

  raise exception 'CUSTOMER_PROVIDER_SPEND_P95_EVIDENCE_REQUIRED';
 end if;
 v_price:=v_proposal_row.monthly_price_minor;
 v_margin:=nullif(v_assumptions->>'targetGrossMarginBps','')::integer;
 v_payment_fee:=coalesce(nullif(v_assumptions->>'paymentFeeBps','')::integer,0);
 v_payment_vat:=coalesce(nullif(v_assumptions->>'paymentFeeVatBps','')::integer,0);
 v_refund:=coalesce(nullif(v_assumptions->>'refundReserveBps','')::integer,0);
 v_fixed:=coalesce(nullif(v_assumptions->>'fixedPaymentFeeMinor','')::bigint,0);
 v_support:=coalesce(nullif(v_assumptions->>'supportReserveMinor','')::bigint,0);
 v_infrastructure:=coalesce(nullif(v_assumptions->>'infrastructureReserveMinor','')::bigint,0);
 if v_margin is null or v_margin<0 or v_margin>9500 or v_payment_fee<0 or v_payment_fee>10000
    or v_payment_vat<0 or v_payment_vat>3000 or v_refund<0 or v_refund>10000
    or v_fixed<0 or v_support<0 or v_infrastructure<0 then
  raise exception 'CUSTOMER_PROVIDER_SPEND_PROPOSAL_ASSUMPTIONS_INVALID';
 end if;
 v_payment_before_vat:=ceil(v_price::numeric*v_payment_fee/10000)+v_fixed;
 v_payment_total:=v_payment_before_vat+ceil(v_payment_before_vat*v_payment_vat/10000);
 v_refund_total:=ceil(v_price::numeric*v_refund/10000);
 v_net:=greatest(v_price-v_payment_total-v_refund_total,0);
 v_total_ceiling:=floor(v_net*(10000-v_margin)/10000);
 v_provider_budget:=greatest(v_total_ceiling-v_support-v_infrastructure,0);
 v_cap_minor:=least(v_provider_budget,v_p95);
 if v_cap_minor<=0 then raise exception 'CUSTOMER_PROVIDER_SPEND_MARGIN_BUDGET_ZERO'; end if;

 select encode(digest(convert_to(v_proposal_row.proposal_hash||':'||
   (select string_agg(stage||':'||actor_id::text||':'||decision, '|' order by stage)
    from executive_visuals.subscription_allowance_approvals where proposal_id=p_proposal_id),'UTF8'),'sha256'),'hex')
 into v_approval_hash;
 if v_approval_hash is null or v_approval_hash !~ '^[a-f0-9]{64}$' then
  raise exception 'CUSTOMER_PROVIDER_SPEND_APPROVAL_HASH_INVALID';
 end if;

 select count(*),count(distinct owner_id) into v_subscription_count,v_owner_count
 from executive_visuals.customer_subscriptions
 where status in('active','trialing') and current_period_start<=clock_timestamp()
  and current_period_end>clock_timestamp();
 if v_subscription_count=0 or v_subscription_count<>v_owner_count then
  raise exception 'CUSTOMER_PROVIDER_SPEND_SUBSCRIPTION_COVERAGE_AMBIGUOUS';
 end if;

 for v_sub in
  select owner_id,current_period_start,current_period_end
  from executive_visuals.customer_subscriptions
  where status in('active','trialing') and current_period_start<=clock_timestamp()
   and current_period_end>clock_timestamp()
  order by owner_id for update
 loop
  select * into v_existing from executive_visuals.customer_provider_spend_limits
   where owner_id=v_sub.owner_id and period_start=v_sub.current_period_start
    and period_end=v_sub.current_period_end and active=true for update;
  if v_existing.id is not null then
   if v_existing.currency<>'USD' or v_existing.monthly_limit_amount<>v_cap_minor::numeric/100
      or v_existing.p95_provider_cost_minor<>v_p95 or v_existing.sample_active_accounts<>v_sample
      or v_existing.evidence_hash<>v_evidence_hash or v_existing.approval_hash<>v_approval_hash then
    raise exception 'CUSTOMER_PROVIDER_SPEND_EXISTING_CAP_CONFLICT';
   end if;
   v_existing_count:=v_existing_count+1;
  else
   insert into executive_visuals.customer_provider_spend_limits(
    owner_id,period_start,period_end,currency,monthly_limit_amount,active,
    p95_provider_cost_minor,sample_active_accounts,evidence_hash,approval_hash,approved_by
   ) values(
    v_sub.owner_id,v_sub.current_period_start,v_sub.current_period_end,'USD',
    v_cap_minor::numeric/100,true,v_p95,v_sample,v_evidence_hash,v_approval_hash,p_actor_id
   );
   v_created:=v_created+1;
  end if;
 end loop;

 insert into executive_visuals.customer_provider_spend_cap_provision_runs(
  proposal_id,actor_id,subscription_count,created_count,existing_count,monthly_cap_minor,
  p95_provider_cost_minor,sample_active_accounts,evidence_hash,approval_hash
 ) values(p_proposal_id,p_actor_id,v_subscription_count,v_created,v_existing_count,v_cap_minor,
  v_p95,v_sample,v_evidence_hash,v_approval_hash);
 return jsonb_build_object('proposalId',p_proposal_id,'subscriptionCount',v_subscription_count,
  'createdCount',v_created,'existingCount',v_existing_count,'monthlyCapMinor',v_cap_minor,
  'p95ProviderCostMinor',v_p95,'sampleActiveAccounts',v_sample,
  'evidenceHash',v_evidence_hash,'approvalHash',v_approval_hash);
end;
$provision_customer_spend_caps$;

revoke all on function executive_visuals.provision_customer_spend_caps_from_approved_allowance_v1(uuid,uuid)
 from public,anon,authenticated;
grant execute on function executive_visuals.provision_customer_spend_caps_from_approved_allowance_v1(uuid,uuid)
 to service_role;

commit;
 then
  raise exception 'CUSTOMER_PROVIDER_SPEND_P95_EVIDENCE_REQUIRED';
 end if;
 v_price:=v_proposal_row.monthly_price_minor;
 v_margin:=nullif(v_assumptions->>'targetGrossMarginBps','')::integer;
 v_payment_fee:=coalesce(nullif(v_assumptions->>'paymentFeeBps','')::integer,0);
 v_payment_vat:=coalesce(nullif(v_assumptions->>'paymentFeeVatBps','')::integer,0);
 v_refund:=coalesce(nullif(v_assumptions->>'refundReserveBps','')::integer,0);
 v_fixed:=coalesce(nullif(v_assumptions->>'fixedPaymentFeeMinor','')::bigint,0);
 v_support:=coalesce(nullif(v_assumptions->>'supportReserveMinor','')::bigint,0);
 v_infrastructure:=coalesce(nullif(v_assumptions->>'infrastructureReserveMinor','')::bigint,0);
 if v_margin is null or v_margin<0 or v_margin>9500 or v_payment_fee<0 or v_payment_fee>10000
    or v_payment_vat<0 or v_payment_vat>3000 or v_refund<0 or v_refund>10000
    or v_fixed<0 or v_support<0 or v_infrastructure<0 then
  raise exception 'CUSTOMER_PROVIDER_SPEND_PROPOSAL_ASSUMPTIONS_INVALID';
 end if;
 v_payment_before_vat:=ceil(v_price::numeric*v_payment_fee/10000)+v_fixed;
 v_payment_total:=v_payment_before_vat+ceil(v_payment_before_vat*v_payment_vat/10000);
 v_refund_total:=ceil(v_price::numeric*v_refund/10000);
 v_net:=greatest(v_price-v_payment_total-v_refund_total,0);
 v_total_ceiling:=floor(v_net*(10000-v_margin)/10000);
 v_provider_budget:=greatest(v_total_ceiling-v_support-v_infrastructure,0);
 v_cap_minor:=least(v_provider_budget,v_p95);
 if v_cap_minor<=0 then raise exception 'CUSTOMER_PROVIDER_SPEND_MARGIN_BUDGET_ZERO'; end if;

 select encode(digest(convert_to(v_proposal_row.proposal_hash||':'||
   (select string_agg(stage||':'||actor_id::text||':'||decision, '|' order by stage)
    from executive_visuals.subscription_allowance_approvals where proposal_id=p_proposal_id),'UTF8'),'sha256'),'hex')
 into v_approval_hash;
 if v_approval_hash is null or v_approval_hash !~ '^[a-f0-9]{64}$' then
  raise exception 'CUSTOMER_PROVIDER_SPEND_APPROVAL_HASH_INVALID';
 end if;

 select count(*),count(distinct owner_id) into v_subscription_count,v_owner_count
 from executive_visuals.customer_subscriptions
 where status in('active','trialing') and current_period_start<=clock_timestamp()
  and current_period_end>clock_timestamp();
 if v_subscription_count=0 or v_subscription_count<>v_owner_count then
  raise exception 'CUSTOMER_PROVIDER_SPEND_SUBSCRIPTION_COVERAGE_AMBIGUOUS';
 end if;

 for v_sub in
  select owner_id,current_period_start,current_period_end
  from executive_visuals.customer_subscriptions
  where status in('active','trialing') and current_period_start<=clock_timestamp()
   and current_period_end>clock_timestamp()
  order by owner_id for update
 loop
  select * into v_existing from executive_visuals.customer_provider_spend_limits
   where owner_id=v_sub.owner_id and period_start=v_sub.current_period_start
    and period_end=v_sub.current_period_end and active=true for update;
  if v_existing.id is not null then
   if v_existing.currency<>'USD' or v_existing.monthly_limit_amount<>v_cap_minor::numeric/100
      or v_existing.p95_provider_cost_minor<>v_p95 or v_existing.sample_active_accounts<>v_sample
      or v_existing.evidence_hash<>v_evidence_hash or v_existing.approval_hash<>v_approval_hash then
    raise exception 'CUSTOMER_PROVIDER_SPEND_EXISTING_CAP_CONFLICT';
   end if;
   v_existing_count:=v_existing_count+1;
  else
   insert into executive_visuals.customer_provider_spend_limits(
    owner_id,period_start,period_end,currency,monthly_limit_amount,active,
    p95_provider_cost_minor,sample_active_accounts,evidence_hash,approval_hash,approved_by
   ) values(
    v_sub.owner_id,v_sub.current_period_start,v_sub.current_period_end,'USD',
    v_cap_minor::numeric/100,true,v_p95,v_sample,v_evidence_hash,v_approval_hash,p_actor_id
   );
   v_created:=v_created+1;
  end if;
 end loop;

 insert into executive_visuals.customer_provider_spend_cap_provision_runs(
  proposal_id,actor_id,subscription_count,created_count,existing_count,monthly_cap_minor,
  p95_provider_cost_minor,sample_active_accounts,evidence_hash,approval_hash
 ) values(p_proposal_id,p_actor_id,v_subscription_count,v_created,v_existing_count,v_cap_minor,
  v_p95,v_sample,v_evidence_hash,v_approval_hash);
 return jsonb_build_object('proposalId',p_proposal_id,'subscriptionCount',v_subscription_count,
  'createdCount',v_created,'existingCount',v_existing_count,'monthlyCapMinor',v_cap_minor,
  'p95ProviderCostMinor',v_p95,'sampleActiveAccounts',v_sample,
  'evidenceHash',v_evidence_hash,'approvalHash',v_approval_hash);
end;
$provision_customer_spend_caps$;

revoke all on function executive_visuals.provision_customer_spend_caps_from_approved_allowance_v1(uuid,uuid)
 from public,anon,authenticated;
grant execute on function executive_visuals.provision_customer_spend_caps_from_approved_allowance_v1(uuid,uuid)
 to service_role;

commit;
