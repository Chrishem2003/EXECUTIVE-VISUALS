-- Batch 360 disposable PostgreSQL integration: schema, triggers and default-off safety.
do $customer_provider_spend_guard_batch360$
declare
 v_enabled boolean;
begin
 if to_regclass('executive_visuals.customer_provider_spend_guard_config') is null
    or to_regclass('executive_visuals.customer_provider_spend_limits') is null
    or to_regclass('executive_visuals.customer_provider_spend_reservations') is null then
  raise exception 'BATCH360_PROVIDER_SPEND_TABLES_MISSING';
 end if;
 if not exists(select 1 from pg_trigger where tgname='ev_customer_provider_spend_reserve' and not tgisinternal)
    or not exists(select 1 from pg_trigger where tgname='ev_customer_provider_spend_settle' and not tgisinternal) then
  raise exception 'BATCH360_PROVIDER_SPEND_LIFECYCLE_TRIGGERS_MISSING';
 end if;
 if to_regprocedure('executive_visuals.get_customer_provider_spend_summary_v1(uuid)') is null then
  raise exception 'BATCH360_PROVIDER_SPEND_SUMMARY_RPC_MISSING';
 end if;
 select enabled into v_enabled from executive_visuals.customer_provider_spend_guard_config where singleton=true;
 if coalesce(v_enabled,true) then
  raise exception 'BATCH360_PROVIDER_SPEND_GUARD_MUST_DEFAULT_OFF';
 end if;
 if not (select relrowsecurity from pg_class where oid='executive_visuals.customer_provider_spend_limits'::regclass)
    or not (select relrowsecurity from pg_class where oid='executive_visuals.customer_provider_spend_reservations'::regclass) then
  raise exception 'BATCH360_PROVIDER_SPEND_RLS_REQUIRED';
 end if;
 if has_table_privilege('anon','executive_visuals.customer_provider_spend_limits','select')
    or has_table_privilege('authenticated','executive_visuals.customer_provider_spend_limits','select')
    or has_table_privilege('anon','executive_visuals.customer_provider_spend_reservations','select')
    or has_table_privilege('authenticated','executive_visuals.customer_provider_spend_reservations','select') then
  raise exception 'BATCH360_PROVIDER_SPEND_CLIENT_ACCESS_FORBIDDEN';
 end if;
 if has_function_privilege('anon','executive_visuals.get_customer_provider_spend_summary_v1(uuid)','execute')
    or has_function_privilege('authenticated','executive_visuals.get_customer_provider_spend_summary_v1(uuid)','execute') then
  raise exception 'BATCH360_PROVIDER_SPEND_SUMMARY_CLIENT_EXECUTION_FORBIDDEN';
 end if;
end;
$customer_provider_spend_guard_batch360$;
