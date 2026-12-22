-- Batch 363: bind provider spend limits to the exact subscription plan/version.
-- Existing unbound subscriptions are intentionally left unprovisionable until their
-- canonical plan identity is recovered from subscription_plans or billing evidence.
begin;

alter table executive_visuals.customer_subscriptions
 add column if not exists plan_code text,
 add column if not exists plan_version integer;
alter table executive_visuals.customer_provider_spend_limits
 add column if not exists plan_code text,
 add column if not exists plan_version integer;
alter table executive_visuals.customer_provider_spend_cap_provision_runs
 add column if not exists plan_code text,
 add column if not exists plan_version integer;

-- Recover identity from the canonical plan relation where a subscription already
-- carries plan_id, or from a pre-existing plan_code. Never guess a plan from price.
update executive_visuals.customer_subscriptions s
 set plan_code=coalesce(nullif(s.plan_code,''),p.plan_code),
     plan_version=coalesce(s.plan_version,p.version)
 from executive_visuals.subscription_plans p
 where (to_jsonb(s)->>'plan_id'=p.id::text or s.plan_code=p.plan_code)
   and (s.plan_code is null or s.plan_code='' or s.plan_version is null);

-- Backfill pre-existing limits only when exactly one subscription matches the
-- account and billing period. Ambiguous or missing matches remain null and block
-- guard activation until explicitly reconciled.
update executive_visuals.customer_provider_spend_limits l
 set plan_code=s.plan_code,plan_version=s.plan_version
 from executive_visuals.customer_subscriptions s
 where s.owner_id=l.owner_id and s.current_period_start=l.period_start
   and s.current_period_end=l.period_end and s.plan_code is not null
   and s.plan_version is not null
   and (select count(*) from executive_visuals.customer_subscriptions sx
        where sx.owner_id=l.owner_id
          and sx.current_period_start=l.period_start
          and sx.current_period_end=l.period_end)=1
   and (l.plan_code is null or l.plan_version is null);

create index if not exists ev_customer_provider_spend_subscription_plan_period
 on executive_visuals.customer_subscriptions(plan_code,plan_version,status,current_period_start,current_period_end);
create index if not exists ev_customer_provider_spend_limit_plan_period
 on executive_visuals.customer_provider_spend_limits(plan_code,plan_version,owner_id,period_start,period_end)
 where active=true;

create or replace function executive_visuals.protect_customer_provider_spend_plan_identity_v1()
returns trigger language plpgsql set search_path=pg_catalog
as $protect_customer_provider_spend_plan_identity_v1$
begin
 if old.plan_code is not null and
   (new.plan_code is distinct from old.plan_code or new.plan_version is distinct from old.plan_version) then
  raise exception 'CUSTOMER_PROVIDER_SPEND_PLAN_IDENTITY_IMMUTABLE';
 end if;
 if (new.plan_code is null)<>(new.plan_version is null)
    or (new.plan_code is not null and (btrim(new.plan_code)='' or new.plan_version<=0)) then
  raise exception 'CUSTOMER_PROVIDER_SPEND_PLAN_IDENTITY_INVALID';
 end if;
 return new;
end;
$protect_customer_provider_spend_plan_identity_v1$;
revoke all on function executive_visuals.protect_customer_provider_spend_plan_identity_v1()
 from public,anon,authenticated,service_role;
drop trigger if exists ev_customer_subscription_plan_identity_immutable
 on executive_visuals.customer_subscriptions;
create trigger ev_customer_subscription_plan_identity_immutable
 before update on executive_visuals.customer_subscriptions
 for each row execute function executive_visuals.protect_customer_provider_spend_plan_identity_v1();
drop trigger if exists ev_customer_provider_spend_limit_plan_identity_immutable
 on executive_visuals.customer_provider_spend_limits;
create trigger ev_customer_provider_spend_limit_plan_identity_immutable
 before update on executive_visuals.customer_provider_spend_limits
 for each row execute function executive_visuals.protect_customer_provider_spend_plan_identity_v1();

-- Replace the Batch 362 provisioner: each approved proposal can provision only
-- subscriptions on its exact plan/version. Repeated calls handle other plans.
create or replace function executive_visuals.provision_customer_spend_caps_from_approved_allowance_v1(
 p_actor_id uuid,p_proposal_id uuid
) returns jsonb
language plpgsql security definer
set search_path=pg_catalog,executive_visuals,public
as $provision_customer_spend_caps_batch363$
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
 v_unbound_count integer;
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
 if nullif(btrim(v_proposal_row.plan_code),'') is null or v_proposal_row.plan_version is null
    or v_proposal_row.plan_version<=0 then
  raise exception 'CUSTOMER_PROVIDER_SPEND_PROPOSAL_PLAN_IDENTITY_REQUIRED';
 end if;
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

 select encode(digest(convert_to(v_proposal_row.proposal_hash||':'||v_proposal_row.plan_code||':'||v_proposal_row.plan_version::text||':'||
   (select string_agg(stage||':'||actor_id::text||':'||decision, '|' order by stage)
    from executive_visuals.subscription_allowance_approvals where proposal_id=p_proposal_id),'UTF8'),'sha256'),'hex')
 into v_approval_hash;
 if v_approval_hash is null or v_approval_hash !~ '^[a-f0-9]{64}$' then
  raise exception 'CUSTOMER_PROVIDER_SPEND_APPROVAL_HASH_INVALID';
 end if;

 select count(*) filter(where status in('active','trialing')
          and current_period_start<=clock_timestamp() and current_period_end>clock_timestamp()),
        count(distinct owner_id) filter(where status in('active','trialing')
          and current_period_start<=clock_timestamp() and current_period_end>clock_timestamp()),
        count(*) filter(where status in('active','trialing')
          and current_period_start<=clock_timestamp() and current_period_end>clock_timestamp()
          and (plan_code is null or plan_version is null))
 into v_subscription_count,v_owner_count,v_unbound_count
 from executive_visuals.customer_subscriptions;
 if v_subscription_count=0 or v_subscription_count<>v_owner_count then
  raise exception 'CUSTOMER_PROVIDER_SPEND_SUBSCRIPTION_COVERAGE_AMBIGUOUS';
 end if;
 if v_unbound_count>0 then
  raise exception 'CUSTOMER_PROVIDER_SPEND_SUBSCRIPTION_PLAN_IDENTITY_INCOMPLETE';
 end if;

 select count(*) into v_subscription_count
 from executive_visuals.customer_subscriptions
 where status in('active','trialing') and current_period_start<=clock_timestamp()
  and current_period_end>clock_timestamp()
  and plan_code=v_proposal_row.plan_code and plan_version=v_proposal_row.plan_version;
 if v_subscription_count=0 then raise exception 'CUSTOMER_PROVIDER_SPEND_NO_SUBSCRIPTIONS_FOR_PROPOSAL_PLAN'; end if;

 for v_sub in
  select owner_id,current_period_start,current_period_end,plan_code,plan_version
  from executive_visuals.customer_subscriptions
  where status in('active','trialing') and current_period_start<=clock_timestamp()
   and current_period_end>clock_timestamp()
   and plan_code=v_proposal_row.plan_code and plan_version=v_proposal_row.plan_version
  order by owner_id for update
 loop
  select * into v_existing from executive_visuals.customer_provider_spend_limits
   where owner_id=v_sub.owner_id and period_start=v_sub.current_period_start
    and period_end=v_sub.current_period_end and active=true for update;
  if v_existing.id is not null then
   if v_existing.currency<>'USD' or v_existing.monthly_limit_amount<>v_cap_minor::numeric/100
      or v_existing.p95_provider_cost_minor<>v_p95 or v_existing.sample_active_accounts<>v_sample
      or v_existing.evidence_hash<>v_evidence_hash or v_existing.approval_hash<>v_approval_hash
      or v_existing.plan_code is distinct from v_sub.plan_code
      or v_existing.plan_version is distinct from v_sub.plan_version then
    raise exception 'CUSTOMER_PROVIDER_SPEND_EXISTING_CAP_CONFLICT';
   end if;
   v_existing_count:=v_existing_count+1;
  else
   insert into executive_visuals.customer_provider_spend_limits(
    owner_id,period_start,period_end,currency,monthly_limit_amount,active,
    p95_provider_cost_minor,sample_active_accounts,evidence_hash,approval_hash,approved_by,
    plan_code,plan_version
   ) values(
    v_sub.owner_id,v_sub.current_period_start,v_sub.current_period_end,'USD',
    v_cap_minor::numeric/100,true,v_p95,v_sample,v_evidence_hash,v_approval_hash,p_actor_id,
    v_sub.plan_code,v_sub.plan_version
   );
   v_created:=v_created+1;
  end if;
 end loop;

 insert into executive_visuals.customer_provider_spend_cap_provision_runs(
  proposal_id,actor_id,subscription_count,created_count,existing_count,monthly_cap_minor,
  p95_provider_cost_minor,sample_active_accounts,evidence_hash,approval_hash,plan_code,plan_version
 ) values(p_proposal_id,p_actor_id,v_subscription_count,v_created,v_existing_count,v_cap_minor,
  v_p95,v_sample,v_evidence_hash,v_approval_hash,v_proposal_row.plan_code,v_proposal_row.plan_version);
 return jsonb_build_object('proposalId',p_proposal_id,'planCode',v_proposal_row.plan_code,
  'planVersion',v_proposal_row.plan_version,'subscriptionCount',v_subscription_count,
  'createdCount',v_created,'existingCount',v_existing_count,'monthlyCapMinor',v_cap_minor,
  'p95ProviderCostMinor',v_p95,'sampleActiveAccounts',v_sample,
  'evidenceHash',v_evidence_hash,'approvalHash',v_approval_hash);
end;
$provision_customer_spend_caps_batch363$;

-- Batch 361's dual-control activation RPC remains the sole activation path. This
-- independent database guard prevents it from enabling the global switch unless
-- every active subscription has a cap for its exact immutable plan/version.
create or replace function executive_visuals.enforce_customer_provider_spend_plan_coverage_v1()
returns trigger language plpgsql security definer
set search_path=pg_catalog,executive_visuals
as $enforce_customer_provider_spend_plan_coverage_v1$
declare
 v_missing integer;
 v_active integer;
 v_unique_owners integer;
begin
 if new.enabled is distinct from true or old.enabled is true then return new; end if;
 select count(*),count(distinct owner_id)
  into v_active,v_unique_owners
 from executive_visuals.customer_subscriptions
 where status in('active','trialing')
   and current_period_start<=clock_timestamp() and current_period_end>clock_timestamp();
 if v_active=0 or v_active<>v_unique_owners then
  raise exception 'CUSTOMER_PROVIDER_SPEND_SUBSCRIPTION_COVERAGE_AMBIGUOUS';
 end if;
 select count(*) into v_missing
 from executive_visuals.customer_subscriptions s
 where s.status in('active','trialing')
   and s.current_period_start<=clock_timestamp() and s.current_period_end>clock_timestamp()
   and (s.plan_code is null or s.plan_version is null or not exists(
     select 1 from executive_visuals.customer_provider_spend_limits l
     where l.owner_id=s.owner_id and l.period_start=s.current_period_start
       and l.period_end=s.current_period_end and l.currency='USD' and l.active=true
       and l.plan_code=s.plan_code and l.plan_version=s.plan_version
   ));
 if v_missing>0 then raise exception 'CUSTOMER_PROVIDER_SPEND_PLAN_CAP_COVERAGE_INCOMPLETE'; end if;
 return new;
end;
$enforce_customer_provider_spend_plan_coverage_v1$;
revoke all on function executive_visuals.enforce_customer_provider_spend_plan_coverage_v1()
 from public,anon,authenticated,service_role;
drop trigger if exists ev_customer_provider_spend_plan_coverage_required
 on executive_visuals.customer_provider_spend_guard_config;
create trigger ev_customer_provider_spend_plan_coverage_required
 before update of enabled on executive_visuals.customer_provider_spend_guard_config
 for each row execute function executive_visuals.enforce_customer_provider_spend_plan_coverage_v1();

-- Expose plan identity with the existing authenticated service-only summary.
create or replace function executive_visuals.get_customer_provider_spend_summary_v1(p_owner_id uuid)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,executive_visuals
as $get_customer_provider_spend_summary_batch363$
declare
 v_period_start timestamptz;
 v_period_end timestamptz;
 v_count integer;
 v_limit executive_visuals.customer_provider_spend_limits%rowtype;
 v_reserved numeric(14,6);
 v_settled numeric(14,6);
 v_guard_enabled boolean;
begin
 if p_owner_id is null then raise exception 'CUSTOMER_PROVIDER_SPEND_OWNER_REQUIRED'; end if;
 select enabled into v_guard_enabled from executive_visuals.customer_provider_spend_guard_config where singleton=true;
 if not coalesce(v_guard_enabled,false) then
  return jsonb_build_object('available',false,'reason','guard_disabled');
 end if;
 select count(*),min(current_period_start),max(current_period_end)
  into v_count,v_period_start,v_period_end
 from executive_visuals.customer_subscriptions
 where owner_id=p_owner_id and status in('active','trialing')
   and current_period_start<=clock_timestamp() and current_period_end>clock_timestamp();
 if v_count<>1 then
  return jsonb_build_object('available',false,'reason','subscription_period_unavailable');
 end if;
 select * into v_limit from executive_visuals.customer_provider_spend_limits
  where owner_id=p_owner_id and period_start=v_period_start and period_end=v_period_end
   and currency='USD' and active=true;
 if v_limit.id is null then
  return jsonb_build_object('available',false,'reason','spend_limit_not_configured');
 end if;
 select coalesce(sum(reserved_amount) filter(where state='reserved'),0),
        coalesce(sum(actual_amount) filter(where state='settled'),0)
  into v_reserved,v_settled
 from executive_visuals.customer_provider_spend_reservations
 where spend_limit_id=v_limit.id;
 return jsonb_build_object(
  'available',true,'currency','USD','periodStart',v_period_start,'periodEnd',v_period_end,
  'planCode',v_limit.plan_code,'planVersion',v_limit.plan_version,
  'monthlyLimitAmount',v_limit.monthly_limit_amount,
  'reservedAmount',v_reserved,'settledAmount',v_settled,
  'committedAmount',v_reserved+v_settled,
  'remainingAmount',greatest(v_limit.monthly_limit_amount-v_reserved-v_settled,0),
  'utilizationPercent',case when v_limit.monthly_limit_amount>0
    then least(100,round(((v_reserved+v_settled)/v_limit.monthly_limit_amount)*100,2)) else 0 end,
  'sampleActiveAccounts',v_limit.sample_active_accounts,
  'evidenceHash',v_limit.evidence_hash,'approvalHash',v_limit.approval_hash
 );
end;
$get_customer_provider_spend_summary_batch363$;
revoke all on function executive_visuals.provision_customer_spend_caps_from_approved_allowance_v1(uuid,uuid)
 from public,anon,authenticated;
grant execute on function executive_visuals.provision_customer_spend_caps_from_approved_allowance_v1(uuid,uuid)
 to service_role;
revoke all on function executive_visuals.get_customer_provider_spend_summary_v1(uuid)
 from public,anon,authenticated;
grant execute on function executive_visuals.get_customer_provider_spend_summary_v1(uuid)
 to service_role;

commit;
