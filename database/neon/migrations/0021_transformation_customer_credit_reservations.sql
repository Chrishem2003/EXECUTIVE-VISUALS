-- Batch 201: bind approved transformation budgets to customer-credit reservations.
-- Source-controlled only. Apply only to the isolated Neon staging branch after approval.
begin;

alter table executive_visuals.video_transformation_plans
 add column if not exists estimated_customer_credits bigint,
 add column if not exists approved_customer_credits bigint,
 add column if not exists customer_credit_policy_version text,
 add column if not exists customer_credits_per_usd bigint;

do $$
begin
 if not exists(select 1 from pg_constraint where conname='ev_video_transform_customer_credit_snapshot_check'
  and conrelid='executive_visuals.video_transformation_plans'::regclass) then
  alter table executive_visuals.video_transformation_plans add constraint ev_video_transform_customer_credit_snapshot_check
   check((estimated_customer_credits is null or estimated_customer_credits>0)
    and (approved_customer_credits is null or approved_customer_credits>=estimated_customer_credits)
    and (customer_credit_policy_version is null or char_length(customer_credit_policy_version) between 1 and 80)
    and (customer_credits_per_usd is null or customer_credits_per_usd between 1 and 1000000));
 end if;
 if not exists(select 1 from pg_constraint where conname='billing_credit_ledger_event_type_check'
  and conrelid='executive_visuals.billing_credit_ledger'::regclass) then
  alter table executive_visuals.billing_credit_ledger drop constraint if exists billing_credit_ledger_event_type_check;
 end if;
 alter table executive_visuals.billing_credit_ledger drop constraint if exists billing_credit_ledger_event_type_check;
 alter table executive_visuals.billing_credit_ledger add constraint billing_credit_ledger_event_type_check
  check(event_type in ('grant','admin_adjustment','generation_reserve','generation_refund','generation_settlement','expiry',
   'transformation_reserve','transformation_refund','transformation_settlement'));
 alter table executive_visuals.billing_credit_ledger drop constraint if exists billing_credit_ledger_amount_check;
 alter table executive_visuals.billing_credit_ledger add constraint billing_credit_ledger_amount_check
  check(amount<>0 or event_type='transformation_settlement');
end $$;

create table if not exists executive_visuals.video_transformation_credit_reservations(
 id uuid primary key default gen_random_uuid(),
 task_id uuid not null unique references executive_visuals.video_transformation_tasks(id) on delete restrict,
 job_id uuid not null unique references executive_visuals.jobs(id) on delete restrict,
 owner_id uuid not null references executive_visuals.billing_credit_accounts(owner_id) on delete restrict,
 project_id uuid not null,
 provider text not null check(char_length(provider) between 1 and 100),
 model text not null check(char_length(model) between 1 and 160),
 currency text not null check(currency ~ '^[A-Z]{3}$'),
 reserved_amount_micros bigint not null check(reserved_amount_micros>0),
 reserved_credits bigint not null check(reserved_credits>0),
 actual_amount_micros bigint check(actual_amount_micros is null or actual_amount_micros>=0),
 actual_credits bigint check(actual_credits is null or actual_credits>=0),
 state text not null default 'reserved' check(state in ('reserved','settled','released')),
 idempotency_key text not null unique check(char_length(idempotency_key) between 1 and 200),
 reservation_ledger_id uuid not null references executive_visuals.billing_credit_ledger(id) on delete restrict,
 settlement_ledger_id uuid references executive_visuals.billing_credit_ledger(id) on delete restrict,
 evidence jsonb not null default '{}'::jsonb check(jsonb_typeof(evidence)='object'),
 created_at timestamptz not null default clock_timestamp(),
 settled_at timestamptz,
 check((state='reserved' and settlement_ledger_id is null and actual_credits is null)
    or (state in ('settled','released') and settlement_ledger_id is not null and actual_credits is not null))
);
create index if not exists ev_neon_transform_credit_owner on executive_visuals.video_transformation_credit_reservations(owner_id,created_at desc);
create table if not exists executive_visuals.video_transformation_cost_ledger(
 id uuid primary key default gen_random_uuid(),
 task_id uuid not null unique references executive_visuals.video_transformation_tasks(id) on delete restrict,
 job_id uuid not null unique references executive_visuals.jobs(id) on delete restrict,
 owner_id uuid not null,
 project_id uuid not null,
 provider text not null,
 model text not null,
 provider_task_id text not null,
 currency text not null check(currency ~ '^[A-Z]{3}$'),
 reserved_amount_micros bigint not null check(reserved_amount_micros>0),
 actual_amount_micros bigint not null check(actual_amount_micros>=0),
 evidence_reference text not null check(char_length(evidence_reference) between 1 and 1000),
 idempotency_key text not null unique,
 created_at timestamptz not null default clock_timestamp()
);
create index if not exists ev_neon_transform_cost_owner on executive_visuals.video_transformation_cost_ledger(owner_id,created_at desc);
create unique index if not exists ev_neon_transform_cost_provider_task_unique
 on executive_visuals.video_transformation_cost_ledger(provider,provider_task_id);
drop trigger if exists ev_neon_transform_cost_immutable on executive_visuals.video_transformation_cost_ledger;
create trigger ev_neon_transform_cost_immutable before update or delete on executive_visuals.video_transformation_cost_ledger
 for each row execute function executive_visuals.reject_financial_ledger_mutation_v1();

create or replace function executive_visuals.transition_video_transformation_task_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_expected_state text,p_next_state text,
 p_provider_task_id text default null,p_provider text default null,p_model text default null,
 p_error_code text default null,p_provider_status text default null
) returns boolean language plpgsql security definer set search_path=pg_catalog,executive_visuals as $
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
begin
 select * into j from executive_visuals.jobs where id=p_job_id and status='processing'
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if not found then return false; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state<>p_expected_state then return false; end if;
 if not (
  (p_expected_state='reserved' and p_next_state in ('submitting','failed')) or
  (p_expected_state='submitting' and p_next_state in ('reserved','submitted','submission_unknown','failed')) or
  (p_expected_state='submission_unknown' and p_next_state in ('submitted','failed')) or
  (p_expected_state='submitted' and p_next_state in ('processing','failed')) or
  (p_expected_state='processing' and p_next_state in ('processing','failed'))
 ) then raise exception 'VIDEO_TRANSFORMATION_TASK_TRANSITION_INVALID' using errcode='22023'; end if;
 if p_next_state='reserved' and (p_expected_state<>'submitting' or p_error_code is null or p_error_code not in ('RUNWAY_RATE_LIMITED','RUNWAY_SERVER_ERROR')) then
  raise exception 'VIDEO_TRANSFORMATION_RETRY_RESET_NOT_VERIFIED' using errcode='42501';
 end if;
 if p_next_state='submitted' and (p_provider_task_id is null or char_length(p_provider_task_id) not between 1 and 240) then
  raise exception 'VIDEO_TRANSFORMATION_PROVIDER_TASK_ID_INVALID' using errcode='22023';
 end if;
 update executive_visuals.video_transformation_tasks set state=p_next_state,
  provider_task_id=coalesce(p_provider_task_id,provider_task_id),provider=coalesce(p_provider,provider),
  model=coalesce(p_model,model),provider_status=case when p_provider_status is null then provider_status else left(p_provider_status,40) end,
  error_code=case when p_next_state in ('reserved','submitting') then null when p_error_code is null then error_code else left(p_error_code,100) end,
  updated_at=clock_timestamp(),completed_at=case when p_next_state='failed' then clock_timestamp() else completed_at end
 where id=p_task_id;
 if p_next_state='failed' then
  update executive_visuals.video_transformation_plans set status='failed',updated_at=clock_timestamp() where id=t.plan_id;
 end if;
 return true;
end $;

create or replace function executive_visuals.approve_video_transformation_plan_v2(
 p_plan_id uuid,p_owner_id uuid,p_estimated_cost_micros bigint,p_approved_budget_micros bigint,
 p_currency text,p_adapter_id text,p_capability text,
 p_estimated_customer_credits bigint,p_approved_customer_credits bigint,
 p_customer_credit_policy_version text,p_customer_credits_per_usd bigint
) returns jsonb language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare p executive_visuals.video_transformation_plans%rowtype; approval uuid;
 expected_estimated bigint; expected_approved bigint;
begin
 if p_estimated_cost_micros is null or p_estimated_cost_micros<1
  or p_approved_budget_micros is null or p_approved_budget_micros<p_estimated_cost_micros or p_approved_budget_micros>1000000000000
  or p_currency is null or p_currency<>'USD'
  or p_adapter_id is null or char_length(btrim(p_adapter_id)) not between 3 and 80
  or lower(p_adapter_id) !~ '^[a-z0-9_-]+:[a-z0-9_.-]+ or char_length(btrim(p_capability)) not between 1 and 120
  or p_estimated_customer_credits is null or p_estimated_customer_credits<1 or p_estimated_customer_credits>100000000
  or p_approved_customer_credits is null or p_approved_customer_credits<p_estimated_customer_credits
  or p_approved_customer_credits>100000000
  or p_customer_credit_policy_version is null or char_length(btrim(p_customer_credit_policy_version)) not between 1 and 80
  or p_customer_credits_per_usd is null or p_customer_credits_per_usd not between 1 and 1000000 then
  raise exception 'VIDEO_TRANSFORMATION_APPROVAL_INVALID' using errcode='22023';
 end if;
 expected_estimated:=ceil(p_estimated_cost_micros::numeric*p_customer_credits_per_usd/1000000)::bigint;
 expected_approved:=ceil(p_approved_budget_micros::numeric*p_customer_credits_per_usd/1000000)::bigint;
 if p_estimated_customer_credits<>expected_estimated or p_approved_customer_credits<>expected_approved then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_CREDIT_QUOTE_MISMATCH' using errcode='22023';
 end if;
 select * into p from executive_visuals.video_transformation_plans
  where id=p_plan_id and owner_id=p_owner_id for update;
 if not found or p.status<>'draft' then raise exception 'VIDEO_TRANSFORMATION_PLAN_NOT_APPROVABLE' using errcode='40001'; end if;
 approval:=gen_random_uuid();
 update executive_visuals.video_transformation_plans set status='approved',approval_id=approval,
  estimated_cost_micros=p_estimated_cost_micros,approved_budget_micros=p_approved_budget_micros,
  currency=p_currency,adapter_id=p_adapter_id,capability=p_capability,approved_at=clock_timestamp(),
  estimated_customer_credits=p_estimated_customer_credits,approved_customer_credits=p_approved_customer_credits,
  customer_credit_policy_version=p_customer_credit_policy_version,customer_credits_per_usd=p_customer_credits_per_usd,
  updated_at=clock_timestamp()
 where id=p_plan_id;
 return jsonb_build_object('id',p_plan_id,'ownerId',p_owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,'status','approved',
  'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,'requestHash',p.request_hash,
  'approval',jsonb_build_object('id',approval,'estimatedCostMicros',p_estimated_cost_micros,
   'approvedBudgetMicros',p_approved_budget_micros,'currency',p_currency,'adapterId',p_adapter_id,
   'capability',p_capability,'approvedAt',clock_timestamp(),
   'estimatedCustomerCredits',p_estimated_customer_credits,'approvedCustomerCredits',p_approved_customer_credits,
   'customerCreditPolicyVersion',p_customer_credit_policy_version,'customerCreditsPerUsd',p_customer_credits_per_usd));
end $$;

create or replace function executive_visuals.get_video_transformation_plan_v1(p_plan_id uuid,p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $$
 select jsonb_build_object('id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,'status',p.status,
  'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,'requestHash',p.request_hash,
  'approval',case when p.approval_id is null then null else jsonb_build_object('id',p.approval_id,
   'estimatedCostMicros',p.estimated_cost_micros,'approvedBudgetMicros',p.approved_budget_micros,
   'currency',p.currency,'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at,
   'estimatedCustomerCredits',p.estimated_customer_credits,'approvedCustomerCredits',p.approved_customer_credits,
   'customerCreditPolicyVersion',p.customer_credit_policy_version,'customerCreditsPerUsd',p.customer_credits_per_usd) end)
 from executive_visuals.video_transformation_plans p
 where p.id=p_plan_id and p.owner_id=p_owner_id and p.project_id=p_project_id;
$$;

create or replace function executive_visuals.list_video_transformation_plans_v1(p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $$
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,
  'status',p.status,'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,
  'requestHash',p.request_hash,'approval',case when p.approval_id is null then null else jsonb_build_object(
   'id',p.approval_id,'estimatedCostMicros',p.estimated_cost_micros,'approvedBudgetMicros',p.approved_budget_micros,
   'currency',p.currency,'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at,
   'estimatedCustomerCredits',p.estimated_customer_credits,'approvedCustomerCredits',p.approved_customer_credits,
   'customerCreditPolicyVersion',p.customer_credit_policy_version,'customerCreditsPerUsd',p.customer_credits_per_usd) end
 ) order by p.created_at desc),'[]'::jsonb)
 from (select * from executive_visuals.video_transformation_plans
  where owner_id=p_owner_id and project_id=p_project_id order by created_at desc limit 100) p;
$$;

create or replace function executive_visuals.reserve_video_transformation_customer_credits_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_owner_id uuid,p_project_id uuid,
 p_provider text,p_model text,p_idempotency_key text
) returns table(reservation_id uuid,ledger_entry_id uuid,available_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 p executive_visuals.video_transformation_plans%rowtype; r executive_visuals.video_transformation_credit_reservations%rowtype;
 balance_now bigint; ledger_id uuid; reservation_uuid uuid; expected_key text;
begin
 if p_task_id is null or p_job_id is null or p_owner_id is null or p_project_id is null
  or p_provider is null or char_length(p_provider) not between 1 and 100
  or p_model is null or char_length(p_model) not between 1 and 160
  or p_idempotency_key is null or char_length(p_idempotency_key) not between 1 and 200 then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and status='processing'
  and job_type='video.transform' and owner_id=p_owner_id and project_id=p_project_id
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID' using errcode='42501'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=p_owner_id and project_id=p_project_id for update;
 if not found or t.state not in ('reserved','submitting','submitted','processing') then
  raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RESERVABLE' using errcode='40001';
 end if;
 select * into p from executive_visuals.video_transformation_plans where id=t.plan_id
  and owner_id=p_owner_id and project_id=p_project_id for update;
 if not found or p.approval_id is null or p.status not in ('approved','queued','running')
  or p.approved_customer_credits is null or p.customer_credits_per_usd is null
  or p.customer_credit_policy_version is null or p.currency<>'USD' then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_CREDIT_APPROVAL_MISSING' using errcode='42501';
 end if;
 if lower(split_part(p.adapter_id,':',1))<>lower(p_provider)
  or lower(split_part(p.adapter_id,':',2))<>lower(p_model) then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_PROVIDER_SCOPE_MISMATCH' using errcode='42501';
 end if;
 expected_key:='video-transformation:'||p_task_id::text;
 if p_idempotency_key<>expected_key then raise exception 'VIDEO_TRANSFORMATION_CREDIT_IDEMPOTENCY_INVALID' using errcode='22023'; end if;
 select * into r from executive_visuals.video_transformation_credit_reservations where task_id=p_task_id for update;
 if found then
  if r.job_id<>p_job_id or r.owner_id<>p_owner_id or r.project_id<>p_project_id or
   r.provider<>p_provider or r.model<>p_model or r.reserved_credits<>p.approved_customer_credits or
   r.reserved_amount_micros<>p.approved_budget_micros or r.idempotency_key<>p_idempotency_key then
   raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_CONFLICT' using errcode='23505';
  end if;
  select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select r.id,r.reservation_ledger_id,balance_now,true; return;
 end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=p_owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE' using errcode='42501'; end if;
 select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 if balance_now<p.approved_customer_credits then raise exception 'BILLING_INSUFFICIENT_CREDITS' using errcode='22023'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(p_owner_id,-p.approved_customer_credits,'transformation_reserve',p_task_id,
  'transformation-reserve:'||p_task_id::text,'Video transformation customer-credit reservation',
  jsonb_build_object('jobId',p_job_id,'taskId',p_task_id,'provider',p_provider,'model',p_model,
   'approvedBudgetMicros',p.approved_budget_micros,'policyVersion',p.customer_credit_policy_version))
 returning id into ledger_id;
 insert into executive_visuals.video_transformation_credit_reservations(
  task_id,job_id,owner_id,project_id,provider,model,currency,reserved_amount_micros,reserved_credits,
  idempotency_key,reservation_ledger_id
 ) values(p_task_id,p_job_id,p_owner_id,p_project_id,p_provider,p_model,p.currency,p.approved_budget_micros,
  p.approved_customer_credits,p_idempotency_key,ledger_id) returning id into reservation_uuid;
 select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 return query select reservation_uuid,ledger_id,balance_now,false;
end $$;

create or replace function executive_visuals.settle_video_transformation_customer_credits_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_actual_cost_micros bigint,
 p_currency text,p_evidence jsonb
) returns table(balance bigint,ledger_entry_id uuid,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 p executive_visuals.video_transformation_plans%rowtype; r executive_visuals.video_transformation_credit_reservations%rowtype;
 expected_credits bigint; delta bigint; balance_now bigint; ledger_id uuid; provider_task text; evidence_ref text;
begin
 if p_task_id is null or p_job_id is null or p_actual_cost_micros is null or p_actual_cost_micros<0
  or p_currency is null or p_currency<>'USD' or jsonb_typeof(coalesce(p_evidence,'{}'::jsonb))<>'object' then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and status='processing'
  and job_type='video.transform' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID' using errcode='42501'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state<>'succeeded' or t.actual_cost_micros<>p_actual_cost_micros or t.currency<>p_currency then
  raise exception 'VIDEO_TRANSFORMATION_TASK_COST_NOT_FINAL' using errcode='40001';
 end if;
 select * into p from executive_visuals.video_transformation_plans where id=t.plan_id
  and owner_id=t.owner_id and project_id=t.project_id for update;
 select * into r from executive_visuals.video_transformation_credit_reservations where task_id=p_task_id
  and job_id=p_job_id and owner_id=t.owner_id for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_MISSING' using errcode='42501'; end if;
 if r.state='settled' then
  if r.actual_amount_micros<>p_actual_cost_micros or r.evidence<>p_evidence then
   raise exception 'VIDEO_TRANSFORMATION_CREDIT_SETTLEMENT_CONFLICT' using errcode='23505';
  end if;
  select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=t.owner_id;
  return query select balance_now,r.settlement_ledger_id,true; return;
 end if;
 if r.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_NOT_ACTIVE' using errcode='40001'; end if;
 if p_actual_cost_micros>r.reserved_amount_micros or p.customer_credits_per_usd is null then
  raise exception 'VIDEO_TRANSFORMATION_ACTUAL_COST_EXCEEDS_APPROVAL' using errcode='22023';
 end if;
 expected_credits:=ceil(p_actual_cost_micros::numeric*p.customer_credits_per_usd/1000000)::bigint;
 delta:=r.reserved_credits-expected_credits;
 if delta<0 then raise exception 'VIDEO_TRANSFORMATION_ACTUAL_CREDITS_EXCEED_RESERVATION' using errcode='22023'; end if;
 provider_task:=coalesce(p_evidence->>'providerTaskId','');
 evidence_ref:=coalesce(p_evidence->>'evidenceReference','');
 if coalesce(p_evidence->>'provider','')<>r.provider or coalesce(p_evidence->>'model','')<>r.model
  or provider_task='' or provider_task<>t.provider_task_id or evidence_ref='' or evidence_ref<>t.cost_evidence_id
  or coalesce(p_evidence->>'evidenceType','') not in ('provider_task_receipt','provider_invoice','provider_usage_reconciliation')
  or coalesce(p_evidence->>'evidenceId','')='' then
  raise exception 'VIDEO_TRANSFORMATION_COST_EVIDENCE_INVALID' using errcode='22023';
 end if;
 insert into executive_visuals.video_transformation_cost_ledger(
  task_id,job_id,owner_id,project_id,provider,model,provider_task_id,currency,
  reserved_amount_micros,actual_amount_micros,evidence_reference,idempotency_key
 ) values(p_task_id,p_job_id,t.owner_id,t.project_id,r.provider,r.model,provider_task,p_currency,
  r.reserved_amount_micros,p_actual_cost_micros,evidence_ref,'video-transformation-cost:'||p_task_id::text);
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(t.owner_id,delta,case when delta=0 then 'transformation_settlement' else 'transformation_refund' end,
  p_task_id,'transformation-settle:'||p_task_id::text,'Verified video transformation customer-credit settlement',p_evidence)
 returning id into ledger_id;
 update executive_visuals.video_transformation_credit_reservations set state='settled',
  actual_amount_micros=p_actual_cost_micros,actual_credits=expected_credits,settlement_ledger_id=ledger_id,
  evidence=p_evidence,settled_at=clock_timestamp() where task_id=p_task_id;
 select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=t.owner_id;
 return query select balance_now,ledger_id,false;
end $$;

create or replace function executive_visuals.release_video_transformation_customer_credits_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_evidence jsonb
) returns table(balance bigint,ledger_entry_id uuid,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 r executive_visuals.video_transformation_credit_reservations%rowtype; balance_now bigint; ledger_id uuid;
begin
 if p_task_id is null or p_job_id is null or jsonb_typeof(coalesce(p_evidence,'{}'::jsonb))<>'object'
  or coalesce(p_evidence->>'evidenceType','')<>'verified_no_submission'
  or coalesce(p_evidence->>'evidenceId','')<>('provider-rejection:'||p_task_id::text)
  or coalesce(p_evidence->>'evidenceReference','')<>'provider-rejection:'||p_task_id::text
  or coalesce(p_evidence->>'providerRejectionCode','')='' then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RELEASE_EVIDENCE_INVALID' using errcode='22023';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and status='processing'
  and job_type='video.transform' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID' using errcode='42501'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.provider_task_id is not null or t.state<>'failed'
  or t.error_code not like 'VIDEO_TRANSFORM_PROVIDER_REJECTED:%'
  or substring(t.error_code from length('VIDEO_TRANSFORM_PROVIDER_REJECTED:')+1)<>(p_evidence->>'providerRejectionCode') then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RELEASE_NOT_VERIFIED' using errcode='42501';
 end if;
 select * into r from executive_visuals.video_transformation_credit_reservations where task_id=p_task_id for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_MISSING' using errcode='42501'; end if;
 if r.state='released' then
  if r.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RELEASE_CONFLICT' using errcode='23505'; end if;
  select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=t.owner_id;
  return query select balance_now,r.settlement_ledger_id,true; return;
 end if;
 if r.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_NOT_ACTIVE' using errcode='40001'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(t.owner_id,r.reserved_credits,'transformation_refund',p_task_id,
  'transformation-release:'||p_task_id::text,'Verified non-submitted transformation credit release',p_evidence)
 returning id into ledger_id;
 update executive_visuals.video_transformation_credit_reservations set state='released',
  actual_amount_micros=0,actual_credits=0,settlement_ledger_id=ledger_id,evidence=p_evidence,settled_at=clock_timestamp()
 where task_id=p_task_id;
 select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=t.owner_id;
 return query select balance_now,ledger_id,false;
end $$;

-- The old approval RPC is deliberately not available to the API role: new approvals
-- must persist the same commercial credit-policy snapshot used at final settlement.
revoke all on function executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text) from public,executive_visuals_api_login;
revoke all on function executive_visuals.approve_video_transformation_plan_v2(uuid,uuid,bigint,bigint,text,text,text,bigint,bigint,text,bigint) from public;
grant execute on function executive_visuals.approve_video_transformation_plan_v2(uuid,uuid,bigint,bigint,text,text,text,bigint,bigint,text,bigint) to executive_visuals_api_login;
revoke all on function executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,text,text,text) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,bigint,text,jsonb) from public;
revoke all on function executive_visuals.release_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,jsonb) from public;
grant execute on function executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,text,text,text) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,bigint,text,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,jsonb) to executive_visuals_worker_login;
revoke all on executive_visuals.video_transformation_credit_reservations,executive_visuals.video_transformation_cost_ledger from public;
revoke all on function executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.list_video_transformation_plans_v1(uuid,uuid) from public;
grant execute on function executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid) to executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.list_video_transformation_plans_v1(uuid,uuid) to executive_visuals_api_login;

commit;

  or p_capability is null or char_length(btrim(p_capability)) not between 1 and 120
  or p_estimated_customer_credits is null or p_estimated_customer_credits<1 or p_estimated_customer_credits>100000000
  or p_approved_customer_credits is null or p_approved_customer_credits<p_estimated_customer_credits
  or p_approved_customer_credits>100000000
  or p_customer_credit_policy_version is null or char_length(btrim(p_customer_credit_policy_version)) not between 1 and 80
  or p_customer_credits_per_usd is null or p_customer_credits_per_usd not between 1 and 1000000 then
  raise exception 'VIDEO_TRANSFORMATION_APPROVAL_INVALID' using errcode='22023';
 end if;
 expected_estimated:=ceil(p_estimated_cost_micros::numeric*p_customer_credits_per_usd/1000000)::bigint;
 expected_approved:=ceil(p_approved_budget_micros::numeric*p_customer_credits_per_usd/1000000)::bigint;
 if p_estimated_customer_credits<>expected_estimated or p_approved_customer_credits<>expected_approved then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_CREDIT_QUOTE_MISMATCH' using errcode='22023';
 end if;
 select * into p from executive_visuals.video_transformation_plans
  where id=p_plan_id and owner_id=p_owner_id for update;
 if not found or p.status<>'draft' then raise exception 'VIDEO_TRANSFORMATION_PLAN_NOT_APPROVABLE' using errcode='40001'; end if;
 approval:=gen_random_uuid();
 update executive_visuals.video_transformation_plans set status='approved',approval_id=approval,
  estimated_cost_micros=p_estimated_cost_micros,approved_budget_micros=p_approved_budget_micros,
  currency=p_currency,adapter_id=p_adapter_id,capability=p_capability,approved_at=clock_timestamp(),
  estimated_customer_credits=p_estimated_customer_credits,approved_customer_credits=p_approved_customer_credits,
  customer_credit_policy_version=p_customer_credit_policy_version,customer_credits_per_usd=p_customer_credits_per_usd,
  updated_at=clock_timestamp()
 where id=p_plan_id;
 return jsonb_build_object('id',p_plan_id,'ownerId',p_owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,'status','approved',
  'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,'requestHash',p.request_hash,
  'approval',jsonb_build_object('id',approval,'estimatedCostMicros',p_estimated_cost_micros,
   'approvedBudgetMicros',p_approved_budget_micros,'currency',p_currency,'adapterId',p_adapter_id,
   'capability',p_capability,'approvedAt',clock_timestamp(),
   'estimatedCustomerCredits',p_estimated_customer_credits,'approvedCustomerCredits',p_approved_customer_credits,
   'customerCreditPolicyVersion',p_customer_credit_policy_version,'customerCreditsPerUsd',p_customer_credits_per_usd));
end $$;

create or replace function executive_visuals.get_video_transformation_plan_v1(p_plan_id uuid,p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $$
 select jsonb_build_object('id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,'status',p.status,
  'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,'requestHash',p.request_hash,
  'approval',case when p.approval_id is null then null else jsonb_build_object('id',p.approval_id,
   'estimatedCostMicros',p.estimated_cost_micros,'approvedBudgetMicros',p.approved_budget_micros,
   'currency',p.currency,'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at,
   'estimatedCustomerCredits',p.estimated_customer_credits,'approvedCustomerCredits',p.approved_customer_credits,
   'customerCreditPolicyVersion',p.customer_credit_policy_version,'customerCreditsPerUsd',p.customer_credits_per_usd) end)
 from executive_visuals.video_transformation_plans p
 where p.id=p_plan_id and p.owner_id=p_owner_id and p.project_id=p_project_id;
$$;

create or replace function executive_visuals.list_video_transformation_plans_v1(p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $$
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,
  'status',p.status,'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,
  'requestHash',p.request_hash,'approval',case when p.approval_id is null then null else jsonb_build_object(
   'id',p.approval_id,'estimatedCostMicros',p.estimated_cost_micros,'approvedBudgetMicros',p.approved_budget_micros,
   'currency',p.currency,'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at,
   'estimatedCustomerCredits',p.estimated_customer_credits,'approvedCustomerCredits',p.approved_customer_credits,
   'customerCreditPolicyVersion',p.customer_credit_policy_version,'customerCreditsPerUsd',p.customer_credits_per_usd) end
 ) order by p.created_at desc),'[]'::jsonb)
 from (select * from executive_visuals.video_transformation_plans
  where owner_id=p_owner_id and project_id=p_project_id order by created_at desc limit 100) p;
$$;

create or replace function executive_visuals.reserve_video_transformation_customer_credits_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_owner_id uuid,p_project_id uuid,
 p_provider text,p_model text,p_idempotency_key text
) returns table(reservation_id uuid,ledger_entry_id uuid,available_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 p executive_visuals.video_transformation_plans%rowtype; r executive_visuals.video_transformation_credit_reservations%rowtype;
 balance_now bigint; ledger_id uuid; reservation_uuid uuid; expected_key text;
begin
 if p_task_id is null or p_job_id is null or p_owner_id is null or p_project_id is null
  or p_provider is null or char_length(p_provider) not between 1 and 100
  or p_model is null or char_length(p_model) not between 1 and 160
  or p_idempotency_key is null or char_length(p_idempotency_key) not between 1 and 200 then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and status='processing'
  and job_type='video.transform' and owner_id=p_owner_id and project_id=p_project_id
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID' using errcode='42501'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=p_owner_id and project_id=p_project_id for update;
 if not found or t.state not in ('reserved','submitting','submitted','processing') then
  raise exception 'VIDEO_TRANSFORMATION_TASK_NOT_RESERVABLE' using errcode='40001';
 end if;
 select * into p from executive_visuals.video_transformation_plans where id=t.plan_id
  and owner_id=p_owner_id and project_id=p_project_id for update;
 if not found or p.approval_id is null or p.status not in ('approved','queued','running')
  or p.approved_customer_credits is null or p.customer_credits_per_usd is null
  or p.customer_credit_policy_version is null or p.currency<>'USD' then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_CREDIT_APPROVAL_MISSING' using errcode='42501';
 end if;
 if lower(split_part(p.adapter_id,':',1))<>lower(p_provider)
  or lower(split_part(p.adapter_id,':',2))<>lower(p_model) then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_PROVIDER_SCOPE_MISMATCH' using errcode='42501';
 end if;
 expected_key:='video-transformation:'||p_task_id::text;
 if p_idempotency_key<>expected_key then raise exception 'VIDEO_TRANSFORMATION_CREDIT_IDEMPOTENCY_INVALID' using errcode='22023'; end if;
 select * into r from executive_visuals.video_transformation_credit_reservations where task_id=p_task_id for update;
 if found then
  if r.job_id<>p_job_id or r.owner_id<>p_owner_id or r.project_id<>p_project_id or
   r.provider<>p_provider or r.model<>p_model or r.reserved_credits<>p.approved_customer_credits or
   r.reserved_amount_micros<>p.approved_budget_micros or r.idempotency_key<>p_idempotency_key then
   raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_CONFLICT' using errcode='23505';
  end if;
  select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select r.id,r.reservation_ledger_id,balance_now,true; return;
 end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=p_owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE' using errcode='42501'; end if;
 select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 if balance_now<p.approved_customer_credits then raise exception 'BILLING_INSUFFICIENT_CREDITS' using errcode='22023'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(p_owner_id,-p.approved_customer_credits,'transformation_reserve',p_task_id,
  'transformation-reserve:'||p_task_id::text,'Video transformation customer-credit reservation',
  jsonb_build_object('jobId',p_job_id,'taskId',p_task_id,'provider',p_provider,'model',p_model,
   'approvedBudgetMicros',p.approved_budget_micros,'policyVersion',p.customer_credit_policy_version))
 returning id into ledger_id;
 insert into executive_visuals.video_transformation_credit_reservations(
  task_id,job_id,owner_id,project_id,provider,model,currency,reserved_amount_micros,reserved_credits,
  idempotency_key,reservation_ledger_id
 ) values(p_task_id,p_job_id,p_owner_id,p_project_id,p_provider,p_model,p.currency,p.approved_budget_micros,
  p.approved_customer_credits,p_idempotency_key,ledger_id) returning id into reservation_uuid;
 select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 return query select reservation_uuid,ledger_id,balance_now,false;
end $$;

create or replace function executive_visuals.settle_video_transformation_customer_credits_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_actual_cost_micros bigint,
 p_currency text,p_evidence jsonb
) returns table(balance bigint,ledger_entry_id uuid,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 p executive_visuals.video_transformation_plans%rowtype; r executive_visuals.video_transformation_credit_reservations%rowtype;
 expected_credits bigint; delta bigint; balance_now bigint; ledger_id uuid; provider_task text; evidence_ref text;
begin
 if p_task_id is null or p_job_id is null or p_actual_cost_micros is null or p_actual_cost_micros<0
  or p_currency is null or p_currency<>'USD' or jsonb_typeof(coalesce(p_evidence,'{}'::jsonb))<>'object' then
  raise exception 'VIDEO_TRANSFORMATION_CUSTOMER_SETTLEMENT_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and status='processing'
  and job_type='video.transform' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID' using errcode='42501'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state<>'succeeded' or t.actual_cost_micros<>p_actual_cost_micros or t.currency<>p_currency then
  raise exception 'VIDEO_TRANSFORMATION_TASK_COST_NOT_FINAL' using errcode='40001';
 end if;
 select * into p from executive_visuals.video_transformation_plans where id=t.plan_id
  and owner_id=t.owner_id and project_id=t.project_id for update;
 select * into r from executive_visuals.video_transformation_credit_reservations where task_id=p_task_id
  and job_id=p_job_id and owner_id=t.owner_id for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_MISSING' using errcode='42501'; end if;
 if r.state='settled' then
  if r.actual_amount_micros<>p_actual_cost_micros or r.evidence<>p_evidence then
   raise exception 'VIDEO_TRANSFORMATION_CREDIT_SETTLEMENT_CONFLICT' using errcode='23505';
  end if;
  select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=t.owner_id;
  return query select balance_now,r.settlement_ledger_id,true; return;
 end if;
 if r.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_NOT_ACTIVE' using errcode='40001'; end if;
 if p_actual_cost_micros>r.reserved_amount_micros or p.customer_credits_per_usd is null then
  raise exception 'VIDEO_TRANSFORMATION_ACTUAL_COST_EXCEEDS_APPROVAL' using errcode='22023';
 end if;
 expected_credits:=ceil(p_actual_cost_micros::numeric*p.customer_credits_per_usd/1000000)::bigint;
 delta:=r.reserved_credits-expected_credits;
 if delta<0 then raise exception 'VIDEO_TRANSFORMATION_ACTUAL_CREDITS_EXCEED_RESERVATION' using errcode='22023'; end if;
 provider_task:=coalesce(p_evidence->>'providerTaskId','');
 evidence_ref:=coalesce(p_evidence->>'evidenceReference','');
 if coalesce(p_evidence->>'provider','')<>r.provider or coalesce(p_evidence->>'model','')<>r.model
  or provider_task='' or provider_task<>t.provider_task_id or evidence_ref='' or evidence_ref<>t.cost_evidence_id
  or coalesce(p_evidence->>'evidenceType','') not in ('provider_task_receipt','provider_invoice','provider_usage_reconciliation')
  or coalesce(p_evidence->>'evidenceId','')='' then
  raise exception 'VIDEO_TRANSFORMATION_COST_EVIDENCE_INVALID' using errcode='22023';
 end if;
 insert into executive_visuals.video_transformation_cost_ledger(
  task_id,job_id,owner_id,project_id,provider,model,provider_task_id,currency,
  reserved_amount_micros,actual_amount_micros,evidence_reference,idempotency_key
 ) values(p_task_id,p_job_id,t.owner_id,t.project_id,r.provider,r.model,provider_task,p_currency,
  r.reserved_amount_micros,p_actual_cost_micros,evidence_ref,'video-transformation-cost:'||p_task_id::text);
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(t.owner_id,delta,case when delta=0 then 'transformation_settlement' else 'transformation_refund' end,
  p_task_id,'transformation-settle:'||p_task_id::text,'Verified video transformation customer-credit settlement',p_evidence)
 returning id into ledger_id;
 update executive_visuals.video_transformation_credit_reservations set state='settled',
  actual_amount_micros=p_actual_cost_micros,actual_credits=expected_credits,settlement_ledger_id=ledger_id,
  evidence=p_evidence,settled_at=clock_timestamp() where task_id=p_task_id;
 select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=t.owner_id;
 return query select balance_now,ledger_id,false;
end $$;

create or replace function executive_visuals.release_video_transformation_customer_credits_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_evidence jsonb
) returns table(balance bigint,ledger_entry_id uuid,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 r executive_visuals.video_transformation_credit_reservations%rowtype; balance_now bigint; ledger_id uuid;
begin
 if p_task_id is null or p_job_id is null or jsonb_typeof(coalesce(p_evidence,'{}'::jsonb))<>'object'
  or coalesce(p_evidence->>'evidenceType','')<>'verified_no_submission'
  or coalesce(p_evidence->>'evidenceId','')<>('provider-rejection:'||p_task_id::text)
  or coalesce(p_evidence->>'evidenceReference','')<>'provider-rejection:'||p_task_id::text
  or coalesce(p_evidence->>'providerRejectionCode','')='' then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RELEASE_EVIDENCE_INVALID' using errcode='22023';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and status='processing'
  and job_type='video.transform' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID' using errcode='42501'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.provider_task_id is not null or t.state<>'failed'
  or t.error_code not like 'VIDEO_TRANSFORM_PROVIDER_REJECTED:%'
  or substring(t.error_code from length('VIDEO_TRANSFORM_PROVIDER_REJECTED:')+1)<>(p_evidence->>'providerRejectionCode') then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RELEASE_NOT_VERIFIED' using errcode='42501';
 end if;
 select * into r from executive_visuals.video_transformation_credit_reservations where task_id=p_task_id for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_MISSING' using errcode='42501'; end if;
 if r.state='released' then
  if r.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RELEASE_CONFLICT' using errcode='23505'; end if;
  select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=t.owner_id;
  return query select balance_now,r.settlement_ledger_id,true; return;
 end if;
 if r.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_NOT_ACTIVE' using errcode='40001'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(t.owner_id,r.reserved_credits,'transformation_refund',p_task_id,
  'transformation-release:'||p_task_id::text,'Verified non-submitted transformation credit release',p_evidence)
 returning id into ledger_id;
 update executive_visuals.video_transformation_credit_reservations set state='released',
  actual_amount_micros=0,actual_credits=0,settlement_ledger_id=ledger_id,evidence=p_evidence,settled_at=clock_timestamp()
 where task_id=p_task_id;
 select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=t.owner_id;
 return query select balance_now,ledger_id,false;
end $$;

-- The old approval RPC is deliberately not available to the API role: new approvals
-- must persist the same commercial credit-policy snapshot used at final settlement.
revoke all on function executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text) from public,executive_visuals_api_login;
revoke all on function executive_visuals.approve_video_transformation_plan_v2(uuid,uuid,bigint,bigint,text,text,text,bigint,bigint,text,bigint) from public;
grant execute on function executive_visuals.approve_video_transformation_plan_v2(uuid,uuid,bigint,bigint,text,text,text,bigint,bigint,text,bigint) to executive_visuals_api_login;
revoke all on function executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,text,text,text) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,bigint,text,jsonb) from public;
revoke all on function executive_visuals.release_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,jsonb) from public;
grant execute on function executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,text,text,text) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,bigint,text,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,jsonb) to executive_visuals_worker_login;
revoke all on executive_visuals.video_transformation_credit_reservations,executive_visuals.video_transformation_cost_ledger from public;
revoke all on function executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.list_video_transformation_plans_v1(uuid,uuid) from public;
grant execute on function executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid) to executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.list_video_transformation_plans_v1(uuid,uuid) to executive_visuals_api_login;

commit;
