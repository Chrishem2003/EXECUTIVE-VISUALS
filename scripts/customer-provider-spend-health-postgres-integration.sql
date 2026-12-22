do $customer_provider_spend_health_batch365$
begin
 if to_regclass('executive_visuals.customer_provider_spend_health_alerts') is null then
  raise exception 'BATCH365_SPEND_HEALTH_ALERT_TABLE_MISSING';
 end if;
 if to_regprocedure('executive_visuals.get_customer_provider_spend_health_v1(uuid)') is null then
  raise exception 'BATCH365_SPEND_HEALTH_RPC_MISSING';
 end if;
 if not (select relrowsecurity from pg_class where oid='executive_visuals.customer_provider_spend_health_alerts'::regclass) then
  raise exception 'BATCH365_SPEND_HEALTH_ALERT_RLS_REQUIRED';
 end if;
 if has_table_privilege('anon','executive_visuals.customer_provider_spend_health_alerts','select')
    or has_table_privilege('authenticated','executive_visuals.customer_provider_spend_health_alerts','select')
    or has_table_privilege('anon','executive_visuals.customer_provider_spend_health_alerts','insert')
    or has_table_privilege('authenticated','executive_visuals.customer_provider_spend_health_alerts','insert') then
  raise exception 'BATCH365_SPEND_HEALTH_ALERT_CLIENT_ACCESS_FORBIDDEN';
 end if;
 if has_function_privilege('anon','executive_visuals.get_customer_provider_spend_health_v1(uuid)','execute')
    or has_function_privilege('authenticated','executive_visuals.get_customer_provider_spend_health_v1(uuid)','execute') then
  raise exception 'BATCH365_SPEND_HEALTH_CLIENT_RPC_FORBIDDEN';
 end if;
 if not exists(select 1 from pg_trigger where tgname='ev_customer_provider_spend_health_alert_immutable' and not tgisinternal) then
  raise exception 'BATCH365_SPEND_HEALTH_IMMUTABILITY_TRIGGER_MISSING';
 end if;
end;
$customer_provider_spend_health_batch365$;
