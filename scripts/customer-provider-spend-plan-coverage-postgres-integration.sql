-- Batch 363 PostgreSQL integration: plan-aware spend-cap provisioning and activation guard.
do $customer_provider_spend_plan_coverage_batch363$
declare
 v_provisioner text;
 v_guard text;
begin
 if not exists(select 1 from information_schema.columns
   where table_schema='executive_visuals' and table_name='customer_subscriptions'
    and column_name='plan_code') then
  raise exception 'BATCH363_SUBSCRIPTION_PLAN_CODE_MISSING';
 end if;
 if not exists(select 1 from information_schema.columns
   where table_schema='executive_visuals' and table_name='customer_subscriptions'
    and column_name='plan_version') then
  raise exception 'BATCH363_SUBSCRIPTION_PLAN_VERSION_MISSING';
 end if;
 if not exists(select 1 from information_schema.columns
   where table_schema='executive_visuals' and table_name='customer_provider_spend_limits'
    and column_name='plan_code') or not exists(select 1 from information_schema.columns
   where table_schema='executive_visuals' and table_name='customer_provider_spend_limits'
    and column_name='plan_version') then
  raise exception 'BATCH363_SPEND_LIMIT_PLAN_IDENTITY_MISSING';
 end if;
 if to_regprocedure('executive_visuals.provision_customer_spend_caps_from_approved_allowance_v1(uuid,uuid)') is null then
  raise exception 'BATCH363_PLAN_AWARE_PROVISIONER_MISSING';
 end if;
 if not exists(select 1 from pg_trigger
   where tgname='ev_customer_provider_spend_plan_coverage_required' and not tgisinternal) then
  raise exception 'BATCH363_ACTIVATION_PLAN_COVERAGE_TRIGGER_MISSING';
 end if;
 if not exists(select 1 from pg_trigger
   where tgname='ev_customer_subscription_plan_identity_immutable' and not tgisinternal) then
  raise exception 'BATCH363_SUBSCRIPTION_PLAN_IMMUTABILITY_TRIGGER_MISSING';
 end if;
 select pg_get_functiondef('executive_visuals.provision_customer_spend_caps_from_approved_allowance_v1(uuid,uuid)'::regprocedure)
  into v_provisioner;
 if position('plan_code=v_proposal_row.plan_code' in v_provisioner)=0
    or position('plan_version=v_proposal_row.plan_version' in v_provisioner)=0 then
  raise exception 'BATCH363_PROVISIONER_PLAN_SCOPE_MISSING';
 end if;
 select pg_get_functiondef('executive_visuals.enforce_customer_provider_spend_plan_coverage_v1()'::regprocedure)
  into v_guard;
 if position('l.plan_code=s.plan_code' in v_guard)=0
    or position('l.plan_version=s.plan_version' in v_guard)=0 then
  raise exception 'BATCH363_ACTIVATION_PLAN_MATCH_MISSING';
 end if;
 if has_function_privilege('anon','executive_visuals.provision_customer_spend_caps_from_approved_allowance_v1(uuid,uuid)','execute')
    or has_function_privilege('authenticated','executive_visuals.provision_customer_spend_caps_from_approved_allowance_v1(uuid,uuid)','execute') then
  raise exception 'BATCH363_PROVISIONER_CLIENT_EXECUTE_FORBIDDEN';
 end if;
end;
$customer_provider_spend_plan_coverage_batch363$;
