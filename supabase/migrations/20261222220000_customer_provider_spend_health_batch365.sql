-- Batch 365: append-only provider-spend health alerts and period-end forecast.
-- Events are generated from settled actuals plus active reservations; no provider
-- call or spend authorization is performed by this reporting function.
begin;

create table if not exists executive_visuals.customer_provider_spend_health_alerts(
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete restrict,
 spend_limit_id uuid not null references executive_visuals.customer_provider_spend_limits(id) on delete restrict,
 period_start timestamptz not null,
 period_end timestamptz not null,
 threshold_percent integer not null check(threshold_percent in(50,80,100)),
 severity text not null check(severity in('notice','warning','critical')),
 currency text not null check(currency='USD'),
 committed_amount numeric(14,6) not null check(committed_amount>=0),
 limit_amount numeric(14,6) not null check(limit_amount>0),
 created_at timestamptz not null default clock_timestamp(),
 check(period_end>period_start),
 unique(owner_id,spend_limit_id,threshold_percent)
);
create index if not exists ev_customer_provider_spend_health_alert_owner_period
 on executive_visuals.customer_provider_spend_health_alerts(owner_id,period_start,created_at desc);

alter table executive_visuals.customer_provider_spend_health_alerts enable row level security;
revoke all on executive_visuals.customer_provider_spend_health_alerts from public,anon,authenticated;
grant select,insert on executive_visuals.customer_provider_spend_health_alerts to service_role;

create or replace function executive_visuals.protect_customer_provider_spend_health_alert_v1()
returns trigger language plpgsql set search_path=pg_catalog
as $protect_customer_provider_spend_health_alert_v1$
begin
 raise exception 'CUSTOMER_PROVIDER_SPEND_HEALTH_ALERT_IMMUTABLE';
end;
$protect_customer_provider_spend_health_alert_v1$;
revoke all on function executive_visuals.protect_customer_provider_spend_health_alert_v1()
 from public,anon,authenticated,service_role;
drop trigger if exists ev_customer_provider_spend_health_alert_immutable
 on executive_visuals.customer_provider_spend_health_alerts;
create trigger ev_customer_provider_spend_health_alert_immutable
 before update or delete on executive_visuals.customer_provider_spend_health_alerts
 for each row execute function executive_visuals.protect_customer_provider_spend_health_alert_v1();

create or replace function executive_visuals.get_customer_provider_spend_health_v1(p_owner_id uuid)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,executive_visuals
as $get_customer_provider_spend_health_batch365$
declare
 v_summary jsonb;
 v_period_start timestamptz;
 v_period_end timestamptz;
 v_limit_id uuid;
 v_limit numeric(14,6);
 v_committed numeric(14,6);
 v_now timestamptz:=clock_timestamp();
 v_elapsed_ratio numeric;
 v_elapsed_percent numeric;
 v_projected numeric(14,6);
 v_confidence text;
 v_alerts jsonb;
begin
 if p_owner_id is null then raise exception 'CUSTOMER_PROVIDER_SPEND_OWNER_REQUIRED'; end if;
 v_summary:=executive_visuals.get_customer_provider_spend_summary_v1(p_owner_id);
 if coalesce((v_summary->>'available')::boolean,false) is not true then
  return jsonb_build_object('available',false,
   'reason',coalesce(v_summary->>'reason','spend_limit_unavailable'),
   'alerts','[]'::jsonb,'forecast',null);
 end if;

 v_period_start:=(v_summary->>'periodStart')::timestamptz;
 v_period_end:=(v_summary->>'periodEnd')::timestamptz;
 v_limit:=(v_summary->>'monthlyLimitAmount')::numeric;
 v_committed:=(v_summary->>'committedAmount')::numeric;
 if v_period_start is null or v_period_end<=v_period_start or v_limit<=0 or v_committed<0 then
  raise exception 'CUSTOMER_PROVIDER_SPEND_HEALTH_SUMMARY_INVALID';
 end if;
 select id into v_limit_id from executive_visuals.customer_provider_spend_limits
  where owner_id=p_owner_id and period_start=v_period_start and period_end=v_period_end
   and active=true and currency='USD';
 if v_limit_id is null then
  return jsonb_build_object('available',false,'reason','spend_limit_not_configured',
   'alerts','[]'::jsonb,'forecast',null);
 end if;

 insert into executive_visuals.customer_provider_spend_health_alerts(
  owner_id,spend_limit_id,period_start,period_end,threshold_percent,severity,
  currency,committed_amount,limit_amount
 )
 select p_owner_id,v_limit_id,v_period_start,v_period_end,t.threshold_percent,t.severity,
  'USD',v_committed,v_limit
 from (values (50,'notice'),(80,'warning'),(100,'critical')) as t(threshold_percent,severity)
 where v_committed >= v_limit*t.threshold_percent/100.0
 on conflict(owner_id,spend_limit_id,threshold_percent) do nothing;

 select coalesce(jsonb_agg(jsonb_build_object(
   'thresholdPercent',threshold_percent,'severity',severity,
   'committedAmount',committed_amount,'limitAmount',limit_amount,'createdAt',created_at
  ) order by threshold_percent),'[]'::jsonb)
 into v_alerts
 from executive_visuals.customer_provider_spend_health_alerts
 where owner_id=p_owner_id and spend_limit_id=v_limit_id
   and period_start=v_period_start and period_end=v_period_end;

 v_elapsed_ratio:=greatest(least(
  extract(epoch from (v_now-v_period_start)) /
  nullif(extract(epoch from (v_period_end-v_period_start)),0),1
 ),0.05);
 v_elapsed_percent:=round(v_elapsed_ratio*100,2);
 v_projected:=round(v_committed/v_elapsed_ratio,2);
 v_confidence:=case when v_elapsed_ratio>=0.75 then 'high'
                    when v_elapsed_ratio>=0.40 then 'medium' else 'low' end;

 return jsonb_build_object(
  'available',true,'spend',v_summary,'alerts',v_alerts,
  'forecast',jsonb_build_object(
   'projectedPeriodEndAmount',v_projected,
   'confidence',v_confidence,
   'elapsedPercent',v_elapsed_percent,
   'projectedOverBudget',v_projected>v_limit,
   'actualBudgetStatus',case when v_committed>=v_limit then 'critical'
      when v_committed>=v_limit*0.8 then 'warning' else 'healthy' end
  )
 );
end;
$get_customer_provider_spend_health_batch365$;

revoke all on function executive_visuals.get_customer_provider_spend_health_v1(uuid)
 from public,anon,authenticated;
grant execute on function executive_visuals.get_customer_provider_spend_health_v1(uuid)
 to service_role;

comment on table executive_visuals.customer_provider_spend_health_alerts is
 'Idempotent append-only customer provider-spend threshold events for the active subscription period; amounts are settled actuals plus active reservations.';
comment on function executive_visuals.get_customer_provider_spend_health_v1(uuid) is
 'Returns tenant-scoped provider spend, idempotently records 50/80/100 percent threshold events, and estimates period-end spend from elapsed-period utilization.';

commit;
