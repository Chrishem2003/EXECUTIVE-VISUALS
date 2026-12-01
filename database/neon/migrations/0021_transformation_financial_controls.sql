-- Batch 200: owner-scoped provider-budget and customer-credit controls for video transformations.
-- Source-controlled only. Apply only to the explicitly approved isolated Neon staging branch.
-- Requires migrations 0001-0005, 0016, 0019 and 0020.
begin;

create table if not exists executive_visuals.video_transformation_credit_policies (
 owner_id uuid not null,
 project_id uuid not null,
 adapter_id text not null check(char_length(btrim(adapter_id)) between 1 and 80),
 provider text not null check(char_length(btrim(provider)) between 1 and 100),
 model text not null check(char_length(btrim(model)) between 1 and 160),
 currency text not null check(currency ~ '^[A-Z]{3}$'),
 credits_per_usd numeric(14,6) not null check(credits_per_usd>0 and credits_per_usd<=1000000),
 max_customer_credits_per_job bigint not null check(max_customer_credits_per_job between 1 and 100000000),
 enabled boolean not null default false,
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 primary key(owner_id,project_id,adapter_id)
);

create table if not exists executive_visuals.video_transformation_financial_reservations (
 id uuid primary key default gen_random_uuid(),
 task_id uuid not null unique references executive_visuals.video_transformation_tasks(id) on delete restrict,
 job_id uuid not null unique references executive_visuals.jobs(id) on delete restrict,
 owner_id uuid not null,
 project_id uuid not null,
 adapter_id text not null,
 provider text not null,
 model text not null,
 currency text not null check(currency ~ '^[A-Z]{3}$'),
 reserved_amount numeric(14,6) not null check(reserved_amount>0),
 actual_amount numeric(14,6) check(actual_amount is null or actual_amount>=0),
 reserved_credits bigint not null check(reserved_credits>0),
 credits_per_usd numeric(14,6) not null check(credits_per_usd>0 and credits_per_usd<=1000000),
 actual_credits bigint check(actual_credits is null or actual_credits>=0),
 state text not null default 'reserved' check(state in ('reserved','settled','released')),
 idempotency_key text not null unique check(char_length(idempotency_key) between 1 and 200),
 evidence jsonb not null default '{}'::jsonb check(jsonb_typeof(evidence)='object'),
 created_at timestamptz not null default clock_timestamp(),
 settled_at timestamptz
);
create index if not exists ev_video_transform_financial_owner
 on executive_visuals.video_transformation_financial_reservations(owner_id,created_at desc);

create table if not exists executive_visuals.video_transformation_customer_settlements (
 id uuid primary key default gen_random_uuid(),
 task_id uuid not null unique references executive_visuals.video_transformation_tasks(id) on delete restrict,
 job_id uuid not null unique references executive_visuals.jobs(id) on delete restrict,
 owner_id uuid not null,
 credit_ledger_id uuid references executive_visuals.billing_credit_ledger(id) on delete restrict,
 actual_credits bigint not null check(actual_credits>=0),
 evidence jsonb not null check(jsonb_typeof(evidence)='object'),
 created_at timestamptz not null default clock_timestamp()
);

drop trigger if exists ev_video_transformation_settlements_immutable on executive_visuals.video_transformation_customer_settlements;
create trigger ev_video_transformation_settlements_immutable before update or delete
 on executive_visuals.video_transformation_customer_settlements
 for each row execute function executive_visuals.reject_financial_ledger_mutation_v1();

revoke all on executive_visuals.video_transformation_credit_policies,
 executive_visuals.video_transformation_financial_reservations,
 executive_visuals.video_transformation_customer_settlements from public,executive_visuals_api_login,executive_visuals_worker_login;

create or replace function executive_visuals.configure_video_transformation_credit_policy_v1(
 p_owner_id uuid,p_project_id uuid,p_adapter_id text,p_provider text,p_model text,
 p_currency text,p_credits_per_usd numeric,p_max_customer_credits_per_job bigint,p_enabled boolean
) returns boolean language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare prior executive_visuals.video_transformation_credit_policies%rowtype;
begin
 if p_owner_id is null or p_project_id is null or p_adapter_id is null or char_length(btrim(p_adapter_id)) not between 1 and 80
  or p_provider is null or char_length(btrim(p_provider)) not between 1 and 100
  or p_model is null or char_length(btrim(p_model)) not between 1 and 160
  or p_currency is null or p_currency !~ '^[A-Z]{3} or p_credits_per_usd>1000000
  or p_max_customer_credits_per_job is null or p_max_customer_credits_per_job not between 1 and 100000000
  or p_enabled is null then raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_INVALID'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text||':'||p_project_id::text||':'||p_adapter_id,0));
 select * into prior from executive_visuals.video_transformation_credit_policies
  where owner_id=p_owner_id and project_id=p_project_id and adapter_id=p_adapter_id for update;
 if found and (prior.provider<>p_provider or prior.model<>p_model or prior.currency<>p_currency)
  and exists(select 1 from executive_visuals.video_transformation_financial_reservations
   where owner_id=p_owner_id and project_id=p_project_id and adapter_id=p_adapter_id and state='reserved') then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_SCOPE_LOCKED';
 end if;
 insert into executive_visuals.video_transformation_credit_policies(
  owner_id,project_id,adapter_id,provider,model,currency,credits_per_usd,max_customer_credits_per_job,enabled
 ) values(p_owner_id,p_project_id,p_adapter_id,p_provider,p_model,p_currency,p_credits_per_usd,p_max_customer_credits_per_job,p_enabled)
 on conflict(owner_id,project_id,adapter_id) do update set
  provider=excluded.provider,model=excluded.model,currency=excluded.currency,
  credits_per_usd=excluded.credits_per_usd,max_customer_credits_per_job=excluded.max_customer_credits_per_job,
  enabled=excluded.enabled,updated_at=clock_timestamp();
 return true;
end $$;

create or replace function executive_visuals.reserve_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid
) returns table(reservation_id uuid,reserved_credits bigint,available_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 p executive_visuals.video_transformation_plans%rowtype; cp executive_visuals.video_transformation_credit_policies%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype; prior executive_visuals.video_transformation_financial_reservations%rowtype;
 cr executive_visuals.billing_credit_reservations%rowtype; amount_value numeric(14,6); credits_value bigint;
 balance_value bigint; new_id uuid;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_TASK_SCOPE_INVALID'; end if;
 select * into prior from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.project_id<>j.project_id
   or cr.id is null or cr.owner_id<>j.owner_id or cr.reserved_credits<>prior.reserved_credits then
   raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.reserved_credits,balance_value,true; return;
 end if;
 if t.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RESERVABLE'; end if;
 select * into p from executive_visuals.video_transformation_plans where id=t.plan_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or p.approval_id is null or p.approved_budget_micros is null or p.approved_budget_micros<=0
  or p.adapter_id<>t.adapter_id then raise exception 'VIDEO_TRANSFORMATION_PLAN_APPROVAL_INVALID'; end if;
 select * into cp from executive_visuals.video_transformation_credit_policies
  where owner_id=j.owner_id and project_id=j.project_id and adapter_id=p.adapter_id for update;
 if not found or not cp.enabled or cp.currency<>p.currency then raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_DISABLED_OR_MISSING'; end if;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id
   and provider=cp.provider and model=cp.model for update;
 if not found or not bp.enabled or bp.currency<>p.currency then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_DISABLED_OR_MISSING'; end if;
 amount_value:=p.approved_budget_micros::numeric/1000000;
 credits_value:=ceil((p.approved_budget_micros::numeric/1000000)*cp.credits_per_usd)::bigint;
 if amount_value>bp.max_per_job_amount or bp.reserved_amount+bp.spent_amount+amount_value>bp.spend_limit_amount
  or credits_value<1 or credits_value>cp.max_customer_credits_per_job then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LIMIT_EXCEEDED'; end if;
 if bp.rolling_24h_request_limit>0 and
  (select count(*) from executive_visuals.video_generation_usage_reservations u
   where u.owner_id=j.owner_id and u.provider=cp.provider and u.model=cp.model
    and u.created_at>clock_timestamp()-interval '24 hours')>=bp.rolling_24h_request_limit then
  raise exception 'VIDEO_TRANSFORMATION_PROVIDER_REQUEST_LIMIT'; end if;
 insert into executive_visuals.billing_credit_accounts(owner_id) values(j.owner_id) on conflict(owner_id) do nothing;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 if balance_value<credits_value then raise exception 'BILLING_INSUFFICIENT_CREDITS'; end if;
 if exists(select 1 from executive_visuals.billing_credit_reservations where job_id=p_job_id) then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_CONFLICT'; end if;
 insert into executive_visuals.video_transformation_financial_reservations(
  task_id,job_id,owner_id,project_id,adapter_id,provider,model,currency,reserved_amount,reserved_credits,credits_per_usd,idempotency_key
 ) values(p_task_id,p_job_id,j.owner_id,j.project_id,p.adapter_id,cp.provider,cp.model,p.currency,amount_value,credits_value,cp.credits_per_usd,
  'video-transformation:'||p_task_id::text) returning id into new_id;
 insert into executive_visuals.billing_credit_reservations(owner_id,job_id,idempotency_key,reserved_credits)
 values(j.owner_id,p_job_id,'video-transformation:'||p_task_id::text,credits_value);
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description)
 values(j.owner_id,-credits_value,'generation_reserve',p_job_id,'transformation-credit-reserve:'||p_task_id::text,
  'Approved video transformation customer-credit reservation');
 insert into executive_visuals.video_generation_usage_reservations(job_id,owner_id,provider,model,capability)
 values(p_job_id,j.owner_id,cp.provider,cp.model,'video.transform');
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount+amount_value,updated_at=clock_timestamp()
  where id=bp.id;
 return query select new_id,credits_value,balance_value-credits_value,false;
end $$;

create or replace function executive_visuals.settle_video_transformation_customer_credits_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_provider_task_id text,
 p_actual_cost_micros bigint,p_currency text,p_evidence jsonb
) returns table(receipt_id uuid,credit_ledger_id uuid,balance bigint,actual_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
 prior executive_visuals.video_transformation_customer_settlements%rowtype;
 amount_value numeric(14,6); credits_value bigint; balance_value bigint; ledger_id uuid; receipt_value uuid;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_provider_task_id is null or char_length(btrim(p_provider_task_id)) not between 1 and 256
  or p_actual_cost_micros is null or p_actual_cost_micros<0 or p_actual_cost_micros>100000000000
  or p_currency is null or p_currency !~ '^[A-Z]{3}
  or octet_length(p_evidence::text)>8000 then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state<>'succeeded' or t.provider_task_id<>p_provider_task_id
  or t.actual_cost_micros<>p_actual_cost_micros or t.currency<>p_currency
  or t.cost_evidence_id is distinct from p_evidence->>'evidenceReference'
  or t.provider is distinct from p_evidence->>'provider' or t.model is distinct from p_evidence->>'model'
  or p_evidence->>'providerTaskId' is distinct from t.provider_task_id
  or p_evidence->>'evidenceType' is distinct from 'provider_usage_reconciliation' then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id and owner_id=j.owner_id for update;
 if fr.id is null or cr.id is null or fr.state not in ('reserved','settled') or cr.reserved_credits<>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 select * into prior from executive_visuals.video_transformation_customer_settlements where task_id=p_task_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.actual_credits is null
   or prior.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.credit_ledger_id,balance_value,prior.actual_credits,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_NOT_ACTIVE'; end if;
 amount_value:=p_actual_cost_micros::numeric/1000000;
 credits_value:=ceil((p_actual_cost_micros::numeric/1000000)*fr.credits_per_usd)::bigint;
 if amount_value>fr.reserved_amount or credits_value>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_ACTUAL_COST_EXCEEDS_RESERVATION'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 if fr.reserved_credits>credits_value then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(j.owner_id,fr.reserved_credits-credits_value,'generation_refund',p_job_id,'video-transformation-settlement:'||p_task_id::text,
   'Release unused approved video transformation credits after provider reconciliation',p_evidence) returning id into ledger_id;
 end if;
 insert into executive_visuals.video_generation_cost_ledger(
  job_id,owner_id,project_id,provider,model,provider_task_id,currency,reserved_amount,actual_amount,evidence_reference,idempotency_key
 ) values(p_job_id,j.owner_id,j.project_id,fr.provider,fr.model,p_provider_task_id,fr.currency,fr.reserved_amount,
  amount_value,t.cost_evidence_id,'video-transformation-cost:'||p_task_id::text);
 update executive_visuals.billing_credit_reservations set actual_credits=credits_value,state='settled',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=amount_value,
  actual_credits=credits_value,state='settled',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_POLICY_MISSING'; end if;
 if bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  spent_amount=spent_amount+amount_value,updated_at=clock_timestamp() where id=bp.id;
 insert into executive_visuals.video_transformation_customer_settlements(task_id,job_id,owner_id,credit_ledger_id,actual_credits,evidence)
 values(p_task_id,p_job_id,j.owner_id,ledger_id,credits_value,p_evidence) returning id into receipt_value;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 return query select receipt_value,ledger_id,balance_value,credits_value,false;
end $$;

create or replace function executive_visuals.release_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_evidence jsonb
) returns table(receipt_id uuid,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_evidence is null or jsonb_typeof(p_evidence) is distinct from 'object'
  or p_evidence->>'evidenceType' not in ('verified_no_submission','verified_no_charge_cancellation')
  or coalesce(p_evidence->>'provider','')=''
  or coalesce(p_evidence->>'evidenceId','')='' or coalesce(p_evidence->>'evidenceReference','')='' then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state not in ('failed','cancelled') then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RELEASABLE'; end if;
 if p_evidence->>'provider' is distinct from (select provider from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id)
  or (p_evidence->>'evidenceType'='verified_no_submission' and t.provider_task_id is not null)
  or (p_evidence->>'evidenceType'='verified_no_charge_cancellation' and
   (t.provider_task_id is null or p_evidence->>'providerTaskId' is distinct from t.provider_task_id)) then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if fr.id is null or cr.id is null then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 if fr.state='released' then
  if fr.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_CONFLICT'; end if;
  return query select fr.id,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_RESERVATION_NOT_RELEASABLE'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(j.owner_id,fr.reserved_credits,'generation_refund',p_job_id,'transformation-credit-release:'||p_task_id::text,
  'Release reserved transformation credits after verified no-charge evidence',p_evidence);
 update executive_visuals.billing_credit_reservations set actual_credits=0,state='released',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=0,actual_credits=0,
  state='released',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null or bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  updated_at=clock_timestamp() where id=bp.id;
 return query select fr.id,false;
end $$;

create or replace function executive_visuals.get_video_transformation_financial_readiness_v1()
returns table(policy_ready boolean,reservation_ready boolean,settlement_ready boolean,release_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.video_transformation_credit_policies') is not null,
  to_regclass('executive_visuals.video_transformation_financial_reservations') is not null
   and to_regclass('executive_visuals.billing_credit_reservations') is not null,
  to_regprocedure('executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid)') is not null
   and to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb)') is not null,
  to_regprocedure('executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb)') is not null;
$$;

revoke all on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) from public;
revoke all on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) from public;
revoke all on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) from public;
revoke all on function executive_visuals.get_video_transformation_financial_readiness_v1() from public;
grant execute on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) to executive_visuals_api_login;
grant execute on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_financial_readiness_v1() to executive_visuals_api_login,executive_visuals_worker_login;

commit;
 or p_credits_per_usd is null or p_credits_per_usd<=0 or p_credits_per_usd>1000000
  or p_max_customer_credits_per_job is null or p_max_customer_credits_per_job not between 1 and 100000000
  or p_enabled is null then raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_INVALID'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text||':'||p_project_id::text||':'||p_adapter_id,0));
 select * into prior from executive_visuals.video_transformation_credit_policies
  where owner_id=p_owner_id and project_id=p_project_id and adapter_id=p_adapter_id for update;
 if found and (prior.provider<>p_provider or prior.model<>p_model or prior.currency<>p_currency)
  and exists(select 1 from executive_visuals.video_transformation_financial_reservations
   where owner_id=p_owner_id and project_id=p_project_id and adapter_id=p_adapter_id and state='reserved') then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_SCOPE_LOCKED';
 end if;
 insert into executive_visuals.video_transformation_credit_policies(
  owner_id,project_id,adapter_id,provider,model,currency,credits_per_usd,max_customer_credits_per_job,enabled
 ) values(p_owner_id,p_project_id,p_adapter_id,p_provider,p_model,p_currency,p_credits_per_usd,p_max_customer_credits_per_job,p_enabled)
 on conflict(owner_id,project_id,adapter_id) do update set
  provider=excluded.provider,model=excluded.model,currency=excluded.currency,
  credits_per_usd=excluded.credits_per_usd,max_customer_credits_per_job=excluded.max_customer_credits_per_job,
  enabled=excluded.enabled,updated_at=clock_timestamp();
 return true;
end $$;

create or replace function executive_visuals.reserve_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid
) returns table(reservation_id uuid,reserved_credits bigint,available_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 p executive_visuals.video_transformation_plans%rowtype; cp executive_visuals.video_transformation_credit_policies%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype; prior executive_visuals.video_transformation_financial_reservations%rowtype;
 cr executive_visuals.billing_credit_reservations%rowtype; amount_value numeric(14,6); credits_value bigint;
 balance_value bigint; new_id uuid;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_TASK_SCOPE_INVALID'; end if;
 select * into prior from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.project_id<>j.project_id
   or cr.id is null or cr.owner_id<>j.owner_id or cr.reserved_credits<>prior.reserved_credits then
   raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.reserved_credits,balance_value,true; return;
 end if;
 if t.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RESERVABLE'; end if;
 select * into p from executive_visuals.video_transformation_plans where id=t.plan_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or p.approval_id is null or p.approved_budget_micros is null or p.approved_budget_micros<=0
  or p.adapter_id<>t.adapter_id then raise exception 'VIDEO_TRANSFORMATION_PLAN_APPROVAL_INVALID'; end if;
 select * into cp from executive_visuals.video_transformation_credit_policies
  where owner_id=j.owner_id and project_id=j.project_id and adapter_id=p.adapter_id for update;
 if not found or not cp.enabled or cp.currency<>p.currency then raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_DISABLED_OR_MISSING'; end if;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id
   and provider=cp.provider and model=cp.model for update;
 if not found or not bp.enabled or bp.currency<>p.currency then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_DISABLED_OR_MISSING'; end if;
 amount_value:=p.approved_budget_micros::numeric/1000000;
 credits_value:=ceil((p.approved_budget_micros::numeric/1000000)*cp.credits_per_usd)::bigint;
 if amount_value>bp.max_per_job_amount or bp.reserved_amount+bp.spent_amount+amount_value>bp.spend_limit_amount
  or credits_value<1 or credits_value>cp.max_customer_credits_per_job then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LIMIT_EXCEEDED'; end if;
 if bp.rolling_24h_request_limit>0 and
  (select count(*) from executive_visuals.video_generation_usage_reservations u
   where u.owner_id=j.owner_id and u.provider=cp.provider and u.model=cp.model
    and u.created_at>clock_timestamp()-interval '24 hours')>=bp.rolling_24h_request_limit then
  raise exception 'VIDEO_TRANSFORMATION_PROVIDER_REQUEST_LIMIT'; end if;
 insert into executive_visuals.billing_credit_accounts(owner_id) values(j.owner_id) on conflict(owner_id) do nothing;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 if balance_value<credits_value then raise exception 'BILLING_INSUFFICIENT_CREDITS'; end if;
 if exists(select 1 from executive_visuals.billing_credit_reservations where job_id=p_job_id) then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_CONFLICT'; end if;
 insert into executive_visuals.video_transformation_financial_reservations(
  task_id,job_id,owner_id,project_id,adapter_id,provider,model,currency,reserved_amount,reserved_credits,credits_per_usd,idempotency_key
 ) values(p_task_id,p_job_id,j.owner_id,j.project_id,p.adapter_id,cp.provider,cp.model,p.currency,amount_value,credits_value,cp.credits_per_usd,
  'video-transformation:'||p_task_id::text) returning id into new_id;
 insert into executive_visuals.billing_credit_reservations(owner_id,job_id,idempotency_key,reserved_credits)
 values(j.owner_id,p_job_id,'video-transformation:'||p_task_id::text,credits_value);
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description)
 values(j.owner_id,-credits_value,'generation_reserve',p_job_id,'transformation-credit-reserve:'||p_task_id::text,
  'Approved video transformation customer-credit reservation');
 insert into executive_visuals.video_generation_usage_reservations(job_id,owner_id,provider,model,capability)
 values(p_job_id,j.owner_id,cp.provider,cp.model,'video.transform');
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount+amount_value,updated_at=clock_timestamp()
  where id=bp.id;
 return query select new_id,credits_value,balance_value-credits_value,false;
end $$;

create or replace function executive_visuals.settle_video_transformation_customer_credits_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_provider_task_id text,
 p_actual_cost_micros bigint,p_currency text,p_evidence jsonb
) returns table(receipt_id uuid,credit_ledger_id uuid,balance bigint,actual_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
 prior executive_visuals.video_transformation_customer_settlements%rowtype;
 amount_value numeric(14,6); credits_value bigint; balance_value bigint; ledger_id uuid; receipt_value uuid;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_provider_task_id is null or char_length(btrim(p_provider_task_id)) not between 1 and 256
  or p_actual_cost_micros is null or p_actual_cost_micros<0 or p_actual_cost_micros>100000000000
  or p_currency !~ '^[A-Z]{3}$' or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or octet_length(p_evidence::text)>8000 then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state<>'succeeded' or t.provider_task_id<>p_provider_task_id
  or t.actual_cost_micros<>p_actual_cost_micros or t.currency<>p_currency
  or t.cost_evidence_id<>p_evidence->>'evidenceReference'
  or t.provider<>p_evidence->>'provider' or t.model<>p_evidence->>'model'
  or p_evidence->>'providerTaskId'<>t.provider_task_id
  or p_evidence->>'evidenceType'<>'provider_usage_reconciliation' then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id and owner_id=j.owner_id for update;
 if fr.id is null or cr.id is null or fr.state not in ('reserved','settled') or cr.reserved_credits<>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 select * into prior from executive_visuals.video_transformation_customer_settlements where task_id=p_task_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.actual_credits is null
   or prior.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.credit_ledger_id,balance_value,prior.actual_credits,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_NOT_ACTIVE'; end if;
 amount_value:=p_actual_cost_micros::numeric/1000000;
 credits_value:=ceil((p_actual_cost_micros::numeric/1000000)*fr.credits_per_usd)::bigint;
 if amount_value>fr.reserved_amount or credits_value>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_ACTUAL_COST_EXCEEDS_RESERVATION'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 if fr.reserved_credits>credits_value then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(j.owner_id,fr.reserved_credits-credits_value,'generation_refund',p_job_id,'video-transformation-settlement:'||p_task_id::text,
   'Release unused approved video transformation credits after provider reconciliation',p_evidence) returning id into ledger_id;
 end if;
 insert into executive_visuals.video_generation_cost_ledger(
  job_id,owner_id,project_id,provider,model,provider_task_id,currency,reserved_amount,actual_amount,evidence_reference,idempotency_key
 ) values(p_job_id,j.owner_id,j.project_id,fr.provider,fr.model,p_provider_task_id,fr.currency,fr.reserved_amount,
  amount_value,t.cost_evidence_id,'video-transformation-cost:'||p_task_id::text);
 update executive_visuals.billing_credit_reservations set actual_credits=credits_value,state='settled',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=amount_value,
  actual_credits=credits_value,state='settled',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_POLICY_MISSING'; end if;
 if bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  spent_amount=spent_amount+amount_value,updated_at=clock_timestamp() where id=bp.id;
 insert into executive_visuals.video_transformation_customer_settlements(task_id,job_id,owner_id,credit_ledger_id,actual_credits,evidence)
 values(p_task_id,p_job_id,j.owner_id,ledger_id,credits_value,p_evidence) returning id into receipt_value;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 return query select receipt_value,ledger_id,balance_value,credits_value,false;
end $$;

create or replace function executive_visuals.release_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_evidence jsonb
) returns table(receipt_id uuid,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or p_evidence->>'evidenceType' not in ('verified_no_submission','verified_no_charge_cancellation')
  or coalesce(p_evidence->>'evidenceId','')='' or coalesce(p_evidence->>'evidenceReference','')='' then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state not in ('failed','cancelled') then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RELEASABLE'; end if;
 if (p_evidence->>'evidenceType'='verified_no_submission' and t.provider_task_id is not null)
  or (p_evidence->>'evidenceType'='verified_no_charge_cancellation' and
   (t.provider_task_id is null or p_evidence->>'providerTaskId'<>t.provider_task_id)) then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if fr.id is null or cr.id is null then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 if fr.state='released' then
  if fr.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_CONFLICT'; end if;
  return query select fr.id,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_RESERVATION_NOT_RELEASABLE'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(j.owner_id,fr.reserved_credits,'generation_refund',p_job_id,'transformation-credit-release:'||p_task_id::text,
  'Release reserved transformation credits after verified no-charge evidence',p_evidence);
 update executive_visuals.billing_credit_reservations set actual_credits=0,state='released',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=0,actual_credits=0,
  state='released',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null or bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  updated_at=clock_timestamp() where id=bp.id;
 return query select fr.id,false;
end $$;

create or replace function executive_visuals.get_video_transformation_financial_readiness_v1()
returns table(policy_ready boolean,reservation_ready boolean,settlement_ready boolean,release_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.video_transformation_credit_policies') is not null,
  to_regclass('executive_visuals.video_transformation_financial_reservations') is not null
   and to_regclass('executive_visuals.billing_credit_reservations') is not null,
  to_regprocedure('executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid)') is not null
   and to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb)') is not null,
  to_regprocedure('executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb)') is not null;
$$;

revoke all on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) from public;
revoke all on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) from public;
revoke all on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) from public;
revoke all on function executive_visuals.get_video_transformation_financial_readiness_v1() from public;
grant execute on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) to executive_visuals_api_login;
grant execute on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_financial_readiness_v1() to executive_visuals_api_login,executive_visuals_worker_login;

commit;
 or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or octet_length(p_evidence::text)>8000 then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state<>'succeeded' or t.provider_task_id<>p_provider_task_id
  or t.actual_cost_micros<>p_actual_cost_micros or t.currency<>p_currency
  or t.cost_evidence_id<>p_evidence->>'evidenceReference'
  or t.provider<>p_evidence->>'provider' or t.model<>p_evidence->>'model'
  or p_evidence->>'providerTaskId'<>t.provider_task_id
  or p_evidence->>'evidenceType'<>'provider_usage_reconciliation' then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id and owner_id=j.owner_id for update;
 if fr.id is null or cr.id is null or fr.state not in ('reserved','settled') or cr.reserved_credits<>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 select * into prior from executive_visuals.video_transformation_customer_settlements where task_id=p_task_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.actual_credits is null
   or prior.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.credit_ledger_id,balance_value,prior.actual_credits,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_NOT_ACTIVE'; end if;
 amount_value:=p_actual_cost_micros::numeric/1000000;
 credits_value:=ceil((p_actual_cost_micros::numeric/1000000)*fr.credits_per_usd)::bigint;
 if amount_value>fr.reserved_amount or credits_value>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_ACTUAL_COST_EXCEEDS_RESERVATION'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 if fr.reserved_credits>credits_value then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(j.owner_id,fr.reserved_credits-credits_value,'generation_refund',p_job_id,'video-transformation-settlement:'||p_task_id::text,
   'Release unused approved video transformation credits after provider reconciliation',p_evidence) returning id into ledger_id;
 end if;
 insert into executive_visuals.video_generation_cost_ledger(
  job_id,owner_id,project_id,provider,model,provider_task_id,currency,reserved_amount,actual_amount,evidence_reference,idempotency_key
 ) values(p_job_id,j.owner_id,j.project_id,fr.provider,fr.model,p_provider_task_id,fr.currency,fr.reserved_amount,
  amount_value,t.cost_evidence_id,'video-transformation-cost:'||p_task_id::text);
 update executive_visuals.billing_credit_reservations set actual_credits=credits_value,state='settled',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=amount_value,
  actual_credits=credits_value,state='settled',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_POLICY_MISSING'; end if;
 if bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  spent_amount=spent_amount+amount_value,updated_at=clock_timestamp() where id=bp.id;
 insert into executive_visuals.video_transformation_customer_settlements(task_id,job_id,owner_id,credit_ledger_id,actual_credits,evidence)
 values(p_task_id,p_job_id,j.owner_id,ledger_id,credits_value,p_evidence) returning id into receipt_value;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 return query select receipt_value,ledger_id,balance_value,credits_value,false;
end $$;

create or replace function executive_visuals.release_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_evidence jsonb
) returns table(receipt_id uuid,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or p_evidence->>'evidenceType' not in ('verified_no_submission','verified_no_charge_cancellation')
  or coalesce(p_evidence->>'evidenceId','')='' or coalesce(p_evidence->>'evidenceReference','')='' then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state not in ('failed','cancelled') then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RELEASABLE'; end if;
 if (p_evidence->>'evidenceType'='verified_no_submission' and t.provider_task_id is not null)
  or (p_evidence->>'evidenceType'='verified_no_charge_cancellation' and
   (t.provider_task_id is null or p_evidence->>'providerTaskId'<>t.provider_task_id)) then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if fr.id is null or cr.id is null then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 if fr.state='released' then
  if fr.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_CONFLICT'; end if;
  return query select fr.id,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_RESERVATION_NOT_RELEASABLE'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(j.owner_id,fr.reserved_credits,'generation_refund',p_job_id,'transformation-credit-release:'||p_task_id::text,
  'Release reserved transformation credits after verified no-charge evidence',p_evidence);
 update executive_visuals.billing_credit_reservations set actual_credits=0,state='released',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=0,actual_credits=0,
  state='released',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null or bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  updated_at=clock_timestamp() where id=bp.id;
 return query select fr.id,false;
end $$;

create or replace function executive_visuals.get_video_transformation_financial_readiness_v1()
returns table(policy_ready boolean,reservation_ready boolean,settlement_ready boolean,release_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.video_transformation_credit_policies') is not null,
  to_regclass('executive_visuals.video_transformation_financial_reservations') is not null
   and to_regclass('executive_visuals.billing_credit_reservations') is not null,
  to_regprocedure('executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid)') is not null
   and to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb)') is not null,
  to_regprocedure('executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb)') is not null;
$$;

revoke all on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) from public;
revoke all on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) from public;
revoke all on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) from public;
revoke all on function executive_visuals.get_video_transformation_financial_readiness_v1() from public;
grant execute on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) to executive_visuals_api_login;
grant execute on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_financial_readiness_v1() to executive_visuals_api_login,executive_visuals_worker_login;

commit;
 or p_credits_per_usd is null or p_credits_per_usd<=0 or p_credits_per_usd>1000000
  or p_max_customer_credits_per_job is null or p_max_customer_credits_per_job not between 1 and 100000000
  or p_enabled is null then raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_INVALID'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text||':'||p_project_id::text||':'||p_adapter_id,0));
 select * into prior from executive_visuals.video_transformation_credit_policies
  where owner_id=p_owner_id and project_id=p_project_id and adapter_id=p_adapter_id for update;
 if found and (prior.provider<>p_provider or prior.model<>p_model or prior.currency<>p_currency)
  and exists(select 1 from executive_visuals.video_transformation_financial_reservations
   where owner_id=p_owner_id and project_id=p_project_id and adapter_id=p_adapter_id and state='reserved') then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_SCOPE_LOCKED';
 end if;
 insert into executive_visuals.video_transformation_credit_policies(
  owner_id,project_id,adapter_id,provider,model,currency,credits_per_usd,max_customer_credits_per_job,enabled
 ) values(p_owner_id,p_project_id,p_adapter_id,p_provider,p_model,p_currency,p_credits_per_usd,p_max_customer_credits_per_job,p_enabled)
 on conflict(owner_id,project_id,adapter_id) do update set
  provider=excluded.provider,model=excluded.model,currency=excluded.currency,
  credits_per_usd=excluded.credits_per_usd,max_customer_credits_per_job=excluded.max_customer_credits_per_job,
  enabled=excluded.enabled,updated_at=clock_timestamp();
 return true;
end $$;

create or replace function executive_visuals.reserve_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid
) returns table(reservation_id uuid,reserved_credits bigint,available_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 p executive_visuals.video_transformation_plans%rowtype; cp executive_visuals.video_transformation_credit_policies%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype; prior executive_visuals.video_transformation_financial_reservations%rowtype;
 cr executive_visuals.billing_credit_reservations%rowtype; amount_value numeric(14,6); credits_value bigint;
 balance_value bigint; new_id uuid;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_TASK_SCOPE_INVALID'; end if;
 select * into prior from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.project_id<>j.project_id
   or cr.id is null or cr.owner_id<>j.owner_id or cr.reserved_credits<>prior.reserved_credits then
   raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.reserved_credits,balance_value,true; return;
 end if;
 if t.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RESERVABLE'; end if;
 select * into p from executive_visuals.video_transformation_plans where id=t.plan_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or p.approval_id is null or p.approved_budget_micros is null or p.approved_budget_micros<=0
  or p.adapter_id<>t.adapter_id then raise exception 'VIDEO_TRANSFORMATION_PLAN_APPROVAL_INVALID'; end if;
 select * into cp from executive_visuals.video_transformation_credit_policies
  where owner_id=j.owner_id and project_id=j.project_id and adapter_id=p.adapter_id for update;
 if not found or not cp.enabled or cp.currency<>p.currency then raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_DISABLED_OR_MISSING'; end if;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id
   and provider=cp.provider and model=cp.model for update;
 if not found or not bp.enabled or bp.currency<>p.currency then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_DISABLED_OR_MISSING'; end if;
 amount_value:=p.approved_budget_micros::numeric/1000000;
 credits_value:=ceil((p.approved_budget_micros::numeric/1000000)*cp.credits_per_usd)::bigint;
 if amount_value>bp.max_per_job_amount or bp.reserved_amount+bp.spent_amount+amount_value>bp.spend_limit_amount
  or credits_value<1 or credits_value>cp.max_customer_credits_per_job then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LIMIT_EXCEEDED'; end if;
 if bp.rolling_24h_request_limit>0 and
  (select count(*) from executive_visuals.video_generation_usage_reservations u
   where u.owner_id=j.owner_id and u.provider=cp.provider and u.model=cp.model
    and u.created_at>clock_timestamp()-interval '24 hours')>=bp.rolling_24h_request_limit then
  raise exception 'VIDEO_TRANSFORMATION_PROVIDER_REQUEST_LIMIT'; end if;
 insert into executive_visuals.billing_credit_accounts(owner_id) values(j.owner_id) on conflict(owner_id) do nothing;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 if balance_value<credits_value then raise exception 'BILLING_INSUFFICIENT_CREDITS'; end if;
 if exists(select 1 from executive_visuals.billing_credit_reservations where job_id=p_job_id) then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_CONFLICT'; end if;
 insert into executive_visuals.video_transformation_financial_reservations(
  task_id,job_id,owner_id,project_id,adapter_id,provider,model,currency,reserved_amount,reserved_credits,credits_per_usd,idempotency_key
 ) values(p_task_id,p_job_id,j.owner_id,j.project_id,p.adapter_id,cp.provider,cp.model,p.currency,amount_value,credits_value,cp.credits_per_usd,
  'video-transformation:'||p_task_id::text) returning id into new_id;
 insert into executive_visuals.billing_credit_reservations(owner_id,job_id,idempotency_key,reserved_credits)
 values(j.owner_id,p_job_id,'video-transformation:'||p_task_id::text,credits_value);
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description)
 values(j.owner_id,-credits_value,'generation_reserve',p_job_id,'transformation-credit-reserve:'||p_task_id::text,
  'Approved video transformation customer-credit reservation');
 insert into executive_visuals.video_generation_usage_reservations(job_id,owner_id,provider,model,capability)
 values(p_job_id,j.owner_id,cp.provider,cp.model,'video.transform');
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount+amount_value,updated_at=clock_timestamp()
  where id=bp.id;
 return query select new_id,credits_value,balance_value-credits_value,false;
end $$;

create or replace function executive_visuals.settle_video_transformation_customer_credits_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_provider_task_id text,
 p_actual_cost_micros bigint,p_currency text,p_evidence jsonb
) returns table(receipt_id uuid,credit_ledger_id uuid,balance bigint,actual_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
 prior executive_visuals.video_transformation_customer_settlements%rowtype;
 amount_value numeric(14,6); credits_value bigint; balance_value bigint; ledger_id uuid; receipt_value uuid;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_provider_task_id is null or char_length(btrim(p_provider_task_id)) not between 1 and 256
  or p_actual_cost_micros is null or p_actual_cost_micros<0 or p_actual_cost_micros>100000000000
  or p_currency !~ '^[A-Z]{3}$' or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or octet_length(p_evidence::text)>8000 then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state<>'succeeded' or t.provider_task_id<>p_provider_task_id
  or t.actual_cost_micros<>p_actual_cost_micros or t.currency<>p_currency
  or t.cost_evidence_id<>p_evidence->>'evidenceReference'
  or t.provider<>p_evidence->>'provider' or t.model<>p_evidence->>'model'
  or p_evidence->>'providerTaskId'<>t.provider_task_id
  or p_evidence->>'evidenceType'<>'provider_usage_reconciliation' then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id and owner_id=j.owner_id for update;
 if fr.id is null or cr.id is null or fr.state not in ('reserved','settled') or cr.reserved_credits<>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 select * into prior from executive_visuals.video_transformation_customer_settlements where task_id=p_task_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.actual_credits is null
   or prior.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.credit_ledger_id,balance_value,prior.actual_credits,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_NOT_ACTIVE'; end if;
 amount_value:=p_actual_cost_micros::numeric/1000000;
 credits_value:=ceil((p_actual_cost_micros::numeric/1000000)*fr.credits_per_usd)::bigint;
 if amount_value>fr.reserved_amount or credits_value>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_ACTUAL_COST_EXCEEDS_RESERVATION'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 if fr.reserved_credits>credits_value then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(j.owner_id,fr.reserved_credits-credits_value,'generation_refund',p_job_id,'video-transformation-settlement:'||p_task_id::text,
   'Release unused approved video transformation credits after provider reconciliation',p_evidence) returning id into ledger_id;
 end if;
 insert into executive_visuals.video_generation_cost_ledger(
  job_id,owner_id,project_id,provider,model,provider_task_id,currency,reserved_amount,actual_amount,evidence_reference,idempotency_key
 ) values(p_job_id,j.owner_id,j.project_id,fr.provider,fr.model,p_provider_task_id,fr.currency,fr.reserved_amount,
  amount_value,t.cost_evidence_id,'video-transformation-cost:'||p_task_id::text);
 update executive_visuals.billing_credit_reservations set actual_credits=credits_value,state='settled',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=amount_value,
  actual_credits=credits_value,state='settled',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_POLICY_MISSING'; end if;
 if bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  spent_amount=spent_amount+amount_value,updated_at=clock_timestamp() where id=bp.id;
 insert into executive_visuals.video_transformation_customer_settlements(task_id,job_id,owner_id,credit_ledger_id,actual_credits,evidence)
 values(p_task_id,p_job_id,j.owner_id,ledger_id,credits_value,p_evidence) returning id into receipt_value;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 return query select receipt_value,ledger_id,balance_value,credits_value,false;
end $$;

create or replace function executive_visuals.release_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_evidence jsonb
) returns table(receipt_id uuid,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or p_evidence->>'evidenceType' not in ('verified_no_submission','verified_no_charge_cancellation')
  or coalesce(p_evidence->>'evidenceId','')='' or coalesce(p_evidence->>'evidenceReference','')='' then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state not in ('failed','cancelled') then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RELEASABLE'; end if;
 if (p_evidence->>'evidenceType'='verified_no_submission' and t.provider_task_id is not null)
  or (p_evidence->>'evidenceType'='verified_no_charge_cancellation' and
   (t.provider_task_id is null or p_evidence->>'providerTaskId'<>t.provider_task_id)) then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if fr.id is null or cr.id is null then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 if fr.state='released' then
  if fr.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_CONFLICT'; end if;
  return query select fr.id,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_RESERVATION_NOT_RELEASABLE'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(j.owner_id,fr.reserved_credits,'generation_refund',p_job_id,'transformation-credit-release:'||p_task_id::text,
  'Release reserved transformation credits after verified no-charge evidence',p_evidence);
 update executive_visuals.billing_credit_reservations set actual_credits=0,state='released',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=0,actual_credits=0,
  state='released',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null or bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  updated_at=clock_timestamp() where id=bp.id;
 return query select fr.id,false;
end $$;

create or replace function executive_visuals.get_video_transformation_financial_readiness_v1()
returns table(policy_ready boolean,reservation_ready boolean,settlement_ready boolean,release_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.video_transformation_credit_policies') is not null,
  to_regclass('executive_visuals.video_transformation_financial_reservations') is not null
   and to_regclass('executive_visuals.billing_credit_reservations') is not null,
  to_regprocedure('executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid)') is not null
   and to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb)') is not null,
  to_regprocedure('executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb)') is not null;
$$;

revoke all on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) from public;
revoke all on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) from public;
revoke all on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) from public;
revoke all on function executive_visuals.get_video_transformation_financial_readiness_v1() from public;
grant execute on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) to executive_visuals_api_login;
grant execute on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_financial_readiness_v1() to executive_visuals_api_login,executive_visuals_worker_login;

commit;

  or p_credits_per_usd is null or p_credits_per_usd<=0 or p_credits_per_usd>1000000
  or p_max_customer_credits_per_job is null or p_max_customer_credits_per_job not between 1 and 100000000
  or p_enabled is null then raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_INVALID'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text||':'||p_project_id::text||':'||p_adapter_id,0));
 select * into prior from executive_visuals.video_transformation_credit_policies
  where owner_id=p_owner_id and project_id=p_project_id and adapter_id=p_adapter_id for update;
 if found and (prior.provider<>p_provider or prior.model<>p_model or prior.currency<>p_currency)
  and exists(select 1 from executive_visuals.video_transformation_financial_reservations
   where owner_id=p_owner_id and project_id=p_project_id and adapter_id=p_adapter_id and state='reserved') then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_SCOPE_LOCKED';
 end if;
 insert into executive_visuals.video_transformation_credit_policies(
  owner_id,project_id,adapter_id,provider,model,currency,credits_per_usd,max_customer_credits_per_job,enabled
 ) values(p_owner_id,p_project_id,p_adapter_id,p_provider,p_model,p_currency,p_credits_per_usd,p_max_customer_credits_per_job,p_enabled)
 on conflict(owner_id,project_id,adapter_id) do update set
  provider=excluded.provider,model=excluded.model,currency=excluded.currency,
  credits_per_usd=excluded.credits_per_usd,max_customer_credits_per_job=excluded.max_customer_credits_per_job,
  enabled=excluded.enabled,updated_at=clock_timestamp();
 return true;
end $$;

create or replace function executive_visuals.reserve_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid
) returns table(reservation_id uuid,reserved_credits bigint,available_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 p executive_visuals.video_transformation_plans%rowtype; cp executive_visuals.video_transformation_credit_policies%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype; prior executive_visuals.video_transformation_financial_reservations%rowtype;
 cr executive_visuals.billing_credit_reservations%rowtype; amount_value numeric(14,6); credits_value bigint;
 balance_value bigint; new_id uuid;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_TASK_SCOPE_INVALID'; end if;
 select * into prior from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.project_id<>j.project_id
   or cr.id is null or cr.owner_id<>j.owner_id or cr.reserved_credits<>prior.reserved_credits then
   raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.reserved_credits,balance_value,true; return;
 end if;
 if t.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RESERVABLE'; end if;
 select * into p from executive_visuals.video_transformation_plans where id=t.plan_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or p.approval_id is null or p.approved_budget_micros is null or p.approved_budget_micros<=0
  or p.adapter_id<>t.adapter_id then raise exception 'VIDEO_TRANSFORMATION_PLAN_APPROVAL_INVALID'; end if;
 select * into cp from executive_visuals.video_transformation_credit_policies
  where owner_id=j.owner_id and project_id=j.project_id and adapter_id=p.adapter_id for update;
 if not found or not cp.enabled or cp.currency<>p.currency then raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_DISABLED_OR_MISSING'; end if;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id
   and provider=cp.provider and model=cp.model for update;
 if not found or not bp.enabled or bp.currency<>p.currency then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_DISABLED_OR_MISSING'; end if;
 amount_value:=p.approved_budget_micros::numeric/1000000;
 credits_value:=ceil((p.approved_budget_micros::numeric/1000000)*cp.credits_per_usd)::bigint;
 if amount_value>bp.max_per_job_amount or bp.reserved_amount+bp.spent_amount+amount_value>bp.spend_limit_amount
  or credits_value<1 or credits_value>cp.max_customer_credits_per_job then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LIMIT_EXCEEDED'; end if;
 if bp.rolling_24h_request_limit>0 and
  (select count(*) from executive_visuals.video_generation_usage_reservations u
   where u.owner_id=j.owner_id and u.provider=cp.provider and u.model=cp.model
    and u.created_at>clock_timestamp()-interval '24 hours')>=bp.rolling_24h_request_limit then
  raise exception 'VIDEO_TRANSFORMATION_PROVIDER_REQUEST_LIMIT'; end if;
 insert into executive_visuals.billing_credit_accounts(owner_id) values(j.owner_id) on conflict(owner_id) do nothing;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 if balance_value<credits_value then raise exception 'BILLING_INSUFFICIENT_CREDITS'; end if;
 if exists(select 1 from executive_visuals.billing_credit_reservations where job_id=p_job_id) then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_CONFLICT'; end if;
 insert into executive_visuals.video_transformation_financial_reservations(
  task_id,job_id,owner_id,project_id,adapter_id,provider,model,currency,reserved_amount,reserved_credits,credits_per_usd,idempotency_key
 ) values(p_task_id,p_job_id,j.owner_id,j.project_id,p.adapter_id,cp.provider,cp.model,p.currency,amount_value,credits_value,cp.credits_per_usd,
  'video-transformation:'||p_task_id::text) returning id into new_id;
 insert into executive_visuals.billing_credit_reservations(owner_id,job_id,idempotency_key,reserved_credits)
 values(j.owner_id,p_job_id,'video-transformation:'||p_task_id::text,credits_value);
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description)
 values(j.owner_id,-credits_value,'generation_reserve',p_job_id,'transformation-credit-reserve:'||p_task_id::text,
  'Approved video transformation customer-credit reservation');
 insert into executive_visuals.video_generation_usage_reservations(job_id,owner_id,provider,model,capability)
 values(p_job_id,j.owner_id,cp.provider,cp.model,'video.transform');
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount+amount_value,updated_at=clock_timestamp()
  where id=bp.id;
 return query select new_id,credits_value,balance_value-credits_value,false;
end $$;

create or replace function executive_visuals.settle_video_transformation_customer_credits_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_provider_task_id text,
 p_actual_cost_micros bigint,p_currency text,p_evidence jsonb
) returns table(receipt_id uuid,credit_ledger_id uuid,balance bigint,actual_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
 prior executive_visuals.video_transformation_customer_settlements%rowtype;
 amount_value numeric(14,6); credits_value bigint; balance_value bigint; ledger_id uuid; receipt_value uuid;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_provider_task_id is null or char_length(btrim(p_provider_task_id)) not between 1 and 256
  or p_actual_cost_micros is null or p_actual_cost_micros<0 or p_actual_cost_micros>100000000000
  or p_currency is null or p_currency !~ '^[A-Z]{3} or jsonb_typeof(p_evidence)<>'object'
  or octet_length(p_evidence::text)>8000 then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state<>'succeeded' or t.provider_task_id<>p_provider_task_id
  or t.actual_cost_micros<>p_actual_cost_micros or t.currency<>p_currency
  or t.cost_evidence_id is distinct from p_evidence->>'evidenceReference'
  or t.provider is distinct from p_evidence->>'provider' or t.model is distinct from p_evidence->>'model'
  or p_evidence->>'providerTaskId' is distinct from t.provider_task_id
  or p_evidence->>'evidenceType' is distinct from 'provider_usage_reconciliation' then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id and owner_id=j.owner_id for update;
 if fr.id is null or cr.id is null or fr.state not in ('reserved','settled') or cr.reserved_credits<>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 select * into prior from executive_visuals.video_transformation_customer_settlements where task_id=p_task_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.actual_credits is null
   or prior.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.credit_ledger_id,balance_value,prior.actual_credits,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_NOT_ACTIVE'; end if;
 amount_value:=p_actual_cost_micros::numeric/1000000;
 credits_value:=ceil((p_actual_cost_micros::numeric/1000000)*fr.credits_per_usd)::bigint;
 if amount_value>fr.reserved_amount or credits_value>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_ACTUAL_COST_EXCEEDS_RESERVATION'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 if fr.reserved_credits>credits_value then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(j.owner_id,fr.reserved_credits-credits_value,'generation_refund',p_job_id,'video-transformation-settlement:'||p_task_id::text,
   'Release unused approved video transformation credits after provider reconciliation',p_evidence) returning id into ledger_id;
 end if;
 insert into executive_visuals.video_generation_cost_ledger(
  job_id,owner_id,project_id,provider,model,provider_task_id,currency,reserved_amount,actual_amount,evidence_reference,idempotency_key
 ) values(p_job_id,j.owner_id,j.project_id,fr.provider,fr.model,p_provider_task_id,fr.currency,fr.reserved_amount,
  amount_value,t.cost_evidence_id,'video-transformation-cost:'||p_task_id::text);
 update executive_visuals.billing_credit_reservations set actual_credits=credits_value,state='settled',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=amount_value,
  actual_credits=credits_value,state='settled',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_POLICY_MISSING'; end if;
 if bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  spent_amount=spent_amount+amount_value,updated_at=clock_timestamp() where id=bp.id;
 insert into executive_visuals.video_transformation_customer_settlements(task_id,job_id,owner_id,credit_ledger_id,actual_credits,evidence)
 values(p_task_id,p_job_id,j.owner_id,ledger_id,credits_value,p_evidence) returning id into receipt_value;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 return query select receipt_value,ledger_id,balance_value,credits_value,false;
end $$;

create or replace function executive_visuals.release_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_evidence jsonb
) returns table(receipt_id uuid,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or p_evidence->>'evidenceType' not in ('verified_no_submission','verified_no_charge_cancellation')
  or coalesce(p_evidence->>'provider','')=''
  or coalesce(p_evidence->>'evidenceId','')='' or coalesce(p_evidence->>'evidenceReference','')='' then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state not in ('failed','cancelled') then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RELEASABLE'; end if;
 if p_evidence->>'provider' is distinct from (select provider from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id)
  or (p_evidence->>'evidenceType'='verified_no_submission' and t.provider_task_id is not null)
  or (p_evidence->>'evidenceType'='verified_no_charge_cancellation' and
   (t.provider_task_id is null or p_evidence->>'providerTaskId' is distinct from t.provider_task_id)) then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if fr.id is null or cr.id is null then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 if fr.state='released' then
  if fr.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_CONFLICT'; end if;
  return query select fr.id,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_RESERVATION_NOT_RELEASABLE'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(j.owner_id,fr.reserved_credits,'generation_refund',p_job_id,'transformation-credit-release:'||p_task_id::text,
  'Release reserved transformation credits after verified no-charge evidence',p_evidence);
 update executive_visuals.billing_credit_reservations set actual_credits=0,state='released',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=0,actual_credits=0,
  state='released',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null or bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  updated_at=clock_timestamp() where id=bp.id;
 return query select fr.id,false;
end $$;

create or replace function executive_visuals.get_video_transformation_financial_readiness_v1()
returns table(policy_ready boolean,reservation_ready boolean,settlement_ready boolean,release_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.video_transformation_credit_policies') is not null,
  to_regclass('executive_visuals.video_transformation_financial_reservations') is not null
   and to_regclass('executive_visuals.billing_credit_reservations') is not null,
  to_regprocedure('executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid)') is not null
   and to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb)') is not null,
  to_regprocedure('executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb)') is not null;
$$;

revoke all on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) from public;
revoke all on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) from public;
revoke all on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) from public;
revoke all on function executive_visuals.get_video_transformation_financial_readiness_v1() from public;
grant execute on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) to executive_visuals_api_login;
grant execute on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_financial_readiness_v1() to executive_visuals_api_login,executive_visuals_worker_login;

commit;
 or p_credits_per_usd is null or p_credits_per_usd<=0 or p_credits_per_usd>1000000
  or p_max_customer_credits_per_job is null or p_max_customer_credits_per_job not between 1 and 100000000
  or p_enabled is null then raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_INVALID'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text||':'||p_project_id::text||':'||p_adapter_id,0));
 select * into prior from executive_visuals.video_transformation_credit_policies
  where owner_id=p_owner_id and project_id=p_project_id and adapter_id=p_adapter_id for update;
 if found and (prior.provider<>p_provider or prior.model<>p_model or prior.currency<>p_currency)
  and exists(select 1 from executive_visuals.video_transformation_financial_reservations
   where owner_id=p_owner_id and project_id=p_project_id and adapter_id=p_adapter_id and state='reserved') then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_SCOPE_LOCKED';
 end if;
 insert into executive_visuals.video_transformation_credit_policies(
  owner_id,project_id,adapter_id,provider,model,currency,credits_per_usd,max_customer_credits_per_job,enabled
 ) values(p_owner_id,p_project_id,p_adapter_id,p_provider,p_model,p_currency,p_credits_per_usd,p_max_customer_credits_per_job,p_enabled)
 on conflict(owner_id,project_id,adapter_id) do update set
  provider=excluded.provider,model=excluded.model,currency=excluded.currency,
  credits_per_usd=excluded.credits_per_usd,max_customer_credits_per_job=excluded.max_customer_credits_per_job,
  enabled=excluded.enabled,updated_at=clock_timestamp();
 return true;
end $$;

create or replace function executive_visuals.reserve_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid
) returns table(reservation_id uuid,reserved_credits bigint,available_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 p executive_visuals.video_transformation_plans%rowtype; cp executive_visuals.video_transformation_credit_policies%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype; prior executive_visuals.video_transformation_financial_reservations%rowtype;
 cr executive_visuals.billing_credit_reservations%rowtype; amount_value numeric(14,6); credits_value bigint;
 balance_value bigint; new_id uuid;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_TASK_SCOPE_INVALID'; end if;
 select * into prior from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.project_id<>j.project_id
   or cr.id is null or cr.owner_id<>j.owner_id or cr.reserved_credits<>prior.reserved_credits then
   raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.reserved_credits,balance_value,true; return;
 end if;
 if t.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RESERVABLE'; end if;
 select * into p from executive_visuals.video_transformation_plans where id=t.plan_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or p.approval_id is null or p.approved_budget_micros is null or p.approved_budget_micros<=0
  or p.adapter_id<>t.adapter_id then raise exception 'VIDEO_TRANSFORMATION_PLAN_APPROVAL_INVALID'; end if;
 select * into cp from executive_visuals.video_transformation_credit_policies
  where owner_id=j.owner_id and project_id=j.project_id and adapter_id=p.adapter_id for update;
 if not found or not cp.enabled or cp.currency<>p.currency then raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_DISABLED_OR_MISSING'; end if;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id
   and provider=cp.provider and model=cp.model for update;
 if not found or not bp.enabled or bp.currency<>p.currency then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_DISABLED_OR_MISSING'; end if;
 amount_value:=p.approved_budget_micros::numeric/1000000;
 credits_value:=ceil((p.approved_budget_micros::numeric/1000000)*cp.credits_per_usd)::bigint;
 if amount_value>bp.max_per_job_amount or bp.reserved_amount+bp.spent_amount+amount_value>bp.spend_limit_amount
  or credits_value<1 or credits_value>cp.max_customer_credits_per_job then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LIMIT_EXCEEDED'; end if;
 if bp.rolling_24h_request_limit>0 and
  (select count(*) from executive_visuals.video_generation_usage_reservations u
   where u.owner_id=j.owner_id and u.provider=cp.provider and u.model=cp.model
    and u.created_at>clock_timestamp()-interval '24 hours')>=bp.rolling_24h_request_limit then
  raise exception 'VIDEO_TRANSFORMATION_PROVIDER_REQUEST_LIMIT'; end if;
 insert into executive_visuals.billing_credit_accounts(owner_id) values(j.owner_id) on conflict(owner_id) do nothing;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 if balance_value<credits_value then raise exception 'BILLING_INSUFFICIENT_CREDITS'; end if;
 if exists(select 1 from executive_visuals.billing_credit_reservations where job_id=p_job_id) then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_CONFLICT'; end if;
 insert into executive_visuals.video_transformation_financial_reservations(
  task_id,job_id,owner_id,project_id,adapter_id,provider,model,currency,reserved_amount,reserved_credits,credits_per_usd,idempotency_key
 ) values(p_task_id,p_job_id,j.owner_id,j.project_id,p.adapter_id,cp.provider,cp.model,p.currency,amount_value,credits_value,cp.credits_per_usd,
  'video-transformation:'||p_task_id::text) returning id into new_id;
 insert into executive_visuals.billing_credit_reservations(owner_id,job_id,idempotency_key,reserved_credits)
 values(j.owner_id,p_job_id,'video-transformation:'||p_task_id::text,credits_value);
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description)
 values(j.owner_id,-credits_value,'generation_reserve',p_job_id,'transformation-credit-reserve:'||p_task_id::text,
  'Approved video transformation customer-credit reservation');
 insert into executive_visuals.video_generation_usage_reservations(job_id,owner_id,provider,model,capability)
 values(p_job_id,j.owner_id,cp.provider,cp.model,'video.transform');
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount+amount_value,updated_at=clock_timestamp()
  where id=bp.id;
 return query select new_id,credits_value,balance_value-credits_value,false;
end $$;

create or replace function executive_visuals.settle_video_transformation_customer_credits_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_provider_task_id text,
 p_actual_cost_micros bigint,p_currency text,p_evidence jsonb
) returns table(receipt_id uuid,credit_ledger_id uuid,balance bigint,actual_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
 prior executive_visuals.video_transformation_customer_settlements%rowtype;
 amount_value numeric(14,6); credits_value bigint; balance_value bigint; ledger_id uuid; receipt_value uuid;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_provider_task_id is null or char_length(btrim(p_provider_task_id)) not between 1 and 256
  or p_actual_cost_micros is null or p_actual_cost_micros<0 or p_actual_cost_micros>100000000000
  or p_currency !~ '^[A-Z]{3}$' or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or octet_length(p_evidence::text)>8000 then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state<>'succeeded' or t.provider_task_id<>p_provider_task_id
  or t.actual_cost_micros<>p_actual_cost_micros or t.currency<>p_currency
  or t.cost_evidence_id<>p_evidence->>'evidenceReference'
  or t.provider<>p_evidence->>'provider' or t.model<>p_evidence->>'model'
  or p_evidence->>'providerTaskId'<>t.provider_task_id
  or p_evidence->>'evidenceType'<>'provider_usage_reconciliation' then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id and owner_id=j.owner_id for update;
 if fr.id is null or cr.id is null or fr.state not in ('reserved','settled') or cr.reserved_credits<>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 select * into prior from executive_visuals.video_transformation_customer_settlements where task_id=p_task_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.actual_credits is null
   or prior.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.credit_ledger_id,balance_value,prior.actual_credits,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_NOT_ACTIVE'; end if;
 amount_value:=p_actual_cost_micros::numeric/1000000;
 credits_value:=ceil((p_actual_cost_micros::numeric/1000000)*fr.credits_per_usd)::bigint;
 if amount_value>fr.reserved_amount or credits_value>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_ACTUAL_COST_EXCEEDS_RESERVATION'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 if fr.reserved_credits>credits_value then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(j.owner_id,fr.reserved_credits-credits_value,'generation_refund',p_job_id,'video-transformation-settlement:'||p_task_id::text,
   'Release unused approved video transformation credits after provider reconciliation',p_evidence) returning id into ledger_id;
 end if;
 insert into executive_visuals.video_generation_cost_ledger(
  job_id,owner_id,project_id,provider,model,provider_task_id,currency,reserved_amount,actual_amount,evidence_reference,idempotency_key
 ) values(p_job_id,j.owner_id,j.project_id,fr.provider,fr.model,p_provider_task_id,fr.currency,fr.reserved_amount,
  amount_value,t.cost_evidence_id,'video-transformation-cost:'||p_task_id::text);
 update executive_visuals.billing_credit_reservations set actual_credits=credits_value,state='settled',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=amount_value,
  actual_credits=credits_value,state='settled',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_POLICY_MISSING'; end if;
 if bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  spent_amount=spent_amount+amount_value,updated_at=clock_timestamp() where id=bp.id;
 insert into executive_visuals.video_transformation_customer_settlements(task_id,job_id,owner_id,credit_ledger_id,actual_credits,evidence)
 values(p_task_id,p_job_id,j.owner_id,ledger_id,credits_value,p_evidence) returning id into receipt_value;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 return query select receipt_value,ledger_id,balance_value,credits_value,false;
end $$;

create or replace function executive_visuals.release_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_evidence jsonb
) returns table(receipt_id uuid,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or p_evidence->>'evidenceType' not in ('verified_no_submission','verified_no_charge_cancellation')
  or coalesce(p_evidence->>'evidenceId','')='' or coalesce(p_evidence->>'evidenceReference','')='' then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state not in ('failed','cancelled') then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RELEASABLE'; end if;
 if (p_evidence->>'evidenceType'='verified_no_submission' and t.provider_task_id is not null)
  or (p_evidence->>'evidenceType'='verified_no_charge_cancellation' and
   (t.provider_task_id is null or p_evidence->>'providerTaskId'<>t.provider_task_id)) then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if fr.id is null or cr.id is null then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 if fr.state='released' then
  if fr.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_CONFLICT'; end if;
  return query select fr.id,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_RESERVATION_NOT_RELEASABLE'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(j.owner_id,fr.reserved_credits,'generation_refund',p_job_id,'transformation-credit-release:'||p_task_id::text,
  'Release reserved transformation credits after verified no-charge evidence',p_evidence);
 update executive_visuals.billing_credit_reservations set actual_credits=0,state='released',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=0,actual_credits=0,
  state='released',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null or bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  updated_at=clock_timestamp() where id=bp.id;
 return query select fr.id,false;
end $$;

create or replace function executive_visuals.get_video_transformation_financial_readiness_v1()
returns table(policy_ready boolean,reservation_ready boolean,settlement_ready boolean,release_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.video_transformation_credit_policies') is not null,
  to_regclass('executive_visuals.video_transformation_financial_reservations') is not null
   and to_regclass('executive_visuals.billing_credit_reservations') is not null,
  to_regprocedure('executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid)') is not null
   and to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb)') is not null,
  to_regprocedure('executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb)') is not null;
$$;

revoke all on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) from public;
revoke all on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) from public;
revoke all on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) from public;
revoke all on function executive_visuals.get_video_transformation_financial_readiness_v1() from public;
grant execute on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) to executive_visuals_api_login;
grant execute on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_financial_readiness_v1() to executive_visuals_api_login,executive_visuals_worker_login;

commit;
 or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or octet_length(p_evidence::text)>8000 then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state<>'succeeded' or t.provider_task_id<>p_provider_task_id
  or t.actual_cost_micros<>p_actual_cost_micros or t.currency<>p_currency
  or t.cost_evidence_id<>p_evidence->>'evidenceReference'
  or t.provider<>p_evidence->>'provider' or t.model<>p_evidence->>'model'
  or p_evidence->>'providerTaskId'<>t.provider_task_id
  or p_evidence->>'evidenceType'<>'provider_usage_reconciliation' then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id and owner_id=j.owner_id for update;
 if fr.id is null or cr.id is null or fr.state not in ('reserved','settled') or cr.reserved_credits<>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 select * into prior from executive_visuals.video_transformation_customer_settlements where task_id=p_task_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.actual_credits is null
   or prior.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.credit_ledger_id,balance_value,prior.actual_credits,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_NOT_ACTIVE'; end if;
 amount_value:=p_actual_cost_micros::numeric/1000000;
 credits_value:=ceil((p_actual_cost_micros::numeric/1000000)*fr.credits_per_usd)::bigint;
 if amount_value>fr.reserved_amount or credits_value>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_ACTUAL_COST_EXCEEDS_RESERVATION'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 if fr.reserved_credits>credits_value then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(j.owner_id,fr.reserved_credits-credits_value,'generation_refund',p_job_id,'video-transformation-settlement:'||p_task_id::text,
   'Release unused approved video transformation credits after provider reconciliation',p_evidence) returning id into ledger_id;
 end if;
 insert into executive_visuals.video_generation_cost_ledger(
  job_id,owner_id,project_id,provider,model,provider_task_id,currency,reserved_amount,actual_amount,evidence_reference,idempotency_key
 ) values(p_job_id,j.owner_id,j.project_id,fr.provider,fr.model,p_provider_task_id,fr.currency,fr.reserved_amount,
  amount_value,t.cost_evidence_id,'video-transformation-cost:'||p_task_id::text);
 update executive_visuals.billing_credit_reservations set actual_credits=credits_value,state='settled',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=amount_value,
  actual_credits=credits_value,state='settled',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_POLICY_MISSING'; end if;
 if bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  spent_amount=spent_amount+amount_value,updated_at=clock_timestamp() where id=bp.id;
 insert into executive_visuals.video_transformation_customer_settlements(task_id,job_id,owner_id,credit_ledger_id,actual_credits,evidence)
 values(p_task_id,p_job_id,j.owner_id,ledger_id,credits_value,p_evidence) returning id into receipt_value;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 return query select receipt_value,ledger_id,balance_value,credits_value,false;
end $$;

create or replace function executive_visuals.release_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_evidence jsonb
) returns table(receipt_id uuid,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or p_evidence->>'evidenceType' not in ('verified_no_submission','verified_no_charge_cancellation')
  or coalesce(p_evidence->>'evidenceId','')='' or coalesce(p_evidence->>'evidenceReference','')='' then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state not in ('failed','cancelled') then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RELEASABLE'; end if;
 if (p_evidence->>'evidenceType'='verified_no_submission' and t.provider_task_id is not null)
  or (p_evidence->>'evidenceType'='verified_no_charge_cancellation' and
   (t.provider_task_id is null or p_evidence->>'providerTaskId'<>t.provider_task_id)) then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if fr.id is null or cr.id is null then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 if fr.state='released' then
  if fr.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_CONFLICT'; end if;
  return query select fr.id,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_RESERVATION_NOT_RELEASABLE'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(j.owner_id,fr.reserved_credits,'generation_refund',p_job_id,'transformation-credit-release:'||p_task_id::text,
  'Release reserved transformation credits after verified no-charge evidence',p_evidence);
 update executive_visuals.billing_credit_reservations set actual_credits=0,state='released',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=0,actual_credits=0,
  state='released',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null or bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  updated_at=clock_timestamp() where id=bp.id;
 return query select fr.id,false;
end $$;

create or replace function executive_visuals.get_video_transformation_financial_readiness_v1()
returns table(policy_ready boolean,reservation_ready boolean,settlement_ready boolean,release_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.video_transformation_credit_policies') is not null,
  to_regclass('executive_visuals.video_transformation_financial_reservations') is not null
   and to_regclass('executive_visuals.billing_credit_reservations') is not null,
  to_regprocedure('executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid)') is not null
   and to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb)') is not null,
  to_regprocedure('executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb)') is not null;
$$;

revoke all on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) from public;
revoke all on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) from public;
revoke all on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) from public;
revoke all on function executive_visuals.get_video_transformation_financial_readiness_v1() from public;
grant execute on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) to executive_visuals_api_login;
grant execute on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_financial_readiness_v1() to executive_visuals_api_login,executive_visuals_worker_login;

commit;
 or p_credits_per_usd is null or p_credits_per_usd<=0 or p_credits_per_usd>1000000
  or p_max_customer_credits_per_job is null or p_max_customer_credits_per_job not between 1 and 100000000
  or p_enabled is null then raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_INVALID'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text||':'||p_project_id::text||':'||p_adapter_id,0));
 select * into prior from executive_visuals.video_transformation_credit_policies
  where owner_id=p_owner_id and project_id=p_project_id and adapter_id=p_adapter_id for update;
 if found and (prior.provider<>p_provider or prior.model<>p_model or prior.currency<>p_currency)
  and exists(select 1 from executive_visuals.video_transformation_financial_reservations
   where owner_id=p_owner_id and project_id=p_project_id and adapter_id=p_adapter_id and state='reserved') then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_SCOPE_LOCKED';
 end if;
 insert into executive_visuals.video_transformation_credit_policies(
  owner_id,project_id,adapter_id,provider,model,currency,credits_per_usd,max_customer_credits_per_job,enabled
 ) values(p_owner_id,p_project_id,p_adapter_id,p_provider,p_model,p_currency,p_credits_per_usd,p_max_customer_credits_per_job,p_enabled)
 on conflict(owner_id,project_id,adapter_id) do update set
  provider=excluded.provider,model=excluded.model,currency=excluded.currency,
  credits_per_usd=excluded.credits_per_usd,max_customer_credits_per_job=excluded.max_customer_credits_per_job,
  enabled=excluded.enabled,updated_at=clock_timestamp();
 return true;
end $$;

create or replace function executive_visuals.reserve_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid
) returns table(reservation_id uuid,reserved_credits bigint,available_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 p executive_visuals.video_transformation_plans%rowtype; cp executive_visuals.video_transformation_credit_policies%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype; prior executive_visuals.video_transformation_financial_reservations%rowtype;
 cr executive_visuals.billing_credit_reservations%rowtype; amount_value numeric(14,6); credits_value bigint;
 balance_value bigint; new_id uuid;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_TASK_SCOPE_INVALID'; end if;
 select * into prior from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.project_id<>j.project_id
   or cr.id is null or cr.owner_id<>j.owner_id or cr.reserved_credits<>prior.reserved_credits then
   raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.reserved_credits,balance_value,true; return;
 end if;
 if t.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RESERVABLE'; end if;
 select * into p from executive_visuals.video_transformation_plans where id=t.plan_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or p.approval_id is null or p.approved_budget_micros is null or p.approved_budget_micros<=0
  or p.adapter_id<>t.adapter_id then raise exception 'VIDEO_TRANSFORMATION_PLAN_APPROVAL_INVALID'; end if;
 select * into cp from executive_visuals.video_transformation_credit_policies
  where owner_id=j.owner_id and project_id=j.project_id and adapter_id=p.adapter_id for update;
 if not found or not cp.enabled or cp.currency<>p.currency then raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_DISABLED_OR_MISSING'; end if;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id
   and provider=cp.provider and model=cp.model for update;
 if not found or not bp.enabled or bp.currency<>p.currency then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_DISABLED_OR_MISSING'; end if;
 amount_value:=p.approved_budget_micros::numeric/1000000;
 credits_value:=ceil((p.approved_budget_micros::numeric/1000000)*cp.credits_per_usd)::bigint;
 if amount_value>bp.max_per_job_amount or bp.reserved_amount+bp.spent_amount+amount_value>bp.spend_limit_amount
  or credits_value<1 or credits_value>cp.max_customer_credits_per_job then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LIMIT_EXCEEDED'; end if;
 if bp.rolling_24h_request_limit>0 and
  (select count(*) from executive_visuals.video_generation_usage_reservations u
   where u.owner_id=j.owner_id and u.provider=cp.provider and u.model=cp.model
    and u.created_at>clock_timestamp()-interval '24 hours')>=bp.rolling_24h_request_limit then
  raise exception 'VIDEO_TRANSFORMATION_PROVIDER_REQUEST_LIMIT'; end if;
 insert into executive_visuals.billing_credit_accounts(owner_id) values(j.owner_id) on conflict(owner_id) do nothing;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 if balance_value<credits_value then raise exception 'BILLING_INSUFFICIENT_CREDITS'; end if;
 if exists(select 1 from executive_visuals.billing_credit_reservations where job_id=p_job_id) then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_CONFLICT'; end if;
 insert into executive_visuals.video_transformation_financial_reservations(
  task_id,job_id,owner_id,project_id,adapter_id,provider,model,currency,reserved_amount,reserved_credits,credits_per_usd,idempotency_key
 ) values(p_task_id,p_job_id,j.owner_id,j.project_id,p.adapter_id,cp.provider,cp.model,p.currency,amount_value,credits_value,cp.credits_per_usd,
  'video-transformation:'||p_task_id::text) returning id into new_id;
 insert into executive_visuals.billing_credit_reservations(owner_id,job_id,idempotency_key,reserved_credits)
 values(j.owner_id,p_job_id,'video-transformation:'||p_task_id::text,credits_value);
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description)
 values(j.owner_id,-credits_value,'generation_reserve',p_job_id,'transformation-credit-reserve:'||p_task_id::text,
  'Approved video transformation customer-credit reservation');
 insert into executive_visuals.video_generation_usage_reservations(job_id,owner_id,provider,model,capability)
 values(p_job_id,j.owner_id,cp.provider,cp.model,'video.transform');
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount+amount_value,updated_at=clock_timestamp()
  where id=bp.id;
 return query select new_id,credits_value,balance_value-credits_value,false;
end $$;

create or replace function executive_visuals.settle_video_transformation_customer_credits_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_provider_task_id text,
 p_actual_cost_micros bigint,p_currency text,p_evidence jsonb
) returns table(receipt_id uuid,credit_ledger_id uuid,balance bigint,actual_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
 prior executive_visuals.video_transformation_customer_settlements%rowtype;
 amount_value numeric(14,6); credits_value bigint; balance_value bigint; ledger_id uuid; receipt_value uuid;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_provider_task_id is null or char_length(btrim(p_provider_task_id)) not between 1 and 256
  or p_actual_cost_micros is null or p_actual_cost_micros<0 or p_actual_cost_micros>100000000000
  or p_currency !~ '^[A-Z]{3}$' or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or octet_length(p_evidence::text)>8000 then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state<>'succeeded' or t.provider_task_id<>p_provider_task_id
  or t.actual_cost_micros<>p_actual_cost_micros or t.currency<>p_currency
  or t.cost_evidence_id<>p_evidence->>'evidenceReference'
  or t.provider<>p_evidence->>'provider' or t.model<>p_evidence->>'model'
  or p_evidence->>'providerTaskId'<>t.provider_task_id
  or p_evidence->>'evidenceType'<>'provider_usage_reconciliation' then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id and owner_id=j.owner_id for update;
 if fr.id is null or cr.id is null or fr.state not in ('reserved','settled') or cr.reserved_credits<>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 select * into prior from executive_visuals.video_transformation_customer_settlements where task_id=p_task_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.actual_credits is null
   or prior.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.credit_ledger_id,balance_value,prior.actual_credits,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_NOT_ACTIVE'; end if;
 amount_value:=p_actual_cost_micros::numeric/1000000;
 credits_value:=ceil((p_actual_cost_micros::numeric/1000000)*fr.credits_per_usd)::bigint;
 if amount_value>fr.reserved_amount or credits_value>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_ACTUAL_COST_EXCEEDS_RESERVATION'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 if fr.reserved_credits>credits_value then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(j.owner_id,fr.reserved_credits-credits_value,'generation_refund',p_job_id,'video-transformation-settlement:'||p_task_id::text,
   'Release unused approved video transformation credits after provider reconciliation',p_evidence) returning id into ledger_id;
 end if;
 insert into executive_visuals.video_generation_cost_ledger(
  job_id,owner_id,project_id,provider,model,provider_task_id,currency,reserved_amount,actual_amount,evidence_reference,idempotency_key
 ) values(p_job_id,j.owner_id,j.project_id,fr.provider,fr.model,p_provider_task_id,fr.currency,fr.reserved_amount,
  amount_value,t.cost_evidence_id,'video-transformation-cost:'||p_task_id::text);
 update executive_visuals.billing_credit_reservations set actual_credits=credits_value,state='settled',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=amount_value,
  actual_credits=credits_value,state='settled',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_POLICY_MISSING'; end if;
 if bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  spent_amount=spent_amount+amount_value,updated_at=clock_timestamp() where id=bp.id;
 insert into executive_visuals.video_transformation_customer_settlements(task_id,job_id,owner_id,credit_ledger_id,actual_credits,evidence)
 values(p_task_id,p_job_id,j.owner_id,ledger_id,credits_value,p_evidence) returning id into receipt_value;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 return query select receipt_value,ledger_id,balance_value,credits_value,false;
end $$;

create or replace function executive_visuals.release_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_evidence jsonb
) returns table(receipt_id uuid,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or p_evidence->>'evidenceType' not in ('verified_no_submission','verified_no_charge_cancellation')
  or coalesce(p_evidence->>'evidenceId','')='' or coalesce(p_evidence->>'evidenceReference','')='' then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state not in ('failed','cancelled') then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RELEASABLE'; end if;
 if (p_evidence->>'evidenceType'='verified_no_submission' and t.provider_task_id is not null)
  or (p_evidence->>'evidenceType'='verified_no_charge_cancellation' and
   (t.provider_task_id is null or p_evidence->>'providerTaskId'<>t.provider_task_id)) then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if fr.id is null or cr.id is null then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 if fr.state='released' then
  if fr.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_CONFLICT'; end if;
  return query select fr.id,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_RESERVATION_NOT_RELEASABLE'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(j.owner_id,fr.reserved_credits,'generation_refund',p_job_id,'transformation-credit-release:'||p_task_id::text,
  'Release reserved transformation credits after verified no-charge evidence',p_evidence);
 update executive_visuals.billing_credit_reservations set actual_credits=0,state='released',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=0,actual_credits=0,
  state='released',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null or bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  updated_at=clock_timestamp() where id=bp.id;
 return query select fr.id,false;
end $$;

create or replace function executive_visuals.get_video_transformation_financial_readiness_v1()
returns table(policy_ready boolean,reservation_ready boolean,settlement_ready boolean,release_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.video_transformation_credit_policies') is not null,
  to_regclass('executive_visuals.video_transformation_financial_reservations') is not null
   and to_regclass('executive_visuals.billing_credit_reservations') is not null,
  to_regprocedure('executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid)') is not null
   and to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb)') is not null,
  to_regprocedure('executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb)') is not null;
$$;

revoke all on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) from public;
revoke all on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) from public;
revoke all on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) from public;
revoke all on function executive_visuals.get_video_transformation_financial_readiness_v1() from public;
grant execute on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) to executive_visuals_api_login;
grant execute on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_financial_readiness_v1() to executive_visuals_api_login,executive_visuals_worker_login;

commit;
 or p_evidence is null or jsonb_typeof(p_evidence) is distinct from 'object'
  or octet_length(p_evidence::text)>8000 then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state<>'succeeded' or t.provider_task_id<>p_provider_task_id
  or t.actual_cost_micros<>p_actual_cost_micros or t.currency<>p_currency
  or t.cost_evidence_id is distinct from p_evidence->>'evidenceReference'
  or t.provider is distinct from p_evidence->>'provider' or t.model is distinct from p_evidence->>'model'
  or p_evidence->>'providerTaskId' is distinct from t.provider_task_id
  or p_evidence->>'evidenceType' is distinct from 'provider_usage_reconciliation' then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id and owner_id=j.owner_id for update;
 if fr.id is null or cr.id is null or fr.state not in ('reserved','settled') or cr.reserved_credits<>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 select * into prior from executive_visuals.video_transformation_customer_settlements where task_id=p_task_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.actual_credits is null
   or prior.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.credit_ledger_id,balance_value,prior.actual_credits,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_NOT_ACTIVE'; end if;
 amount_value:=p_actual_cost_micros::numeric/1000000;
 credits_value:=ceil((p_actual_cost_micros::numeric/1000000)*fr.credits_per_usd)::bigint;
 if amount_value>fr.reserved_amount or credits_value>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_ACTUAL_COST_EXCEEDS_RESERVATION'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 if fr.reserved_credits>credits_value then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(j.owner_id,fr.reserved_credits-credits_value,'generation_refund',p_job_id,'video-transformation-settlement:'||p_task_id::text,
   'Release unused approved video transformation credits after provider reconciliation',p_evidence) returning id into ledger_id;
 end if;
 insert into executive_visuals.video_generation_cost_ledger(
  job_id,owner_id,project_id,provider,model,provider_task_id,currency,reserved_amount,actual_amount,evidence_reference,idempotency_key
 ) values(p_job_id,j.owner_id,j.project_id,fr.provider,fr.model,p_provider_task_id,fr.currency,fr.reserved_amount,
  amount_value,t.cost_evidence_id,'video-transformation-cost:'||p_task_id::text);
 update executive_visuals.billing_credit_reservations set actual_credits=credits_value,state='settled',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=amount_value,
  actual_credits=credits_value,state='settled',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_POLICY_MISSING'; end if;
 if bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  spent_amount=spent_amount+amount_value,updated_at=clock_timestamp() where id=bp.id;
 insert into executive_visuals.video_transformation_customer_settlements(task_id,job_id,owner_id,credit_ledger_id,actual_credits,evidence)
 values(p_task_id,p_job_id,j.owner_id,ledger_id,credits_value,p_evidence) returning id into receipt_value;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 return query select receipt_value,ledger_id,balance_value,credits_value,false;
end $$;

create or replace function executive_visuals.release_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_evidence jsonb
) returns table(receipt_id uuid,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or p_evidence->>'evidenceType' not in ('verified_no_submission','verified_no_charge_cancellation')
  or coalesce(p_evidence->>'provider','')=''
  or coalesce(p_evidence->>'evidenceId','')='' or coalesce(p_evidence->>'evidenceReference','')='' then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state not in ('failed','cancelled') then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RELEASABLE'; end if;
 if p_evidence->>'provider' is distinct from (select provider from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id)
  or (p_evidence->>'evidenceType'='verified_no_submission' and t.provider_task_id is not null)
  or (p_evidence->>'evidenceType'='verified_no_charge_cancellation' and
   (t.provider_task_id is null or p_evidence->>'providerTaskId' is distinct from t.provider_task_id)) then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if fr.id is null or cr.id is null then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 if fr.state='released' then
  if fr.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_CONFLICT'; end if;
  return query select fr.id,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_RESERVATION_NOT_RELEASABLE'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(j.owner_id,fr.reserved_credits,'generation_refund',p_job_id,'transformation-credit-release:'||p_task_id::text,
  'Release reserved transformation credits after verified no-charge evidence',p_evidence);
 update executive_visuals.billing_credit_reservations set actual_credits=0,state='released',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=0,actual_credits=0,
  state='released',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null or bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  updated_at=clock_timestamp() where id=bp.id;
 return query select fr.id,false;
end $$;

create or replace function executive_visuals.get_video_transformation_financial_readiness_v1()
returns table(policy_ready boolean,reservation_ready boolean,settlement_ready boolean,release_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.video_transformation_credit_policies') is not null,
  to_regclass('executive_visuals.video_transformation_financial_reservations') is not null
   and to_regclass('executive_visuals.billing_credit_reservations') is not null,
  to_regprocedure('executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid)') is not null
   and to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb)') is not null,
  to_regprocedure('executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb)') is not null;
$$;

revoke all on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) from public;
revoke all on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) from public;
revoke all on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) from public;
revoke all on function executive_visuals.get_video_transformation_financial_readiness_v1() from public;
grant execute on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) to executive_visuals_api_login;
grant execute on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_financial_readiness_v1() to executive_visuals_api_login,executive_visuals_worker_login;

commit;
 or p_credits_per_usd is null or p_credits_per_usd<=0 or p_credits_per_usd>1000000
  or p_max_customer_credits_per_job is null or p_max_customer_credits_per_job not between 1 and 100000000
  or p_enabled is null then raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_INVALID'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text||':'||p_project_id::text||':'||p_adapter_id,0));
 select * into prior from executive_visuals.video_transformation_credit_policies
  where owner_id=p_owner_id and project_id=p_project_id and adapter_id=p_adapter_id for update;
 if found and (prior.provider<>p_provider or prior.model<>p_model or prior.currency<>p_currency)
  and exists(select 1 from executive_visuals.video_transformation_financial_reservations
   where owner_id=p_owner_id and project_id=p_project_id and adapter_id=p_adapter_id and state='reserved') then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_SCOPE_LOCKED';
 end if;
 insert into executive_visuals.video_transformation_credit_policies(
  owner_id,project_id,adapter_id,provider,model,currency,credits_per_usd,max_customer_credits_per_job,enabled
 ) values(p_owner_id,p_project_id,p_adapter_id,p_provider,p_model,p_currency,p_credits_per_usd,p_max_customer_credits_per_job,p_enabled)
 on conflict(owner_id,project_id,adapter_id) do update set
  provider=excluded.provider,model=excluded.model,currency=excluded.currency,
  credits_per_usd=excluded.credits_per_usd,max_customer_credits_per_job=excluded.max_customer_credits_per_job,
  enabled=excluded.enabled,updated_at=clock_timestamp();
 return true;
end $$;

create or replace function executive_visuals.reserve_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid
) returns table(reservation_id uuid,reserved_credits bigint,available_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 p executive_visuals.video_transformation_plans%rowtype; cp executive_visuals.video_transformation_credit_policies%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype; prior executive_visuals.video_transformation_financial_reservations%rowtype;
 cr executive_visuals.billing_credit_reservations%rowtype; amount_value numeric(14,6); credits_value bigint;
 balance_value bigint; new_id uuid;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_TASK_SCOPE_INVALID'; end if;
 select * into prior from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.project_id<>j.project_id
   or cr.id is null or cr.owner_id<>j.owner_id or cr.reserved_credits<>prior.reserved_credits then
   raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.reserved_credits,balance_value,true; return;
 end if;
 if t.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RESERVABLE'; end if;
 select * into p from executive_visuals.video_transformation_plans where id=t.plan_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or p.approval_id is null or p.approved_budget_micros is null or p.approved_budget_micros<=0
  or p.adapter_id<>t.adapter_id then raise exception 'VIDEO_TRANSFORMATION_PLAN_APPROVAL_INVALID'; end if;
 select * into cp from executive_visuals.video_transformation_credit_policies
  where owner_id=j.owner_id and project_id=j.project_id and adapter_id=p.adapter_id for update;
 if not found or not cp.enabled or cp.currency<>p.currency then raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_DISABLED_OR_MISSING'; end if;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id
   and provider=cp.provider and model=cp.model for update;
 if not found or not bp.enabled or bp.currency<>p.currency then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_DISABLED_OR_MISSING'; end if;
 amount_value:=p.approved_budget_micros::numeric/1000000;
 credits_value:=ceil((p.approved_budget_micros::numeric/1000000)*cp.credits_per_usd)::bigint;
 if amount_value>bp.max_per_job_amount or bp.reserved_amount+bp.spent_amount+amount_value>bp.spend_limit_amount
  or credits_value<1 or credits_value>cp.max_customer_credits_per_job then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LIMIT_EXCEEDED'; end if;
 if bp.rolling_24h_request_limit>0 and
  (select count(*) from executive_visuals.video_generation_usage_reservations u
   where u.owner_id=j.owner_id and u.provider=cp.provider and u.model=cp.model
    and u.created_at>clock_timestamp()-interval '24 hours')>=bp.rolling_24h_request_limit then
  raise exception 'VIDEO_TRANSFORMATION_PROVIDER_REQUEST_LIMIT'; end if;
 insert into executive_visuals.billing_credit_accounts(owner_id) values(j.owner_id) on conflict(owner_id) do nothing;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 if balance_value<credits_value then raise exception 'BILLING_INSUFFICIENT_CREDITS'; end if;
 if exists(select 1 from executive_visuals.billing_credit_reservations where job_id=p_job_id) then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_CONFLICT'; end if;
 insert into executive_visuals.video_transformation_financial_reservations(
  task_id,job_id,owner_id,project_id,adapter_id,provider,model,currency,reserved_amount,reserved_credits,credits_per_usd,idempotency_key
 ) values(p_task_id,p_job_id,j.owner_id,j.project_id,p.adapter_id,cp.provider,cp.model,p.currency,amount_value,credits_value,cp.credits_per_usd,
  'video-transformation:'||p_task_id::text) returning id into new_id;
 insert into executive_visuals.billing_credit_reservations(owner_id,job_id,idempotency_key,reserved_credits)
 values(j.owner_id,p_job_id,'video-transformation:'||p_task_id::text,credits_value);
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description)
 values(j.owner_id,-credits_value,'generation_reserve',p_job_id,'transformation-credit-reserve:'||p_task_id::text,
  'Approved video transformation customer-credit reservation');
 insert into executive_visuals.video_generation_usage_reservations(job_id,owner_id,provider,model,capability)
 values(p_job_id,j.owner_id,cp.provider,cp.model,'video.transform');
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount+amount_value,updated_at=clock_timestamp()
  where id=bp.id;
 return query select new_id,credits_value,balance_value-credits_value,false;
end $$;

create or replace function executive_visuals.settle_video_transformation_customer_credits_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_provider_task_id text,
 p_actual_cost_micros bigint,p_currency text,p_evidence jsonb
) returns table(receipt_id uuid,credit_ledger_id uuid,balance bigint,actual_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
 prior executive_visuals.video_transformation_customer_settlements%rowtype;
 amount_value numeric(14,6); credits_value bigint; balance_value bigint; ledger_id uuid; receipt_value uuid;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_provider_task_id is null or char_length(btrim(p_provider_task_id)) not between 1 and 256
  or p_actual_cost_micros is null or p_actual_cost_micros<0 or p_actual_cost_micros>100000000000
  or p_currency !~ '^[A-Z]{3}$' or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or octet_length(p_evidence::text)>8000 then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state<>'succeeded' or t.provider_task_id<>p_provider_task_id
  or t.actual_cost_micros<>p_actual_cost_micros or t.currency<>p_currency
  or t.cost_evidence_id<>p_evidence->>'evidenceReference'
  or t.provider<>p_evidence->>'provider' or t.model<>p_evidence->>'model'
  or p_evidence->>'providerTaskId'<>t.provider_task_id
  or p_evidence->>'evidenceType'<>'provider_usage_reconciliation' then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id and owner_id=j.owner_id for update;
 if fr.id is null or cr.id is null or fr.state not in ('reserved','settled') or cr.reserved_credits<>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 select * into prior from executive_visuals.video_transformation_customer_settlements where task_id=p_task_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.actual_credits is null
   or prior.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.credit_ledger_id,balance_value,prior.actual_credits,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_NOT_ACTIVE'; end if;
 amount_value:=p_actual_cost_micros::numeric/1000000;
 credits_value:=ceil((p_actual_cost_micros::numeric/1000000)*fr.credits_per_usd)::bigint;
 if amount_value>fr.reserved_amount or credits_value>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_ACTUAL_COST_EXCEEDS_RESERVATION'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 if fr.reserved_credits>credits_value then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(j.owner_id,fr.reserved_credits-credits_value,'generation_refund',p_job_id,'video-transformation-settlement:'||p_task_id::text,
   'Release unused approved video transformation credits after provider reconciliation',p_evidence) returning id into ledger_id;
 end if;
 insert into executive_visuals.video_generation_cost_ledger(
  job_id,owner_id,project_id,provider,model,provider_task_id,currency,reserved_amount,actual_amount,evidence_reference,idempotency_key
 ) values(p_job_id,j.owner_id,j.project_id,fr.provider,fr.model,p_provider_task_id,fr.currency,fr.reserved_amount,
  amount_value,t.cost_evidence_id,'video-transformation-cost:'||p_task_id::text);
 update executive_visuals.billing_credit_reservations set actual_credits=credits_value,state='settled',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=amount_value,
  actual_credits=credits_value,state='settled',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_POLICY_MISSING'; end if;
 if bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  spent_amount=spent_amount+amount_value,updated_at=clock_timestamp() where id=bp.id;
 insert into executive_visuals.video_transformation_customer_settlements(task_id,job_id,owner_id,credit_ledger_id,actual_credits,evidence)
 values(p_task_id,p_job_id,j.owner_id,ledger_id,credits_value,p_evidence) returning id into receipt_value;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 return query select receipt_value,ledger_id,balance_value,credits_value,false;
end $$;

create or replace function executive_visuals.release_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_evidence jsonb
) returns table(receipt_id uuid,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or p_evidence->>'evidenceType' not in ('verified_no_submission','verified_no_charge_cancellation')
  or coalesce(p_evidence->>'evidenceId','')='' or coalesce(p_evidence->>'evidenceReference','')='' then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state not in ('failed','cancelled') then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RELEASABLE'; end if;
 if (p_evidence->>'evidenceType'='verified_no_submission' and t.provider_task_id is not null)
  or (p_evidence->>'evidenceType'='verified_no_charge_cancellation' and
   (t.provider_task_id is null or p_evidence->>'providerTaskId'<>t.provider_task_id)) then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if fr.id is null or cr.id is null then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 if fr.state='released' then
  if fr.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_CONFLICT'; end if;
  return query select fr.id,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_RESERVATION_NOT_RELEASABLE'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(j.owner_id,fr.reserved_credits,'generation_refund',p_job_id,'transformation-credit-release:'||p_task_id::text,
  'Release reserved transformation credits after verified no-charge evidence',p_evidence);
 update executive_visuals.billing_credit_reservations set actual_credits=0,state='released',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=0,actual_credits=0,
  state='released',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null or bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  updated_at=clock_timestamp() where id=bp.id;
 return query select fr.id,false;
end $$;

create or replace function executive_visuals.get_video_transformation_financial_readiness_v1()
returns table(policy_ready boolean,reservation_ready boolean,settlement_ready boolean,release_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.video_transformation_credit_policies') is not null,
  to_regclass('executive_visuals.video_transformation_financial_reservations') is not null
   and to_regclass('executive_visuals.billing_credit_reservations') is not null,
  to_regprocedure('executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid)') is not null
   and to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb)') is not null,
  to_regprocedure('executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb)') is not null;
$$;

revoke all on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) from public;
revoke all on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) from public;
revoke all on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) from public;
revoke all on function executive_visuals.get_video_transformation_financial_readiness_v1() from public;
grant execute on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) to executive_visuals_api_login;
grant execute on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_financial_readiness_v1() to executive_visuals_api_login,executive_visuals_worker_login;

commit;
 or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or octet_length(p_evidence::text)>8000 then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state<>'succeeded' or t.provider_task_id<>p_provider_task_id
  or t.actual_cost_micros<>p_actual_cost_micros or t.currency<>p_currency
  or t.cost_evidence_id<>p_evidence->>'evidenceReference'
  or t.provider<>p_evidence->>'provider' or t.model<>p_evidence->>'model'
  or p_evidence->>'providerTaskId'<>t.provider_task_id
  or p_evidence->>'evidenceType'<>'provider_usage_reconciliation' then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id and owner_id=j.owner_id for update;
 if fr.id is null or cr.id is null or fr.state not in ('reserved','settled') or cr.reserved_credits<>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 select * into prior from executive_visuals.video_transformation_customer_settlements where task_id=p_task_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.actual_credits is null
   or prior.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.credit_ledger_id,balance_value,prior.actual_credits,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_NOT_ACTIVE'; end if;
 amount_value:=p_actual_cost_micros::numeric/1000000;
 credits_value:=ceil((p_actual_cost_micros::numeric/1000000)*fr.credits_per_usd)::bigint;
 if amount_value>fr.reserved_amount or credits_value>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_ACTUAL_COST_EXCEEDS_RESERVATION'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 if fr.reserved_credits>credits_value then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(j.owner_id,fr.reserved_credits-credits_value,'generation_refund',p_job_id,'video-transformation-settlement:'||p_task_id::text,
   'Release unused approved video transformation credits after provider reconciliation',p_evidence) returning id into ledger_id;
 end if;
 insert into executive_visuals.video_generation_cost_ledger(
  job_id,owner_id,project_id,provider,model,provider_task_id,currency,reserved_amount,actual_amount,evidence_reference,idempotency_key
 ) values(p_job_id,j.owner_id,j.project_id,fr.provider,fr.model,p_provider_task_id,fr.currency,fr.reserved_amount,
  amount_value,t.cost_evidence_id,'video-transformation-cost:'||p_task_id::text);
 update executive_visuals.billing_credit_reservations set actual_credits=credits_value,state='settled',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=amount_value,
  actual_credits=credits_value,state='settled',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_POLICY_MISSING'; end if;
 if bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  spent_amount=spent_amount+amount_value,updated_at=clock_timestamp() where id=bp.id;
 insert into executive_visuals.video_transformation_customer_settlements(task_id,job_id,owner_id,credit_ledger_id,actual_credits,evidence)
 values(p_task_id,p_job_id,j.owner_id,ledger_id,credits_value,p_evidence) returning id into receipt_value;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 return query select receipt_value,ledger_id,balance_value,credits_value,false;
end $$;

create or replace function executive_visuals.release_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_evidence jsonb
) returns table(receipt_id uuid,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or p_evidence->>'evidenceType' not in ('verified_no_submission','verified_no_charge_cancellation')
  or coalesce(p_evidence->>'evidenceId','')='' or coalesce(p_evidence->>'evidenceReference','')='' then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state not in ('failed','cancelled') then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RELEASABLE'; end if;
 if (p_evidence->>'evidenceType'='verified_no_submission' and t.provider_task_id is not null)
  or (p_evidence->>'evidenceType'='verified_no_charge_cancellation' and
   (t.provider_task_id is null or p_evidence->>'providerTaskId'<>t.provider_task_id)) then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if fr.id is null or cr.id is null then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 if fr.state='released' then
  if fr.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_CONFLICT'; end if;
  return query select fr.id,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_RESERVATION_NOT_RELEASABLE'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(j.owner_id,fr.reserved_credits,'generation_refund',p_job_id,'transformation-credit-release:'||p_task_id::text,
  'Release reserved transformation credits after verified no-charge evidence',p_evidence);
 update executive_visuals.billing_credit_reservations set actual_credits=0,state='released',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=0,actual_credits=0,
  state='released',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null or bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  updated_at=clock_timestamp() where id=bp.id;
 return query select fr.id,false;
end $$;

create or replace function executive_visuals.get_video_transformation_financial_readiness_v1()
returns table(policy_ready boolean,reservation_ready boolean,settlement_ready boolean,release_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.video_transformation_credit_policies') is not null,
  to_regclass('executive_visuals.video_transformation_financial_reservations') is not null
   and to_regclass('executive_visuals.billing_credit_reservations') is not null,
  to_regprocedure('executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid)') is not null
   and to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb)') is not null,
  to_regprocedure('executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb)') is not null;
$$;

revoke all on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) from public;
revoke all on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) from public;
revoke all on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) from public;
revoke all on function executive_visuals.get_video_transformation_financial_readiness_v1() from public;
grant execute on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) to executive_visuals_api_login;
grant execute on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_financial_readiness_v1() to executive_visuals_api_login,executive_visuals_worker_login;

commit;
 or p_credits_per_usd is null or p_credits_per_usd<=0 or p_credits_per_usd>1000000
  or p_max_customer_credits_per_job is null or p_max_customer_credits_per_job not between 1 and 100000000
  or p_enabled is null then raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_INVALID'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text||':'||p_project_id::text||':'||p_adapter_id,0));
 select * into prior from executive_visuals.video_transformation_credit_policies
  where owner_id=p_owner_id and project_id=p_project_id and adapter_id=p_adapter_id for update;
 if found and (prior.provider<>p_provider or prior.model<>p_model or prior.currency<>p_currency)
  and exists(select 1 from executive_visuals.video_transformation_financial_reservations
   where owner_id=p_owner_id and project_id=p_project_id and adapter_id=p_adapter_id and state='reserved') then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_SCOPE_LOCKED';
 end if;
 insert into executive_visuals.video_transformation_credit_policies(
  owner_id,project_id,adapter_id,provider,model,currency,credits_per_usd,max_customer_credits_per_job,enabled
 ) values(p_owner_id,p_project_id,p_adapter_id,p_provider,p_model,p_currency,p_credits_per_usd,p_max_customer_credits_per_job,p_enabled)
 on conflict(owner_id,project_id,adapter_id) do update set
  provider=excluded.provider,model=excluded.model,currency=excluded.currency,
  credits_per_usd=excluded.credits_per_usd,max_customer_credits_per_job=excluded.max_customer_credits_per_job,
  enabled=excluded.enabled,updated_at=clock_timestamp();
 return true;
end $$;

create or replace function executive_visuals.reserve_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid
) returns table(reservation_id uuid,reserved_credits bigint,available_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 p executive_visuals.video_transformation_plans%rowtype; cp executive_visuals.video_transformation_credit_policies%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype; prior executive_visuals.video_transformation_financial_reservations%rowtype;
 cr executive_visuals.billing_credit_reservations%rowtype; amount_value numeric(14,6); credits_value bigint;
 balance_value bigint; new_id uuid;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_TASK_SCOPE_INVALID'; end if;
 select * into prior from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.project_id<>j.project_id
   or cr.id is null or cr.owner_id<>j.owner_id or cr.reserved_credits<>prior.reserved_credits then
   raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.reserved_credits,balance_value,true; return;
 end if;
 if t.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RESERVABLE'; end if;
 select * into p from executive_visuals.video_transformation_plans where id=t.plan_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or p.approval_id is null or p.approved_budget_micros is null or p.approved_budget_micros<=0
  or p.adapter_id<>t.adapter_id then raise exception 'VIDEO_TRANSFORMATION_PLAN_APPROVAL_INVALID'; end if;
 select * into cp from executive_visuals.video_transformation_credit_policies
  where owner_id=j.owner_id and project_id=j.project_id and adapter_id=p.adapter_id for update;
 if not found or not cp.enabled or cp.currency<>p.currency then raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_DISABLED_OR_MISSING'; end if;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id
   and provider=cp.provider and model=cp.model for update;
 if not found or not bp.enabled or bp.currency<>p.currency then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_DISABLED_OR_MISSING'; end if;
 amount_value:=p.approved_budget_micros::numeric/1000000;
 credits_value:=ceil((p.approved_budget_micros::numeric/1000000)*cp.credits_per_usd)::bigint;
 if amount_value>bp.max_per_job_amount or bp.reserved_amount+bp.spent_amount+amount_value>bp.spend_limit_amount
  or credits_value<1 or credits_value>cp.max_customer_credits_per_job then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LIMIT_EXCEEDED'; end if;
 if bp.rolling_24h_request_limit>0 and
  (select count(*) from executive_visuals.video_generation_usage_reservations u
   where u.owner_id=j.owner_id and u.provider=cp.provider and u.model=cp.model
    and u.created_at>clock_timestamp()-interval '24 hours')>=bp.rolling_24h_request_limit then
  raise exception 'VIDEO_TRANSFORMATION_PROVIDER_REQUEST_LIMIT'; end if;
 insert into executive_visuals.billing_credit_accounts(owner_id) values(j.owner_id) on conflict(owner_id) do nothing;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 if balance_value<credits_value then raise exception 'BILLING_INSUFFICIENT_CREDITS'; end if;
 if exists(select 1 from executive_visuals.billing_credit_reservations where job_id=p_job_id) then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_CONFLICT'; end if;
 insert into executive_visuals.video_transformation_financial_reservations(
  task_id,job_id,owner_id,project_id,adapter_id,provider,model,currency,reserved_amount,reserved_credits,credits_per_usd,idempotency_key
 ) values(p_task_id,p_job_id,j.owner_id,j.project_id,p.adapter_id,cp.provider,cp.model,p.currency,amount_value,credits_value,cp.credits_per_usd,
  'video-transformation:'||p_task_id::text) returning id into new_id;
 insert into executive_visuals.billing_credit_reservations(owner_id,job_id,idempotency_key,reserved_credits)
 values(j.owner_id,p_job_id,'video-transformation:'||p_task_id::text,credits_value);
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description)
 values(j.owner_id,-credits_value,'generation_reserve',p_job_id,'transformation-credit-reserve:'||p_task_id::text,
  'Approved video transformation customer-credit reservation');
 insert into executive_visuals.video_generation_usage_reservations(job_id,owner_id,provider,model,capability)
 values(p_job_id,j.owner_id,cp.provider,cp.model,'video.transform');
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount+amount_value,updated_at=clock_timestamp()
  where id=bp.id;
 return query select new_id,credits_value,balance_value-credits_value,false;
end $$;

create or replace function executive_visuals.settle_video_transformation_customer_credits_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_provider_task_id text,
 p_actual_cost_micros bigint,p_currency text,p_evidence jsonb
) returns table(receipt_id uuid,credit_ledger_id uuid,balance bigint,actual_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
 prior executive_visuals.video_transformation_customer_settlements%rowtype;
 amount_value numeric(14,6); credits_value bigint; balance_value bigint; ledger_id uuid; receipt_value uuid;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_provider_task_id is null or char_length(btrim(p_provider_task_id)) not between 1 and 256
  or p_actual_cost_micros is null or p_actual_cost_micros<0 or p_actual_cost_micros>100000000000
  or p_currency !~ '^[A-Z]{3}$' or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or octet_length(p_evidence::text)>8000 then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state<>'succeeded' or t.provider_task_id<>p_provider_task_id
  or t.actual_cost_micros<>p_actual_cost_micros or t.currency<>p_currency
  or t.cost_evidence_id<>p_evidence->>'evidenceReference'
  or t.provider<>p_evidence->>'provider' or t.model<>p_evidence->>'model'
  or p_evidence->>'providerTaskId'<>t.provider_task_id
  or p_evidence->>'evidenceType'<>'provider_usage_reconciliation' then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id and owner_id=j.owner_id for update;
 if fr.id is null or cr.id is null or fr.state not in ('reserved','settled') or cr.reserved_credits<>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 select * into prior from executive_visuals.video_transformation_customer_settlements where task_id=p_task_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.actual_credits is null
   or prior.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.credit_ledger_id,balance_value,prior.actual_credits,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_NOT_ACTIVE'; end if;
 amount_value:=p_actual_cost_micros::numeric/1000000;
 credits_value:=ceil((p_actual_cost_micros::numeric/1000000)*fr.credits_per_usd)::bigint;
 if amount_value>fr.reserved_amount or credits_value>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_ACTUAL_COST_EXCEEDS_RESERVATION'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 if fr.reserved_credits>credits_value then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(j.owner_id,fr.reserved_credits-credits_value,'generation_refund',p_job_id,'video-transformation-settlement:'||p_task_id::text,
   'Release unused approved video transformation credits after provider reconciliation',p_evidence) returning id into ledger_id;
 end if;
 insert into executive_visuals.video_generation_cost_ledger(
  job_id,owner_id,project_id,provider,model,provider_task_id,currency,reserved_amount,actual_amount,evidence_reference,idempotency_key
 ) values(p_job_id,j.owner_id,j.project_id,fr.provider,fr.model,p_provider_task_id,fr.currency,fr.reserved_amount,
  amount_value,t.cost_evidence_id,'video-transformation-cost:'||p_task_id::text);
 update executive_visuals.billing_credit_reservations set actual_credits=credits_value,state='settled',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=amount_value,
  actual_credits=credits_value,state='settled',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_POLICY_MISSING'; end if;
 if bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  spent_amount=spent_amount+amount_value,updated_at=clock_timestamp() where id=bp.id;
 insert into executive_visuals.video_transformation_customer_settlements(task_id,job_id,owner_id,credit_ledger_id,actual_credits,evidence)
 values(p_task_id,p_job_id,j.owner_id,ledger_id,credits_value,p_evidence) returning id into receipt_value;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 return query select receipt_value,ledger_id,balance_value,credits_value,false;
end $$;

create or replace function executive_visuals.release_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_evidence jsonb
) returns table(receipt_id uuid,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or p_evidence->>'evidenceType' not in ('verified_no_submission','verified_no_charge_cancellation')
  or coalesce(p_evidence->>'evidenceId','')='' or coalesce(p_evidence->>'evidenceReference','')='' then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state not in ('failed','cancelled') then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RELEASABLE'; end if;
 if (p_evidence->>'evidenceType'='verified_no_submission' and t.provider_task_id is not null)
  or (p_evidence->>'evidenceType'='verified_no_charge_cancellation' and
   (t.provider_task_id is null or p_evidence->>'providerTaskId'<>t.provider_task_id)) then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if fr.id is null or cr.id is null then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 if fr.state='released' then
  if fr.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_CONFLICT'; end if;
  return query select fr.id,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_RESERVATION_NOT_RELEASABLE'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(j.owner_id,fr.reserved_credits,'generation_refund',p_job_id,'transformation-credit-release:'||p_task_id::text,
  'Release reserved transformation credits after verified no-charge evidence',p_evidence);
 update executive_visuals.billing_credit_reservations set actual_credits=0,state='released',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=0,actual_credits=0,
  state='released',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null or bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  updated_at=clock_timestamp() where id=bp.id;
 return query select fr.id,false;
end $$;

create or replace function executive_visuals.get_video_transformation_financial_readiness_v1()
returns table(policy_ready boolean,reservation_ready boolean,settlement_ready boolean,release_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.video_transformation_credit_policies') is not null,
  to_regclass('executive_visuals.video_transformation_financial_reservations') is not null
   and to_regclass('executive_visuals.billing_credit_reservations') is not null,
  to_regprocedure('executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid)') is not null
   and to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb)') is not null,
  to_regprocedure('executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb)') is not null;
$$;

revoke all on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) from public;
revoke all on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) from public;
revoke all on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) from public;
revoke all on function executive_visuals.get_video_transformation_financial_readiness_v1() from public;
grant execute on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) to executive_visuals_api_login;
grant execute on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_financial_readiness_v1() to executive_visuals_api_login,executive_visuals_worker_login;

commit;

  or p_credits_per_usd is null or p_credits_per_usd<=0 or p_credits_per_usd>1000000
  or p_max_customer_credits_per_job is null or p_max_customer_credits_per_job not between 1 and 100000000
  or p_enabled is null then raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_INVALID'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text||':'||p_project_id::text||':'||p_adapter_id,0));
 select * into prior from executive_visuals.video_transformation_credit_policies
  where owner_id=p_owner_id and project_id=p_project_id and adapter_id=p_adapter_id for update;
 if found and (prior.provider<>p_provider or prior.model<>p_model or prior.currency<>p_currency)
  and exists(select 1 from executive_visuals.video_transformation_financial_reservations
   where owner_id=p_owner_id and project_id=p_project_id and adapter_id=p_adapter_id and state='reserved') then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_SCOPE_LOCKED';
 end if;
 insert into executive_visuals.video_transformation_credit_policies(
  owner_id,project_id,adapter_id,provider,model,currency,credits_per_usd,max_customer_credits_per_job,enabled
 ) values(p_owner_id,p_project_id,p_adapter_id,p_provider,p_model,p_currency,p_credits_per_usd,p_max_customer_credits_per_job,p_enabled)
 on conflict(owner_id,project_id,adapter_id) do update set
  provider=excluded.provider,model=excluded.model,currency=excluded.currency,
  credits_per_usd=excluded.credits_per_usd,max_customer_credits_per_job=excluded.max_customer_credits_per_job,
  enabled=excluded.enabled,updated_at=clock_timestamp();
 return true;
end $$;

create or replace function executive_visuals.reserve_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid
) returns table(reservation_id uuid,reserved_credits bigint,available_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 p executive_visuals.video_transformation_plans%rowtype; cp executive_visuals.video_transformation_credit_policies%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype; prior executive_visuals.video_transformation_financial_reservations%rowtype;
 cr executive_visuals.billing_credit_reservations%rowtype; amount_value numeric(14,6); credits_value bigint;
 balance_value bigint; new_id uuid;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_TASK_SCOPE_INVALID'; end if;
 select * into prior from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.project_id<>j.project_id
   or cr.id is null or cr.owner_id<>j.owner_id or cr.reserved_credits<>prior.reserved_credits then
   raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.reserved_credits,balance_value,true; return;
 end if;
 if t.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RESERVABLE'; end if;
 select * into p from executive_visuals.video_transformation_plans where id=t.plan_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or p.approval_id is null or p.approved_budget_micros is null or p.approved_budget_micros<=0
  or p.adapter_id<>t.adapter_id then raise exception 'VIDEO_TRANSFORMATION_PLAN_APPROVAL_INVALID'; end if;
 select * into cp from executive_visuals.video_transformation_credit_policies
  where owner_id=j.owner_id and project_id=j.project_id and adapter_id=p.adapter_id for update;
 if not found or not cp.enabled or cp.currency<>p.currency then raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_DISABLED_OR_MISSING'; end if;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id
   and provider=cp.provider and model=cp.model for update;
 if not found or not bp.enabled or bp.currency<>p.currency then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_DISABLED_OR_MISSING'; end if;
 amount_value:=p.approved_budget_micros::numeric/1000000;
 credits_value:=ceil((p.approved_budget_micros::numeric/1000000)*cp.credits_per_usd)::bigint;
 if amount_value>bp.max_per_job_amount or bp.reserved_amount+bp.spent_amount+amount_value>bp.spend_limit_amount
  or credits_value<1 or credits_value>cp.max_customer_credits_per_job then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LIMIT_EXCEEDED'; end if;
 if bp.rolling_24h_request_limit>0 and
  (select count(*) from executive_visuals.video_generation_usage_reservations u
   where u.owner_id=j.owner_id and u.provider=cp.provider and u.model=cp.model
    and u.created_at>clock_timestamp()-interval '24 hours')>=bp.rolling_24h_request_limit then
  raise exception 'VIDEO_TRANSFORMATION_PROVIDER_REQUEST_LIMIT'; end if;
 insert into executive_visuals.billing_credit_accounts(owner_id) values(j.owner_id) on conflict(owner_id) do nothing;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 if balance_value<credits_value then raise exception 'BILLING_INSUFFICIENT_CREDITS'; end if;
 if exists(select 1 from executive_visuals.billing_credit_reservations where job_id=p_job_id) then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_CONFLICT'; end if;
 insert into executive_visuals.video_transformation_financial_reservations(
  task_id,job_id,owner_id,project_id,adapter_id,provider,model,currency,reserved_amount,reserved_credits,credits_per_usd,idempotency_key
 ) values(p_task_id,p_job_id,j.owner_id,j.project_id,p.adapter_id,cp.provider,cp.model,p.currency,amount_value,credits_value,cp.credits_per_usd,
  'video-transformation:'||p_task_id::text) returning id into new_id;
 insert into executive_visuals.billing_credit_reservations(owner_id,job_id,idempotency_key,reserved_credits)
 values(j.owner_id,p_job_id,'video-transformation:'||p_task_id::text,credits_value);
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description)
 values(j.owner_id,-credits_value,'generation_reserve',p_job_id,'transformation-credit-reserve:'||p_task_id::text,
  'Approved video transformation customer-credit reservation');
 insert into executive_visuals.video_generation_usage_reservations(job_id,owner_id,provider,model,capability)
 values(p_job_id,j.owner_id,cp.provider,cp.model,'video.transform');
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount+amount_value,updated_at=clock_timestamp()
  where id=bp.id;
 return query select new_id,credits_value,balance_value-credits_value,false;
end $$;

create or replace function executive_visuals.settle_video_transformation_customer_credits_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_provider_task_id text,
 p_actual_cost_micros bigint,p_currency text,p_evidence jsonb
) returns table(receipt_id uuid,credit_ledger_id uuid,balance bigint,actual_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
 prior executive_visuals.video_transformation_customer_settlements%rowtype;
 amount_value numeric(14,6); credits_value bigint; balance_value bigint; ledger_id uuid; receipt_value uuid;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_provider_task_id is null or char_length(btrim(p_provider_task_id)) not between 1 and 256
  or p_actual_cost_micros is null or p_actual_cost_micros<0 or p_actual_cost_micros>100000000000
  or p_currency is null or p_currency !~ '^[A-Z]{3} or jsonb_typeof(p_evidence)<>'object'
  or octet_length(p_evidence::text)>8000 then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state<>'succeeded' or t.provider_task_id<>p_provider_task_id
  or t.actual_cost_micros<>p_actual_cost_micros or t.currency<>p_currency
  or t.cost_evidence_id is distinct from p_evidence->>'evidenceReference'
  or t.provider is distinct from p_evidence->>'provider' or t.model is distinct from p_evidence->>'model'
  or p_evidence->>'providerTaskId' is distinct from t.provider_task_id
  or p_evidence->>'evidenceType' is distinct from 'provider_usage_reconciliation' then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id and owner_id=j.owner_id for update;
 if fr.id is null or cr.id is null or fr.state not in ('reserved','settled') or cr.reserved_credits<>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 select * into prior from executive_visuals.video_transformation_customer_settlements where task_id=p_task_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.actual_credits is null
   or prior.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.credit_ledger_id,balance_value,prior.actual_credits,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_NOT_ACTIVE'; end if;
 amount_value:=p_actual_cost_micros::numeric/1000000;
 credits_value:=ceil((p_actual_cost_micros::numeric/1000000)*fr.credits_per_usd)::bigint;
 if amount_value>fr.reserved_amount or credits_value>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_ACTUAL_COST_EXCEEDS_RESERVATION'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 if fr.reserved_credits>credits_value then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(j.owner_id,fr.reserved_credits-credits_value,'generation_refund',p_job_id,'video-transformation-settlement:'||p_task_id::text,
   'Release unused approved video transformation credits after provider reconciliation',p_evidence) returning id into ledger_id;
 end if;
 insert into executive_visuals.video_generation_cost_ledger(
  job_id,owner_id,project_id,provider,model,provider_task_id,currency,reserved_amount,actual_amount,evidence_reference,idempotency_key
 ) values(p_job_id,j.owner_id,j.project_id,fr.provider,fr.model,p_provider_task_id,fr.currency,fr.reserved_amount,
  amount_value,t.cost_evidence_id,'video-transformation-cost:'||p_task_id::text);
 update executive_visuals.billing_credit_reservations set actual_credits=credits_value,state='settled',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=amount_value,
  actual_credits=credits_value,state='settled',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_POLICY_MISSING'; end if;
 if bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  spent_amount=spent_amount+amount_value,updated_at=clock_timestamp() where id=bp.id;
 insert into executive_visuals.video_transformation_customer_settlements(task_id,job_id,owner_id,credit_ledger_id,actual_credits,evidence)
 values(p_task_id,p_job_id,j.owner_id,ledger_id,credits_value,p_evidence) returning id into receipt_value;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 return query select receipt_value,ledger_id,balance_value,credits_value,false;
end $$;

create or replace function executive_visuals.release_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_evidence jsonb
) returns table(receipt_id uuid,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or p_evidence->>'evidenceType' not in ('verified_no_submission','verified_no_charge_cancellation')
  or coalesce(p_evidence->>'provider','')=''
  or coalesce(p_evidence->>'evidenceId','')='' or coalesce(p_evidence->>'evidenceReference','')='' then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state not in ('failed','cancelled') then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RELEASABLE'; end if;
 if p_evidence->>'provider' is distinct from (select provider from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id)
  or (p_evidence->>'evidenceType'='verified_no_submission' and t.provider_task_id is not null)
  or (p_evidence->>'evidenceType'='verified_no_charge_cancellation' and
   (t.provider_task_id is null or p_evidence->>'providerTaskId' is distinct from t.provider_task_id)) then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if fr.id is null or cr.id is null then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 if fr.state='released' then
  if fr.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_CONFLICT'; end if;
  return query select fr.id,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_RESERVATION_NOT_RELEASABLE'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(j.owner_id,fr.reserved_credits,'generation_refund',p_job_id,'transformation-credit-release:'||p_task_id::text,
  'Release reserved transformation credits after verified no-charge evidence',p_evidence);
 update executive_visuals.billing_credit_reservations set actual_credits=0,state='released',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=0,actual_credits=0,
  state='released',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null or bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  updated_at=clock_timestamp() where id=bp.id;
 return query select fr.id,false;
end $$;

create or replace function executive_visuals.get_video_transformation_financial_readiness_v1()
returns table(policy_ready boolean,reservation_ready boolean,settlement_ready boolean,release_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.video_transformation_credit_policies') is not null,
  to_regclass('executive_visuals.video_transformation_financial_reservations') is not null
   and to_regclass('executive_visuals.billing_credit_reservations') is not null,
  to_regprocedure('executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid)') is not null
   and to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb)') is not null,
  to_regprocedure('executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb)') is not null;
$$;

revoke all on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) from public;
revoke all on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) from public;
revoke all on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) from public;
revoke all on function executive_visuals.get_video_transformation_financial_readiness_v1() from public;
grant execute on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) to executive_visuals_api_login;
grant execute on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_financial_readiness_v1() to executive_visuals_api_login,executive_visuals_worker_login;

commit;
 or p_credits_per_usd is null or p_credits_per_usd<=0 or p_credits_per_usd>1000000
  or p_max_customer_credits_per_job is null or p_max_customer_credits_per_job not between 1 and 100000000
  or p_enabled is null then raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_INVALID'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text||':'||p_project_id::text||':'||p_adapter_id,0));
 select * into prior from executive_visuals.video_transformation_credit_policies
  where owner_id=p_owner_id and project_id=p_project_id and adapter_id=p_adapter_id for update;
 if found and (prior.provider<>p_provider or prior.model<>p_model or prior.currency<>p_currency)
  and exists(select 1 from executive_visuals.video_transformation_financial_reservations
   where owner_id=p_owner_id and project_id=p_project_id and adapter_id=p_adapter_id and state='reserved') then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_SCOPE_LOCKED';
 end if;
 insert into executive_visuals.video_transformation_credit_policies(
  owner_id,project_id,adapter_id,provider,model,currency,credits_per_usd,max_customer_credits_per_job,enabled
 ) values(p_owner_id,p_project_id,p_adapter_id,p_provider,p_model,p_currency,p_credits_per_usd,p_max_customer_credits_per_job,p_enabled)
 on conflict(owner_id,project_id,adapter_id) do update set
  provider=excluded.provider,model=excluded.model,currency=excluded.currency,
  credits_per_usd=excluded.credits_per_usd,max_customer_credits_per_job=excluded.max_customer_credits_per_job,
  enabled=excluded.enabled,updated_at=clock_timestamp();
 return true;
end $$;

create or replace function executive_visuals.reserve_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid
) returns table(reservation_id uuid,reserved_credits bigint,available_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 p executive_visuals.video_transformation_plans%rowtype; cp executive_visuals.video_transformation_credit_policies%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype; prior executive_visuals.video_transformation_financial_reservations%rowtype;
 cr executive_visuals.billing_credit_reservations%rowtype; amount_value numeric(14,6); credits_value bigint;
 balance_value bigint; new_id uuid;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_TASK_SCOPE_INVALID'; end if;
 select * into prior from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.project_id<>j.project_id
   or cr.id is null or cr.owner_id<>j.owner_id or cr.reserved_credits<>prior.reserved_credits then
   raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.reserved_credits,balance_value,true; return;
 end if;
 if t.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RESERVABLE'; end if;
 select * into p from executive_visuals.video_transformation_plans where id=t.plan_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or p.approval_id is null or p.approved_budget_micros is null or p.approved_budget_micros<=0
  or p.adapter_id<>t.adapter_id then raise exception 'VIDEO_TRANSFORMATION_PLAN_APPROVAL_INVALID'; end if;
 select * into cp from executive_visuals.video_transformation_credit_policies
  where owner_id=j.owner_id and project_id=j.project_id and adapter_id=p.adapter_id for update;
 if not found or not cp.enabled or cp.currency<>p.currency then raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_DISABLED_OR_MISSING'; end if;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id
   and provider=cp.provider and model=cp.model for update;
 if not found or not bp.enabled or bp.currency<>p.currency then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_DISABLED_OR_MISSING'; end if;
 amount_value:=p.approved_budget_micros::numeric/1000000;
 credits_value:=ceil((p.approved_budget_micros::numeric/1000000)*cp.credits_per_usd)::bigint;
 if amount_value>bp.max_per_job_amount or bp.reserved_amount+bp.spent_amount+amount_value>bp.spend_limit_amount
  or credits_value<1 or credits_value>cp.max_customer_credits_per_job then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LIMIT_EXCEEDED'; end if;
 if bp.rolling_24h_request_limit>0 and
  (select count(*) from executive_visuals.video_generation_usage_reservations u
   where u.owner_id=j.owner_id and u.provider=cp.provider and u.model=cp.model
    and u.created_at>clock_timestamp()-interval '24 hours')>=bp.rolling_24h_request_limit then
  raise exception 'VIDEO_TRANSFORMATION_PROVIDER_REQUEST_LIMIT'; end if;
 insert into executive_visuals.billing_credit_accounts(owner_id) values(j.owner_id) on conflict(owner_id) do nothing;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 if balance_value<credits_value then raise exception 'BILLING_INSUFFICIENT_CREDITS'; end if;
 if exists(select 1 from executive_visuals.billing_credit_reservations where job_id=p_job_id) then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_CONFLICT'; end if;
 insert into executive_visuals.video_transformation_financial_reservations(
  task_id,job_id,owner_id,project_id,adapter_id,provider,model,currency,reserved_amount,reserved_credits,credits_per_usd,idempotency_key
 ) values(p_task_id,p_job_id,j.owner_id,j.project_id,p.adapter_id,cp.provider,cp.model,p.currency,amount_value,credits_value,cp.credits_per_usd,
  'video-transformation:'||p_task_id::text) returning id into new_id;
 insert into executive_visuals.billing_credit_reservations(owner_id,job_id,idempotency_key,reserved_credits)
 values(j.owner_id,p_job_id,'video-transformation:'||p_task_id::text,credits_value);
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description)
 values(j.owner_id,-credits_value,'generation_reserve',p_job_id,'transformation-credit-reserve:'||p_task_id::text,
  'Approved video transformation customer-credit reservation');
 insert into executive_visuals.video_generation_usage_reservations(job_id,owner_id,provider,model,capability)
 values(p_job_id,j.owner_id,cp.provider,cp.model,'video.transform');
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount+amount_value,updated_at=clock_timestamp()
  where id=bp.id;
 return query select new_id,credits_value,balance_value-credits_value,false;
end $$;

create or replace function executive_visuals.settle_video_transformation_customer_credits_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_provider_task_id text,
 p_actual_cost_micros bigint,p_currency text,p_evidence jsonb
) returns table(receipt_id uuid,credit_ledger_id uuid,balance bigint,actual_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
 prior executive_visuals.video_transformation_customer_settlements%rowtype;
 amount_value numeric(14,6); credits_value bigint; balance_value bigint; ledger_id uuid; receipt_value uuid;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_provider_task_id is null or char_length(btrim(p_provider_task_id)) not between 1 and 256
  or p_actual_cost_micros is null or p_actual_cost_micros<0 or p_actual_cost_micros>100000000000
  or p_currency !~ '^[A-Z]{3}$' or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or octet_length(p_evidence::text)>8000 then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state<>'succeeded' or t.provider_task_id<>p_provider_task_id
  or t.actual_cost_micros<>p_actual_cost_micros or t.currency<>p_currency
  or t.cost_evidence_id<>p_evidence->>'evidenceReference'
  or t.provider<>p_evidence->>'provider' or t.model<>p_evidence->>'model'
  or p_evidence->>'providerTaskId'<>t.provider_task_id
  or p_evidence->>'evidenceType'<>'provider_usage_reconciliation' then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id and owner_id=j.owner_id for update;
 if fr.id is null or cr.id is null or fr.state not in ('reserved','settled') or cr.reserved_credits<>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 select * into prior from executive_visuals.video_transformation_customer_settlements where task_id=p_task_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.actual_credits is null
   or prior.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.credit_ledger_id,balance_value,prior.actual_credits,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_NOT_ACTIVE'; end if;
 amount_value:=p_actual_cost_micros::numeric/1000000;
 credits_value:=ceil((p_actual_cost_micros::numeric/1000000)*fr.credits_per_usd)::bigint;
 if amount_value>fr.reserved_amount or credits_value>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_ACTUAL_COST_EXCEEDS_RESERVATION'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 if fr.reserved_credits>credits_value then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(j.owner_id,fr.reserved_credits-credits_value,'generation_refund',p_job_id,'video-transformation-settlement:'||p_task_id::text,
   'Release unused approved video transformation credits after provider reconciliation',p_evidence) returning id into ledger_id;
 end if;
 insert into executive_visuals.video_generation_cost_ledger(
  job_id,owner_id,project_id,provider,model,provider_task_id,currency,reserved_amount,actual_amount,evidence_reference,idempotency_key
 ) values(p_job_id,j.owner_id,j.project_id,fr.provider,fr.model,p_provider_task_id,fr.currency,fr.reserved_amount,
  amount_value,t.cost_evidence_id,'video-transformation-cost:'||p_task_id::text);
 update executive_visuals.billing_credit_reservations set actual_credits=credits_value,state='settled',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=amount_value,
  actual_credits=credits_value,state='settled',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_POLICY_MISSING'; end if;
 if bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  spent_amount=spent_amount+amount_value,updated_at=clock_timestamp() where id=bp.id;
 insert into executive_visuals.video_transformation_customer_settlements(task_id,job_id,owner_id,credit_ledger_id,actual_credits,evidence)
 values(p_task_id,p_job_id,j.owner_id,ledger_id,credits_value,p_evidence) returning id into receipt_value;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 return query select receipt_value,ledger_id,balance_value,credits_value,false;
end $$;

create or replace function executive_visuals.release_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_evidence jsonb
) returns table(receipt_id uuid,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or p_evidence->>'evidenceType' not in ('verified_no_submission','verified_no_charge_cancellation')
  or coalesce(p_evidence->>'evidenceId','')='' or coalesce(p_evidence->>'evidenceReference','')='' then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state not in ('failed','cancelled') then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RELEASABLE'; end if;
 if (p_evidence->>'evidenceType'='verified_no_submission' and t.provider_task_id is not null)
  or (p_evidence->>'evidenceType'='verified_no_charge_cancellation' and
   (t.provider_task_id is null or p_evidence->>'providerTaskId'<>t.provider_task_id)) then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if fr.id is null or cr.id is null then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 if fr.state='released' then
  if fr.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_CONFLICT'; end if;
  return query select fr.id,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_RESERVATION_NOT_RELEASABLE'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(j.owner_id,fr.reserved_credits,'generation_refund',p_job_id,'transformation-credit-release:'||p_task_id::text,
  'Release reserved transformation credits after verified no-charge evidence',p_evidence);
 update executive_visuals.billing_credit_reservations set actual_credits=0,state='released',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=0,actual_credits=0,
  state='released',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null or bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  updated_at=clock_timestamp() where id=bp.id;
 return query select fr.id,false;
end $$;

create or replace function executive_visuals.get_video_transformation_financial_readiness_v1()
returns table(policy_ready boolean,reservation_ready boolean,settlement_ready boolean,release_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.video_transformation_credit_policies') is not null,
  to_regclass('executive_visuals.video_transformation_financial_reservations') is not null
   and to_regclass('executive_visuals.billing_credit_reservations') is not null,
  to_regprocedure('executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid)') is not null
   and to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb)') is not null,
  to_regprocedure('executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb)') is not null;
$$;

revoke all on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) from public;
revoke all on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) from public;
revoke all on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) from public;
revoke all on function executive_visuals.get_video_transformation_financial_readiness_v1() from public;
grant execute on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) to executive_visuals_api_login;
grant execute on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_financial_readiness_v1() to executive_visuals_api_login,executive_visuals_worker_login;

commit;
 or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or octet_length(p_evidence::text)>8000 then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state<>'succeeded' or t.provider_task_id<>p_provider_task_id
  or t.actual_cost_micros<>p_actual_cost_micros or t.currency<>p_currency
  or t.cost_evidence_id<>p_evidence->>'evidenceReference'
  or t.provider<>p_evidence->>'provider' or t.model<>p_evidence->>'model'
  or p_evidence->>'providerTaskId'<>t.provider_task_id
  or p_evidence->>'evidenceType'<>'provider_usage_reconciliation' then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id and owner_id=j.owner_id for update;
 if fr.id is null or cr.id is null or fr.state not in ('reserved','settled') or cr.reserved_credits<>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 select * into prior from executive_visuals.video_transformation_customer_settlements where task_id=p_task_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.actual_credits is null
   or prior.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.credit_ledger_id,balance_value,prior.actual_credits,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_NOT_ACTIVE'; end if;
 amount_value:=p_actual_cost_micros::numeric/1000000;
 credits_value:=ceil((p_actual_cost_micros::numeric/1000000)*fr.credits_per_usd)::bigint;
 if amount_value>fr.reserved_amount or credits_value>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_ACTUAL_COST_EXCEEDS_RESERVATION'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 if fr.reserved_credits>credits_value then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(j.owner_id,fr.reserved_credits-credits_value,'generation_refund',p_job_id,'video-transformation-settlement:'||p_task_id::text,
   'Release unused approved video transformation credits after provider reconciliation',p_evidence) returning id into ledger_id;
 end if;
 insert into executive_visuals.video_generation_cost_ledger(
  job_id,owner_id,project_id,provider,model,provider_task_id,currency,reserved_amount,actual_amount,evidence_reference,idempotency_key
 ) values(p_job_id,j.owner_id,j.project_id,fr.provider,fr.model,p_provider_task_id,fr.currency,fr.reserved_amount,
  amount_value,t.cost_evidence_id,'video-transformation-cost:'||p_task_id::text);
 update executive_visuals.billing_credit_reservations set actual_credits=credits_value,state='settled',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=amount_value,
  actual_credits=credits_value,state='settled',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_POLICY_MISSING'; end if;
 if bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  spent_amount=spent_amount+amount_value,updated_at=clock_timestamp() where id=bp.id;
 insert into executive_visuals.video_transformation_customer_settlements(task_id,job_id,owner_id,credit_ledger_id,actual_credits,evidence)
 values(p_task_id,p_job_id,j.owner_id,ledger_id,credits_value,p_evidence) returning id into receipt_value;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 return query select receipt_value,ledger_id,balance_value,credits_value,false;
end $$;

create or replace function executive_visuals.release_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_evidence jsonb
) returns table(receipt_id uuid,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or p_evidence->>'evidenceType' not in ('verified_no_submission','verified_no_charge_cancellation')
  or coalesce(p_evidence->>'evidenceId','')='' or coalesce(p_evidence->>'evidenceReference','')='' then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state not in ('failed','cancelled') then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RELEASABLE'; end if;
 if (p_evidence->>'evidenceType'='verified_no_submission' and t.provider_task_id is not null)
  or (p_evidence->>'evidenceType'='verified_no_charge_cancellation' and
   (t.provider_task_id is null or p_evidence->>'providerTaskId'<>t.provider_task_id)) then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if fr.id is null or cr.id is null then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 if fr.state='released' then
  if fr.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_CONFLICT'; end if;
  return query select fr.id,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_RESERVATION_NOT_RELEASABLE'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(j.owner_id,fr.reserved_credits,'generation_refund',p_job_id,'transformation-credit-release:'||p_task_id::text,
  'Release reserved transformation credits after verified no-charge evidence',p_evidence);
 update executive_visuals.billing_credit_reservations set actual_credits=0,state='released',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=0,actual_credits=0,
  state='released',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null or bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  updated_at=clock_timestamp() where id=bp.id;
 return query select fr.id,false;
end $$;

create or replace function executive_visuals.get_video_transformation_financial_readiness_v1()
returns table(policy_ready boolean,reservation_ready boolean,settlement_ready boolean,release_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.video_transformation_credit_policies') is not null,
  to_regclass('executive_visuals.video_transformation_financial_reservations') is not null
   and to_regclass('executive_visuals.billing_credit_reservations') is not null,
  to_regprocedure('executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid)') is not null
   and to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb)') is not null,
  to_regprocedure('executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb)') is not null;
$$;

revoke all on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) from public;
revoke all on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) from public;
revoke all on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) from public;
revoke all on function executive_visuals.get_video_transformation_financial_readiness_v1() from public;
grant execute on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) to executive_visuals_api_login;
grant execute on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_financial_readiness_v1() to executive_visuals_api_login,executive_visuals_worker_login;

commit;
 or p_credits_per_usd is null or p_credits_per_usd<=0 or p_credits_per_usd>1000000
  or p_max_customer_credits_per_job is null or p_max_customer_credits_per_job not between 1 and 100000000
  or p_enabled is null then raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_INVALID'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_owner_id::text||':'||p_project_id::text||':'||p_adapter_id,0));
 select * into prior from executive_visuals.video_transformation_credit_policies
  where owner_id=p_owner_id and project_id=p_project_id and adapter_id=p_adapter_id for update;
 if found and (prior.provider<>p_provider or prior.model<>p_model or prior.currency<>p_currency)
  and exists(select 1 from executive_visuals.video_transformation_financial_reservations
   where owner_id=p_owner_id and project_id=p_project_id and adapter_id=p_adapter_id and state='reserved') then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_SCOPE_LOCKED';
 end if;
 insert into executive_visuals.video_transformation_credit_policies(
  owner_id,project_id,adapter_id,provider,model,currency,credits_per_usd,max_customer_credits_per_job,enabled
 ) values(p_owner_id,p_project_id,p_adapter_id,p_provider,p_model,p_currency,p_credits_per_usd,p_max_customer_credits_per_job,p_enabled)
 on conflict(owner_id,project_id,adapter_id) do update set
  provider=excluded.provider,model=excluded.model,currency=excluded.currency,
  credits_per_usd=excluded.credits_per_usd,max_customer_credits_per_job=excluded.max_customer_credits_per_job,
  enabled=excluded.enabled,updated_at=clock_timestamp();
 return true;
end $$;

create or replace function executive_visuals.reserve_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid
) returns table(reservation_id uuid,reserved_credits bigint,available_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 p executive_visuals.video_transformation_plans%rowtype; cp executive_visuals.video_transformation_credit_policies%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype; prior executive_visuals.video_transformation_financial_reservations%rowtype;
 cr executive_visuals.billing_credit_reservations%rowtype; amount_value numeric(14,6); credits_value bigint;
 balance_value bigint; new_id uuid;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_TASK_SCOPE_INVALID'; end if;
 select * into prior from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.project_id<>j.project_id
   or cr.id is null or cr.owner_id<>j.owner_id or cr.reserved_credits<>prior.reserved_credits then
   raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.reserved_credits,balance_value,true; return;
 end if;
 if t.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RESERVABLE'; end if;
 select * into p from executive_visuals.video_transformation_plans where id=t.plan_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or p.approval_id is null or p.approved_budget_micros is null or p.approved_budget_micros<=0
  or p.adapter_id<>t.adapter_id then raise exception 'VIDEO_TRANSFORMATION_PLAN_APPROVAL_INVALID'; end if;
 select * into cp from executive_visuals.video_transformation_credit_policies
  where owner_id=j.owner_id and project_id=j.project_id and adapter_id=p.adapter_id for update;
 if not found or not cp.enabled or cp.currency<>p.currency then raise exception 'VIDEO_TRANSFORMATION_CREDIT_POLICY_DISABLED_OR_MISSING'; end if;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id
   and provider=cp.provider and model=cp.model for update;
 if not found or not bp.enabled or bp.currency<>p.currency then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_DISABLED_OR_MISSING'; end if;
 amount_value:=p.approved_budget_micros::numeric/1000000;
 credits_value:=ceil((p.approved_budget_micros::numeric/1000000)*cp.credits_per_usd)::bigint;
 if amount_value>bp.max_per_job_amount or bp.reserved_amount+bp.spent_amount+amount_value>bp.spend_limit_amount
  or credits_value<1 or credits_value>cp.max_customer_credits_per_job then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LIMIT_EXCEEDED'; end if;
 if bp.rolling_24h_request_limit>0 and
  (select count(*) from executive_visuals.video_generation_usage_reservations u
   where u.owner_id=j.owner_id and u.provider=cp.provider and u.model=cp.model
    and u.created_at>clock_timestamp()-interval '24 hours')>=bp.rolling_24h_request_limit then
  raise exception 'VIDEO_TRANSFORMATION_PROVIDER_REQUEST_LIMIT'; end if;
 insert into executive_visuals.billing_credit_accounts(owner_id) values(j.owner_id) on conflict(owner_id) do nothing;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 if balance_value<credits_value then raise exception 'BILLING_INSUFFICIENT_CREDITS'; end if;
 if exists(select 1 from executive_visuals.billing_credit_reservations where job_id=p_job_id) then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_CONFLICT'; end if;
 insert into executive_visuals.video_transformation_financial_reservations(
  task_id,job_id,owner_id,project_id,adapter_id,provider,model,currency,reserved_amount,reserved_credits,credits_per_usd,idempotency_key
 ) values(p_task_id,p_job_id,j.owner_id,j.project_id,p.adapter_id,cp.provider,cp.model,p.currency,amount_value,credits_value,cp.credits_per_usd,
  'video-transformation:'||p_task_id::text) returning id into new_id;
 insert into executive_visuals.billing_credit_reservations(owner_id,job_id,idempotency_key,reserved_credits)
 values(j.owner_id,p_job_id,'video-transformation:'||p_task_id::text,credits_value);
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description)
 values(j.owner_id,-credits_value,'generation_reserve',p_job_id,'transformation-credit-reserve:'||p_task_id::text,
  'Approved video transformation customer-credit reservation');
 insert into executive_visuals.video_generation_usage_reservations(job_id,owner_id,provider,model,capability)
 values(p_job_id,j.owner_id,cp.provider,cp.model,'video.transform');
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount+amount_value,updated_at=clock_timestamp()
  where id=bp.id;
 return query select new_id,credits_value,balance_value-credits_value,false;
end $$;

create or replace function executive_visuals.settle_video_transformation_customer_credits_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_provider_task_id text,
 p_actual_cost_micros bigint,p_currency text,p_evidence jsonb
) returns table(receipt_id uuid,credit_ledger_id uuid,balance bigint,actual_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
 prior executive_visuals.video_transformation_customer_settlements%rowtype;
 amount_value numeric(14,6); credits_value bigint; balance_value bigint; ledger_id uuid; receipt_value uuid;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_provider_task_id is null or char_length(btrim(p_provider_task_id)) not between 1 and 256
  or p_actual_cost_micros is null or p_actual_cost_micros<0 or p_actual_cost_micros>100000000000
  or p_currency !~ '^[A-Z]{3}$' or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or octet_length(p_evidence::text)>8000 then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_ARGUMENTS_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state<>'succeeded' or t.provider_task_id<>p_provider_task_id
  or t.actual_cost_micros<>p_actual_cost_micros or t.currency<>p_currency
  or t.cost_evidence_id<>p_evidence->>'evidenceReference'
  or t.provider<>p_evidence->>'provider' or t.model<>p_evidence->>'model'
  or p_evidence->>'providerTaskId'<>t.provider_task_id
  or p_evidence->>'evidenceType'<>'provider_usage_reconciliation' then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id and owner_id=j.owner_id for update;
 if fr.id is null or cr.id is null or fr.state not in ('reserved','settled') or cr.reserved_credits<>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 select * into prior from executive_visuals.video_transformation_customer_settlements where task_id=p_task_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>j.owner_id or prior.actual_credits is null
   or prior.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_CONFLICT'; end if;
  select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
  return query select prior.id,prior.credit_ledger_id,balance_value,prior.actual_credits,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_NOT_ACTIVE'; end if;
 amount_value:=p_actual_cost_micros::numeric/1000000;
 credits_value:=ceil((p_actual_cost_micros::numeric/1000000)*fr.credits_per_usd)::bigint;
 if amount_value>fr.reserved_amount or credits_value>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_ACTUAL_COST_EXCEEDS_RESERVATION'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=j.owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 if fr.reserved_credits>credits_value then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(j.owner_id,fr.reserved_credits-credits_value,'generation_refund',p_job_id,'video-transformation-settlement:'||p_task_id::text,
   'Release unused approved video transformation credits after provider reconciliation',p_evidence) returning id into ledger_id;
 end if;
 insert into executive_visuals.video_generation_cost_ledger(
  job_id,owner_id,project_id,provider,model,provider_task_id,currency,reserved_amount,actual_amount,evidence_reference,idempotency_key
 ) values(p_job_id,j.owner_id,j.project_id,fr.provider,fr.model,p_provider_task_id,fr.currency,fr.reserved_amount,
  amount_value,t.cost_evidence_id,'video-transformation-cost:'||p_task_id::text);
 update executive_visuals.billing_credit_reservations set actual_credits=credits_value,state='settled',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=amount_value,
  actual_credits=credits_value,state='settled',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_POLICY_MISSING'; end if;
 if bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  spent_amount=spent_amount+amount_value,updated_at=clock_timestamp() where id=bp.id;
 insert into executive_visuals.video_transformation_customer_settlements(task_id,job_id,owner_id,credit_ledger_id,actual_credits,evidence)
 values(p_task_id,p_job_id,j.owner_id,ledger_id,credits_value,p_evidence) returning id into receipt_value;
 select coalesce(sum(amount),0) into balance_value from executive_visuals.billing_credit_ledger where owner_id=j.owner_id;
 return query select receipt_value,ledger_id,balance_value,credits_value,false;
end $$;

create or replace function executive_visuals.release_video_transformation_financials_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_evidence jsonb
) returns table(receipt_id uuid,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 bp executive_visuals.video_generation_budget_policies%rowtype;
begin
 if p_task_id is null or p_job_id is null or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_lease_token is null or p_evidence is null or jsonb_typeof(p_evidence)<>'object'
  or p_evidence->>'evidenceType' not in ('verified_no_submission','verified_no_charge_cancellation')
  or coalesce(p_evidence->>'evidenceId','')='' or coalesce(p_evidence->>'evidenceReference','')='' then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_INVALID'; end if;
 select * into j from executive_visuals.jobs where id=p_job_id and job_type='video.transform'
  and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state not in ('failed','cancelled') then raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RELEASABLE'; end if;
 if (p_evidence->>'evidenceType'='verified_no_submission' and t.provider_task_id is not null)
  or (p_evidence->>'evidenceType'='verified_no_charge_cancellation' and
   (t.provider_task_id is null or p_evidence->>'providerTaskId'<>t.provider_task_id)) then
  raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_MISMATCH'; end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if fr.id is null or cr.id is null then raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_RESERVATION_MISSING'; end if;
 if fr.state='released' then
  if fr.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_RELEASE_EVIDENCE_CONFLICT'; end if;
  return query select fr.id,true; return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_RESERVATION_NOT_RELEASABLE'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(j.owner_id,fr.reserved_credits,'generation_refund',p_job_id,'transformation-credit-release:'||p_task_id::text,
  'Release reserved transformation credits after verified no-charge evidence',p_evidence);
 update executive_visuals.billing_credit_reservations set actual_credits=0,state='released',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount=0,actual_credits=0,
  state='released',evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select * into bp from executive_visuals.video_generation_budget_policies
  where owner_id=j.owner_id and project_id is not distinct from j.project_id and provider=fr.provider and model=fr.model for update;
 if bp.id is null or bp.reserved_amount<fr.reserved_amount then raise exception 'VIDEO_TRANSFORMATION_PROVIDER_BUDGET_RESERVATION_MISSING'; end if;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  updated_at=clock_timestamp() where id=bp.id;
 return query select fr.id,false;
end $$;

create or replace function executive_visuals.get_video_transformation_financial_readiness_v1()
returns table(policy_ready boolean,reservation_ready boolean,settlement_ready boolean,release_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.video_transformation_credit_policies') is not null,
  to_regclass('executive_visuals.video_transformation_financial_reservations') is not null
   and to_regclass('executive_visuals.billing_credit_reservations') is not null,
  to_regprocedure('executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid)') is not null
   and to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb)') is not null,
  to_regprocedure('executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb)') is not null;
$$;

revoke all on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) from public;
revoke all on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) from public;
revoke all on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) from public;
revoke all on function executive_visuals.get_video_transformation_financial_readiness_v1() from public;
grant execute on function executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean) to executive_visuals_api_login;
grant execute on function executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_financial_readiness_v1() to executive_visuals_api_login,executive_visuals_worker_login;

commit;
