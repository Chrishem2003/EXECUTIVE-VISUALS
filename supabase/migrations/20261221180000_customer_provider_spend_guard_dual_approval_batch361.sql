-- Batch 361: dual-control activation for the account provider-spend guard.
-- The global switch can only be enabled after every currently active/trialing
-- subscription has exactly one matching, evidence-backed spend cap.
begin;

create table if not exists executive_visuals.customer_provider_spend_guard_approvals (
 id uuid primary key default gen_random_uuid(),
 requested_by uuid not null references auth.users(id) on delete restrict,
 approved_by uuid references auth.users(id) on delete restrict,
 status text not null default 'pending' check(status in('pending','approved','rejected','superseded')),
 reason text not null check(char_length(reason) between 3 and 500),
 covered_subscription_count integer not null check(covered_subscription_count>0),
 coverage_fingerprint text not null check(coverage_fingerprint ~ '^[a-f0-9]{32}$'),
 created_at timestamptz not null default clock_timestamp(),
 decided_at timestamptz,
 check((status='pending')=(decided_at is null)),
 check(approved_by is null or approved_by<>requested_by)
);
create unique index if not exists ev_customer_provider_spend_one_pending_activation
 on executive_visuals.customer_provider_spend_guard_approvals(status)
 where status='pending';

create table if not exists executive_visuals.customer_provider_spend_guard_audit_events (
 id bigint generated always as identity primary key,
 approval_id uuid not null references executive_visuals.customer_provider_spend_guard_approvals(id) on delete restrict,
 actor_id uuid not null references auth.users(id) on delete restrict,
 event_type text not null check(event_type in('activation_requested','activation_approved')),
 details jsonb not null default '{}'::jsonb check(jsonb_typeof(details)='object'),
 created_at timestamptz not null default clock_timestamp()
);

alter table executive_visuals.customer_provider_spend_guard_approvals enable row level security;
alter table executive_visuals.customer_provider_spend_guard_audit_events enable row level security;
revoke all on executive_visuals.customer_provider_spend_guard_approvals,
 executive_visuals.customer_provider_spend_guard_audit_events from public,anon,authenticated,service_role;
grant select,insert,update on executive_visuals.customer_provider_spend_guard_approvals to service_role;
grant select,insert on executive_visuals.customer_provider_spend_guard_audit_events to service_role;
grant usage,select on sequence executive_visuals.customer_provider_spend_guard_audit_events_id_seq to service_role;

create or replace function executive_visuals.protect_customer_provider_spend_guard_audit_v1()
returns trigger language plpgsql set search_path=pg_catalog
as $protect_customer_provider_spend_guard_audit_v1$
begin
 raise exception 'CUSTOMER_PROVIDER_SPEND_GUARD_AUDIT_IMMUTABLE';
end;
$protect_customer_provider_spend_guard_audit_v1$;
revoke all on function executive_visuals.protect_customer_provider_spend_guard_audit_v1()
 from public,anon,authenticated,service_role;
drop trigger if exists ev_customer_provider_spend_guard_audit_immutable
 on executive_visuals.customer_provider_spend_guard_audit_events;
create trigger ev_customer_provider_spend_guard_audit_immutable
 before update or delete on executive_visuals.customer_provider_spend_guard_audit_events
 for each row execute function executive_visuals.protect_customer_provider_spend_guard_audit_v1();

create or replace function executive_visuals.request_customer_provider_spend_guard_activation_v1(
 p_actor_id uuid,p_reason text
) returns jsonb
language plpgsql security definer
set search_path=pg_catalog,executive_visuals
as $request_customer_provider_spend_guard_activation_v1$
declare
 v_enabled boolean;
 v_subscription_count integer;
 v_owner_count integer;
 v_covered_count integer;
 v_fingerprint text;
 v_approval executive_visuals.customer_provider_spend_guard_approvals%rowtype;
begin
 if p_actor_id is null or char_length(btrim(coalesce(p_reason,''))) not between 3 and 500 then
  raise exception 'CUSTOMER_PROVIDER_SPEND_ACTIVATION_INPUT_INVALID';
 end if;
 if not exists(select 1 from executive_visuals.platform_admins
   where user_id=p_actor_id and role in('owner','platform_admin','billing_admin')) then
  raise exception 'CUSTOMER_PROVIDER_SPEND_ADMIN_REQUIRED';
 end if;
 select enabled into v_enabled from executive_visuals.customer_provider_spend_guard_config
  where singleton=true for update;
 if coalesce(v_enabled,false) then raise exception 'CUSTOMER_PROVIDER_SPEND_GUARD_ALREADY_ENABLED'; end if;

 select count(*),count(distinct owner_id)
  into v_subscription_count,v_owner_count
 from executive_visuals.customer_subscriptions
 where status in('active','trialing')
   and current_period_start<=clock_timestamp() and current_period_end>clock_timestamp();
 if v_subscription_count=0 or v_subscription_count<>v_owner_count then
  raise exception 'CUSTOMER_PROVIDER_SPEND_SUBSCRIPTION_COVERAGE_AMBIGUOUS';
 end if;

 select count(*)::integer,
  md5(coalesce(string_agg(owner_id::text||':'||period_start::text||':'||period_end::text||':'||limit_id::text||':'||evidence_hash||':'||approval_hash,'|' order by owner_id,period_start),''))
 into v_covered_count,v_fingerprint
 from (
  select s.owner_id,s.current_period_start as period_start,s.current_period_end as period_end,
   l.id as limit_id,l.evidence_hash,l.approval_hash
  from executive_visuals.customer_subscriptions s
  join executive_visuals.customer_provider_spend_limits l
   on l.owner_id=s.owner_id and l.period_start=s.current_period_start
   and l.period_end=s.current_period_end and l.currency='USD' and l.active=true
   and l.sample_active_accounts>=20
   and l.monthly_limit_amount<=l.p95_provider_cost_minor::numeric/100
  where s.status in('active','trialing')
   and s.current_period_start<=clock_timestamp() and s.current_period_end>clock_timestamp()
 ) covered;
 if v_covered_count<>v_subscription_count then
  raise exception 'CUSTOMER_PROVIDER_SPEND_CAP_COVERAGE_INCOMPLETE';
 end if;

 insert into executive_visuals.customer_provider_spend_guard_approvals(
  requested_by,reason,covered_subscription_count,coverage_fingerprint
 ) values(p_actor_id,btrim(p_reason),v_covered_count,v_fingerprint)
 returning * into v_approval;
 insert into executive_visuals.customer_provider_spend_guard_audit_events(
  approval_id,actor_id,event_type,details
 ) values(v_approval.id,p_actor_id,'activation_requested',
  jsonb_build_object('coveredSubscriptionCount',v_covered_count,'coverageFingerprint',v_fingerprint));
 return jsonb_build_object('approvalId',v_approval.id,'status',v_approval.status,
  'coveredSubscriptionCount',v_covered_count,'createdAt',v_approval.created_at);
end;
$request_customer_provider_spend_guard_activation_v1$;

create or replace function executive_visuals.approve_customer_provider_spend_guard_activation_v1(
 p_actor_id uuid,p_approval_id uuid
) returns jsonb
language plpgsql security definer
set search_path=pg_catalog,executive_visuals
as $approve_customer_provider_spend_guard_activation_v1$
declare
 v_enabled boolean;
 v_approval executive_visuals.customer_provider_spend_guard_approvals%rowtype;
 v_subscription_count integer;
 v_owner_count integer;
 v_covered_count integer;
 v_fingerprint text;
begin
 if p_actor_id is null or p_approval_id is null then raise exception 'CUSTOMER_PROVIDER_SPEND_APPROVAL_INPUT_INVALID'; end if;
 if not exists(select 1 from executive_visuals.platform_admins
   where user_id=p_actor_id and role in('owner','platform_admin','billing_admin')) then
  raise exception 'CUSTOMER_PROVIDER_SPEND_ADMIN_REQUIRED';
 end if;
 select enabled into v_enabled from executive_visuals.customer_provider_spend_guard_config
  where singleton=true for update;
 if coalesce(v_enabled,false) then raise exception 'CUSTOMER_PROVIDER_SPEND_GUARD_ALREADY_ENABLED'; end if;
 select * into v_approval from executive_visuals.customer_provider_spend_guard_approvals
  where id=p_approval_id for update;
 if not found or v_approval.status<>'pending' then raise exception 'CUSTOMER_PROVIDER_SPEND_APPROVAL_NOT_PENDING'; end if;
 if v_approval.requested_by=p_actor_id then raise exception 'CUSTOMER_PROVIDER_SPEND_SELF_APPROVAL_FORBIDDEN'; end if;

 select count(*),count(distinct owner_id)
  into v_subscription_count,v_owner_count
 from executive_visuals.customer_subscriptions
 where status in('active','trialing')
   and current_period_start<=clock_timestamp() and current_period_end>clock_timestamp();
 if v_subscription_count=0 or v_subscription_count<>v_owner_count then
  raise exception 'CUSTOMER_PROVIDER_SPEND_SUBSCRIPTION_COVERAGE_AMBIGUOUS';
 end if;
 select count(*)::integer,
  md5(coalesce(string_agg(owner_id::text||':'||period_start::text||':'||period_end::text||':'||limit_id::text||':'||evidence_hash||':'||approval_hash,'|' order by owner_id,period_start),''))
 into v_covered_count,v_fingerprint
 from (
  select s.owner_id,s.current_period_start as period_start,s.current_period_end as period_end,
   l.id as limit_id,l.evidence_hash,l.approval_hash
  from executive_visuals.customer_subscriptions s
  join executive_visuals.customer_provider_spend_limits l
   on l.owner_id=s.owner_id and l.period_start=s.current_period_start
   and l.period_end=s.current_period_end and l.currency='USD' and l.active=true
   and l.sample_active_accounts>=20
   and l.monthly_limit_amount<=l.p95_provider_cost_minor::numeric/100
  where s.status in('active','trialing')
   and s.current_period_start<=clock_timestamp() and s.current_period_end>clock_timestamp()
 ) covered;
 if v_covered_count<>v_subscription_count then raise exception 'CUSTOMER_PROVIDER_SPEND_CAP_COVERAGE_INCOMPLETE'; end if;
 if v_covered_count<>v_approval.covered_subscription_count
    or v_fingerprint<>v_approval.coverage_fingerprint then
  raise exception 'CUSTOMER_PROVIDER_SPEND_CAP_COVERAGE_CHANGED';
 end if;

 update executive_visuals.customer_provider_spend_guard_approvals
  set status='approved',approved_by=p_actor_id,decided_at=clock_timestamp()
  where id=v_approval.id returning * into v_approval;
 update executive_visuals.customer_provider_spend_guard_config
  set enabled=true,updated_at=clock_timestamp() where singleton=true;
 insert into executive_visuals.customer_provider_spend_guard_audit_events(
  approval_id,actor_id,event_type,details
 ) values(v_approval.id,p_actor_id,'activation_approved',
  jsonb_build_object('coveredSubscriptionCount',v_covered_count,'coverageFingerprint',v_fingerprint));
 return jsonb_build_object('approvalId',v_approval.id,'status',v_approval.status,
  'approvedBy',v_approval.approved_by,'approvedAt',v_approval.decided_at,'guardEnabled',true);
end;
$approve_customer_provider_spend_guard_activation_v1$;

revoke all on function executive_visuals.request_customer_provider_spend_guard_activation_v1(uuid,text)
 from public,anon,authenticated;
revoke all on function executive_visuals.approve_customer_provider_spend_guard_activation_v1(uuid,uuid)
 from public,anon,authenticated;
grant execute on function executive_visuals.request_customer_provider_spend_guard_activation_v1(uuid,text) to service_role;
grant execute on function executive_visuals.approve_customer_provider_spend_guard_activation_v1(uuid,uuid) to service_role;

commit;
