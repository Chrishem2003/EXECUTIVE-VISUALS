-- Batch 361 PostgreSQL integration: dual-control activation schema and privilege checks.
do $customer_provider_spend_guard_dual_approval_batch361$
declare
 v_enabled boolean;
begin
 if to_regclass('executive_visuals.customer_provider_spend_guard_approvals') is null
    or to_regclass('executive_visuals.customer_provider_spend_guard_audit_events') is null then
  raise exception 'BATCH361_SPEND_GUARD_GOVERNANCE_TABLES_MISSING';
 end if;
 if to_regprocedure('executive_visuals.request_customer_provider_spend_guard_activation_v1(uuid,text)') is null
    or to_regprocedure('executive_visuals.approve_customer_provider_spend_guard_activation_v1(uuid,uuid)') is null then
  raise exception 'BATCH361_SPEND_GUARD_GOVERNANCE_RPC_MISSING';
 end if;
 if not (select relrowsecurity from pg_class where oid='executive_visuals.customer_provider_spend_guard_approvals'::regclass)
    or not (select relrowsecurity from pg_class where oid='executive_visuals.customer_provider_spend_guard_audit_events'::regclass) then
  raise exception 'BATCH361_SPEND_GUARD_GOVERNANCE_RLS_REQUIRED';
 end if;
 if has_table_privilege('anon','executive_visuals.customer_provider_spend_guard_approvals','select')
    or has_table_privilege('authenticated','executive_visuals.customer_provider_spend_guard_approvals','select')
    or has_table_privilege('anon','executive_visuals.customer_provider_spend_guard_audit_events','select')
    or has_table_privilege('authenticated','executive_visuals.customer_provider_spend_guard_audit_events','select') then
  raise exception 'BATCH361_SPEND_GUARD_GOVERNANCE_CLIENT_ACCESS_FORBIDDEN';
 end if;
 if has_function_privilege('anon','executive_visuals.request_customer_provider_spend_guard_activation_v1(uuid,text)','execute')
    or has_function_privilege('authenticated','executive_visuals.request_customer_provider_spend_guard_activation_v1(uuid,text)','execute')
    or has_function_privilege('anon','executive_visuals.approve_customer_provider_spend_guard_activation_v1(uuid,uuid)','execute')
    or has_function_privilege('authenticated','executive_visuals.approve_customer_provider_spend_guard_activation_v1(uuid,uuid)','execute') then
  raise exception 'BATCH361_SPEND_GUARD_GOVERNANCE_CLIENT_RPC_FORBIDDEN';
 end if;
 select enabled into v_enabled from executive_visuals.customer_provider_spend_guard_config where singleton=true;
 if coalesce(v_enabled,true) then raise exception 'BATCH361_SPEND_GUARD_MUST_REMAIN_DISABLED'; end if;
 if not exists(select 1 from pg_trigger where tgname='ev_customer_provider_spend_guard_audit_immutable' and not tgisinternal) then
  raise exception 'BATCH361_SPEND_GUARD_AUDIT_IMMUTABILITY_TRIGGER_MISSING';
 end if;
end;
$customer_provider_spend_guard_dual_approval_batch361$;
