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

-- Exercise two different plan budgets, missing-cap rejection, immutable identity,
-- and duplicate subscription rejection in a transaction that always rolls back.
begin;
do $customer_provider_spend_plan_scenarios_batch363$
declare
 v_creator uuid:='36300000-0000-4000-8000-000000000001';
 v_agency uuid:='36300000-0000-4000-8000-000000000002';
 v_period_start timestamptz:=clock_timestamp()-interval '1 day';
 v_period_end timestamptz:=clock_timestamp()+interval '29 days';
 v_blocked boolean:=false;
 v_immutable boolean:=false;
begin
 insert into auth.users(id) values(v_creator),(v_agency) on conflict(id) do nothing;
 insert into executive_visuals.customer_subscriptions(
  id,owner_id,status,current_period_start,current_period_end,plan_code,plan_version
 ) values
 ('36300000-0000-4000-8000-000000000011',v_creator,'active',v_period_start,v_period_end,'creator',3),
 ('36300000-0000-4000-8000-000000000012',v_agency,'trialing',v_period_start,v_period_end,'agency',7);
 insert into executive_visuals.customer_provider_spend_limits(
  owner_id,period_start,period_end,currency,monthly_limit_amount,active,
  p95_provider_cost_minor,sample_active_accounts,evidence_hash,approval_hash,approved_by,
  plan_code,plan_version
 ) values(
  v_creator,v_period_start,v_period_end,'USD',50,true,9000,25,repeat('a',64),repeat('b',64),v_creator,'creator',3
 );
 update executive_visuals.customer_provider_spend_guard_config set enabled=false where singleton=true;
 begin
  update executive_visuals.customer_provider_spend_guard_config set enabled=true where singleton=true;
 exception when others then
  if sqlerrm='CUSTOMER_PROVIDER_SPEND_PLAN_CAP_COVERAGE_INCOMPLETE' then v_blocked:=true;
  else raise;
  end if;
 end;
 if not v_blocked then raise exception 'BATCH363_MISSING_PLAN_CAP_WAS_NOT_BLOCKED'; end if;

 insert into executive_visuals.customer_provider_spend_limits(
  owner_id,period_start,period_end,currency,monthly_limit_amount,active,
  p95_provider_cost_minor,sample_active_accounts,evidence_hash,approval_hash,approved_by,
  plan_code,plan_version
 ) values(
  v_agency,v_period_start,v_period_end,'USD',500,true,90000,25,repeat('c',64),repeat('d',64),v_agency,'agency',7
 );
 update executive_visuals.customer_provider_spend_guard_config set enabled=true where singleton=true;
 if not (select enabled from executive_visuals.customer_provider_spend_guard_config where singleton=true) then
  raise exception 'BATCH363_TWO_PLAN_COVERAGE_DID_NOT_ACTIVATE';
 end if;

 begin
  update executive_visuals.customer_subscriptions set plan_code='enterprise',plan_version=9
   where id='36300000-0000-4000-8000-000000000011';
 exception when others then
  if sqlerrm='CUSTOMER_PROVIDER_SPEND_PLAN_IDENTITY_IMMUTABLE' then v_immutable:=true;
  else raise;
  end if;
 end;
 if not v_immutable then raise exception 'BATCH363_PLAN_IDENTITY_MUTATION_WAS_NOT_BLOCKED'; end if;

 update executive_visuals.customer_provider_spend_guard_config set enabled=false where singleton=true;
 insert into executive_visuals.customer_subscriptions(
  id,owner_id,status,current_period_start,current_period_end,plan_code,plan_version
 ) values(
  '36300000-0000-4000-8000-000000000013',v_creator,'active',v_period_start,v_period_end,'creator',3
 );
 v_blocked:=false;
 begin
  update executive_visuals.customer_provider_spend_guard_config set enabled=true where singleton=true;
 exception when others then
  if sqlerrm='CUSTOMER_PROVIDER_SPEND_SUBSCRIPTION_COVERAGE_AMBIGUOUS' then v_blocked:=true;
  else raise;
  end if;
 end;
 if not v_blocked then raise exception 'BATCH363_DUPLICATE_SUBSCRIPTION_WAS_NOT_BLOCKED'; end if;
end;
$customer_provider_spend_plan_scenarios_batch363$;
rollback;
