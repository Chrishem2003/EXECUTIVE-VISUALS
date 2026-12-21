-- Batch 362 PostgreSQL integration: approved-evidence cap provisioning and audit boundaries.
do $customer_provider_spend_cap_provisioning_batch362$
begin
 if to_regclass('executive_visuals.customer_provider_spend_cap_provision_runs') is null then
  raise exception 'BATCH362_CAP_PROVISION_AUDIT_TABLE_MISSING';
 end if;
 if to_regprocedure('executive_visuals.provision_customer_provider_spend_caps_from_approved_allowance_v1(uuid,uuid)') is null then
  raise exception 'BATCH362_CAP_PROVISION_RPC_MISSING';
 end if;
 if not (select relrowsecurity from pg_class where oid='executive_visuals.customer_provider_spend_cap_provision_runs'::regclass) then
  raise exception 'BATCH362_CAP_PROVISION_AUDIT_RLS_REQUIRED';
 end if;
 if has_table_privilege('anon','executive_visuals.customer_provider_spend_cap_provision_runs','select')
    or has_table_privilege('authenticated','executive_visuals.customer_provider_spend_cap_provision_runs','select')
    or has_table_privilege('anon','executive_visuals.customer_provider_spend_cap_provision_runs','insert')
    or has_table_privilege('authenticated','executive_visuals.customer_provider_spend_cap_provision_runs','insert') then
  raise exception 'BATCH362_CAP_PROVISION_AUDIT_CLIENT_ACCESS_FORBIDDEN';
 end if;
 if has_function_privilege('anon','executive_visuals.provision_customer_provider_spend_caps_from_approved_allowance_v1(uuid,uuid)','execute')
    or has_function_privilege('authenticated','executive_visuals.provision_customer_provider_spend_caps_from_approved_allowance_v1(uuid,uuid)','execute') then
  raise exception 'BATCH362_CAP_PROVISION_CLIENT_RPC_FORBIDDEN';
 end if;
 if not exists(select 1 from pg_trigger where tgname='ev_customer_provider_spend_cap_provision_run_immutable' and not tgisinternal) then
  raise exception 'BATCH362_CAP_PROVISION_AUDIT_IMMUTABILITY_TRIGGER_MISSING';
 end if;
end;
$customer_provider_spend_cap_provisioning_batch362$;
