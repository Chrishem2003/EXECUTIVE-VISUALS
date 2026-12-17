-- Batch 360: enforce a verified account-level monthly provider-spend ceiling
-- for quote-backed Runway workflow jobs. The global switch defaults OFF; enabling
-- it makes missing, ambiguous or stale spend-cap evidence fail closed.
begin;

create table if not exists executive_visuals.customer_provider_spend_guard_config (
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default false,
  updated_at timestamptz not null default clock_timestamp()
);
insert into executive_visuals.customer_provider_spend_guard_config(singleton,enabled)
values(true,false) on conflict(singleton) do nothing;

create table if not exists executive_visuals.customer_provider_spend_limits (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  period_start timestamptz not null,
  period_end timestamptz not null,
  currency text not null check(currency='USD'),
  monthly_limit_amount numeric(14,6) not null check(monthly_limit_amount>0),
  active boolean not null default true,
  p95_provider_cost_minor bigint not null check(p95_provider_cost_minor>0),
  sample_active_accounts integer not null check(sample_active_accounts>=20),
  evidence_hash text not null check(evidence_hash ~ '^[a-f0-9]{64}$'),
  approval_hash text not null check(approval_hash ~ '^[a-f0-9]{64}$'),
  approved_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  check(period_end>period_start),
  check(monthly_limit_amount <= p95_provider_cost_minor::numeric / 100)
);
create unique index if not exists ev_customer_provider_spend_active_limit_scope
 on executive_visuals.customer_provider_spend_limits(owner_id,period_start,period_end)
 where active=true;

create or replace function executive_visuals.protect_customer_provider_spend_limit_evidence_v1()
returns trigger language plpgsql set search_path=pg_catalog
as $protect_customer_provider_spend_limit_evidence_v1$
begin
 if new.owner_id is distinct from old.owner_id
    or new.period_start is distinct from old.period_start
    or new.period_end is distinct from old.period_end
    or new.currency is distinct from old.currency
    or new.monthly_limit_amount is distinct from old.monthly_limit_amount
    or new.p95_provider_cost_minor is distinct from old.p95_provider_cost_minor
    or new.sample_active_accounts is distinct from old.sample_active_accounts
    or new.evidence_hash is distinct from old.evidence_hash
    or new.approval_hash is distinct from old.approval_hash
    or new.approved_by is distinct from old.approved_by then
  raise exception 'CUSTOMER_PROVIDER_SPEND_LIMIT_EVIDENCE_IMMUTABLE';
 end if;
 return new;
end;
$protect_customer_provider_spend_limit_evidence_v1$;
revoke all on function executive_visuals.protect_customer_provider_spend_limit_evidence_v1()
 from public,anon,authenticated,service_role;
drop trigger if exists ev_customer_provider_spend_limit_evidence_immutable
 on executive_visuals.customer_provider_spend_limits;
create trigger ev_customer_provider_spend_limit_evidence_immutable
 before update on executive_visuals.customer_provider_spend_limits
 for each row execute function executive_visuals.protect_customer_provider_spend_limit_evidence_v1();

create table if not exists executive_visuals.customer_provider_spend_reservations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  spend_limit_id uuid not null references executive_visuals.customer_provider_spend_limits(id) on delete restrict,
  quote_id uuid not null references executive_visuals.video_workflow_quotes(id) on delete restrict,
  job_id uuid not null unique references executive_visuals.jobs(id) on delete restrict,
  currency text not null check(currency='USD'),
  reserved_amount numeric(14,6) not null check(reserved_amount>0),
  actual_amount numeric(14,6) check(actual_amount is null or (actual_amount>=0 and actual_amount<=reserved_amount)),
  state text not null default 'reserved' check(state in('reserved','settled','released')),
  created_at timestamptz not null default clock_timestamp(),
  settled_at timestamptz,
  unique(quote_id)
);
create index if not exists ev_customer_provider_spend_owner_period
 on executive_visuals.customer_provider_spend_reservations(owner_id,spend_limit_id,state);

alter table executive_visuals.customer_provider_spend_guard_config enable row level security;
alter table executive_visuals.customer_provider_spend_limits enable row level security;
alter table executive_visuals.customer_provider_spend_reservations enable row level security;
revoke all on executive_visuals.customer_provider_spend_guard_config from public,anon,authenticated;
revoke all on executive_visuals.customer_provider_spend_limits from public,anon,authenticated;
revoke all on executive_visuals.customer_provider_spend_reservations from public,anon,authenticated;
grant select,insert,update on executive_visuals.customer_provider_spend_guard_config to service_role;
grant select,insert,update on executive_visuals.customer_provider_spend_limits to service_role;
grant select,insert,update on executive_visuals.customer_provider_spend_reservations to service_role;

create or replace function executive_visuals.reserve_customer_provider_spend_for_video_job_v1()
returns trigger language plpgsql security definer
set search_path=pg_catalog,executive_visuals
as $reserve_customer_provider_spend_for_video_job_v1$
declare
 v_enabled boolean;
 v_job executive_visuals.jobs%rowtype;
 v_quote executive_visuals.video_workflow_quotes%rowtype;
 v_subscription_count integer;
 v_period_start timestamptz;
 v_period_end timestamptz;
 v_limit executive_visuals.customer_provider_spend_limits%rowtype;
 v_committed numeric(14,6);
begin
 select enabled into v_enabled from executive_visuals.customer_provider_spend_guard_config
  where singleton=true;
 if not coalesce(v_enabled,false) then return new; end if;

 select * into v_job from executive_visuals.jobs where id=new.job_id for share;
 if not found or v_job.owner_id is distinct from new.owner_id then
  raise exception 'CUSTOMER_PROVIDER_SPEND_JOB_OWNER_MISMATCH';
 end if;
 if nullif(v_job.input->>'workflowQuoteId','') is null then
  return new;
 end if;

 begin
  perform 1;
  select * into v_quote from executive_visuals.video_workflow_quotes
   where id=(v_job.input->>'workflowQuoteId')::uuid
     and owner_id=new.owner_id and project_id=new.project_id
   for share;
 exception when invalid_text_representation then
  raise exception 'CUSTOMER_PROVIDER_SPEND_QUOTE_INVALID';
 end;
 if v_quote.id is null or v_quote.currency<>'USD' or v_quote.state<>'quoted'
    or v_quote.expires_at<=clock_timestamp() then
  raise exception 'CUSTOMER_PROVIDER_SPEND_QUOTE_UNAVAILABLE';
 end if;

 select count(*),min(current_period_start),max(current_period_end)
  into v_subscription_count,v_period_start,v_period_end
 from executive_visuals.customer_subscriptions
 where owner_id=new.owner_id and status in('active','trialing')
   and current_period_start<=clock_timestamp()
   and current_period_end>clock_timestamp();
 if v_subscription_count<>1 or v_period_start is null or v_period_end is null then
  raise exception 'CUSTOMER_PROVIDER_SPEND_SUBSCRIPTION_AMBIGUOUS';
 end if;

 select * into v_limit from executive_visuals.customer_provider_spend_limits
  where owner_id=new.owner_id and period_start=v_period_start
    and period_end=v_period_end and currency=new.currency and active=true
  for update;
 if v_limit.id is null then
  raise exception 'CUSTOMER_PROVIDER_SPEND_LIMIT_NOT_CONFIGURED';
 end if;
 if new.currency<>'USD' or v_quote.currency<>new.currency then
  raise exception 'CUSTOMER_PROVIDER_SPEND_CURRENCY_MISMATCH';
 end if;

 select coalesce(sum(case when state='reserved' then reserved_amount
                          when state='settled' then actual_amount
                          else 0 end),0)
  into v_committed
 from executive_visuals.customer_provider_spend_reservations
 where spend_limit_id=v_limit.id;
 if v_committed+new.reserved_amount>v_limit.monthly_limit_amount then
  raise exception 'CUSTOMER_PROVIDER_SPEND_LIMIT_REACHED';
 end if;

 insert into executive_visuals.customer_provider_spend_reservations(
  owner_id,spend_limit_id,quote_id,job_id,currency,reserved_amount
 ) values(
  new.owner_id,v_limit.id,v_quote.id,new.job_id,new.currency,new.reserved_amount
 );
 return new;
end;
$reserve_customer_provider_spend_for_video_job_v1$;

create or replace function executive_visuals.settle_customer_provider_spend_for_video_job_v1()
returns trigger language plpgsql security definer
set search_path=pg_catalog,executive_visuals
as $settle_customer_provider_spend_for_video_job_v1$
declare
 v_spend executive_visuals.customer_provider_spend_reservations%rowtype;
begin
 if new.state=old.state and new.actual_amount is not distinct from old.actual_amount then
  return new;
 end if;
 select * into v_spend from executive_visuals.customer_provider_spend_reservations
  where job_id=new.job_id for update;
 if v_spend.id is null then return new; end if;
 if v_spend.state<>'reserved' then
  if (new.state='settled' and v_spend.state='settled' and v_spend.actual_amount=new.actual_amount)
     or (new.state='released' and v_spend.state='released') then
   return new;
  end if;
  raise exception 'CUSTOMER_PROVIDER_SPEND_SETTLEMENT_CONFLICT';
 end if;
 if new.state='settled' then
  if new.actual_amount is null or new.actual_amount<0
     or new.actual_amount>v_spend.reserved_amount then
   raise exception 'CUSTOMER_PROVIDER_SPEND_ACTUAL_INVALID';
  end if;
  update executive_visuals.customer_provider_spend_reservations
   set state='settled',actual_amount=new.actual_amount,settled_at=clock_timestamp()
   where id=v_spend.id;
 elsif new.state='released' then
  update executive_visuals.customer_provider_spend_reservations
   set state='released',actual_amount=null,settled_at=clock_timestamp()
   where id=v_spend.id;
 end if;
 return new;
end;
$settle_customer_provider_spend_for_video_job_v1$;

drop trigger if exists ev_customer_provider_spend_reserve on executive_visuals.video_generation_budget_reservations;
create trigger ev_customer_provider_spend_reserve
 before insert on executive_visuals.video_generation_budget_reservations
 for each row execute function executive_visuals.reserve_customer_provider_spend_for_video_job_v1();

drop trigger if exists ev_customer_provider_spend_settle on executive_visuals.video_generation_budget_reservations;
create trigger ev_customer_provider_spend_settle
 after update of state,actual_amount on executive_visuals.video_generation_budget_reservations
 for each row execute function executive_visuals.settle_customer_provider_spend_for_video_job_v1();

create or replace function executive_visuals.get_customer_provider_spend_summary_v1(p_owner_id uuid)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,executive_visuals
as $get_customer_provider_spend_summary_v1$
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
  where owner_id=p_owner_id and period_start=v_period_start and period_end=v_period_end and currency='USD' and active=true;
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
$get_customer_provider_spend_summary_v1$;

revoke all on function executive_visuals.reserve_customer_provider_spend_for_video_job_v1() from public,anon,authenticated,service_role;
revoke all on function executive_visuals.settle_customer_provider_spend_for_video_job_v1() from public,anon,authenticated,service_role;
revoke all on function executive_visuals.get_customer_provider_spend_summary_v1(uuid) from public,anon,authenticated;
grant execute on function executive_visuals.get_customer_provider_spend_summary_v1(uuid) to service_role;

comment on table executive_visuals.customer_provider_spend_limits is
 'Owner subscription-period provider spend ceilings; evidence and approval fields are immutable, while service-role operators may suspend a cap. Requires 20+ account p95 evidence. USD only.';
comment on table executive_visuals.customer_provider_spend_reservations is
 'Atomic provider-spend reservations for quote-backed workflow jobs; pending reservations count against the account monthly ceiling until provider-verified settlement or release.';
commit;
