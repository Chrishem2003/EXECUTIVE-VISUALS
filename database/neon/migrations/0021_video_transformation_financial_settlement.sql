-- Batch 200: customer-credit reservations and immutable provider-cost settlement for video.transform jobs.
-- Source-controlled only. Apply to isolated Neon staging after explicit approval.
-- Reuses the append-only customer wallet; never applies or provisions this migration automatically.
begin;

create table executive_visuals.video_transformation_financial_reservations (
 id uuid primary key default gen_random_uuid(),
 job_id uuid not null unique references executive_visuals.jobs(id) on delete restrict,
 task_id uuid not null unique references executive_visuals.video_transformation_tasks(id) on delete restrict,
 plan_id uuid not null references executive_visuals.video_transformation_plans(id) on delete restrict,
 owner_id uuid not null,
 project_id uuid not null,
 adapter_id text not null check(char_length(adapter_id) between 1 and 80),
 provider text not null check(char_length(provider) between 1 and 100),
 model text not null check(char_length(model) between 1 and 160),
 currency text not null check(currency ~ '^[A-Z]{3}$'),
 reserved_amount_micros bigint not null check(reserved_amount_micros>0),
 actual_amount_micros bigint check(actual_amount_micros is null or actual_amount_micros>=0),
 policy_id uuid not null references executive_visuals.video_generation_budget_policies(id) on delete restrict,
 reserved_amount numeric(14,6) not null check(reserved_amount>0),
 credit_reservation_id uuid not null unique references executive_visuals.billing_credit_reservations(id) on delete restrict,
 reserved_credits bigint not null check(reserved_credits>0),
 actual_credits bigint check(actual_credits is null or actual_credits>=0),
 state text not null default 'reserved' check(state in ('reserved','settled','released')),
 idempotency_key text not null unique check(char_length(idempotency_key) between 1 and 200),
 quote_evidence jsonb not null check(jsonb_typeof(quote_evidence)='object'),
 settlement_evidence jsonb not null default '{}'::jsonb check(jsonb_typeof(settlement_evidence)='object'),
 created_at timestamptz not null default clock_timestamp(),
 settled_at timestamptz
);
create index ev_transform_financial_owner_created
 on executive_visuals.video_transformation_financial_reservations(owner_id,created_at desc);

create table executive_visuals.video_transformation_cost_ledger (
 id uuid primary key default gen_random_uuid(),
 job_id uuid not null unique references executive_visuals.jobs(id) on delete restrict,
 reservation_id uuid not null unique references executive_visuals.video_transformation_financial_reservations(id) on delete restrict,
 task_id uuid not null unique references executive_visuals.video_transformation_tasks(id) on delete restrict,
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
 evidence jsonb not null check(jsonb_typeof(evidence)='object'),
 created_at timestamptz not null default clock_timestamp()
);
create index ev_transform_cost_owner_created
 on executive_visuals.video_transformation_cost_ledger(owner_id,created_at desc);

create table executive_visuals.video_transformation_settlement_receipts (
 id uuid primary key default gen_random_uuid(),
 job_id uuid not null unique references executive_visuals.jobs(id) on delete restrict,
 reservation_id uuid not null unique references executive_visuals.video_transformation_financial_reservations(id) on delete restrict,
 ledger_entry_id uuid references executive_visuals.billing_credit_ledger(id) on delete restrict,
 idempotency_key text not null unique,
 action text not null check(action in ('settled','released')),
 provider_task_id text,
 actual_amount_micros bigint not null check(actual_amount_micros>=0),
 actual_credits bigint not null check(actual_credits>=0),
 evidence jsonb not null check(jsonb_typeof(evidence)='object'),
 created_at timestamptz not null default clock_timestamp()
);

drop trigger if exists ev_neon_transform_cost_immutable on executive_visuals.video_transformation_cost_ledger;
create trigger ev_neon_transform_cost_immutable before update or delete on executive_visuals.video_transformation_cost_ledger
for each row execute function executive_visuals.reject_financial_ledger_mutation_v1();
drop trigger if exists ev_neon_transform_settlement_immutable on executive_visuals.video_transformation_settlement_receipts;
create trigger ev_neon_transform_settlement_immutable before update or delete on executive_visuals.video_transformation_settlement_receipts
for each row execute function executive_visuals.reject_financial_ledger_mutation_v1();

create or replace function executive_visuals.reserve_video_transformation_customer_credits_v1(
 p_job_id uuid,p_task_id uuid,p_worker_id text,p_lease_token uuid,p_plan_id uuid,
 p_owner_id uuid,p_project_id uuid,p_adapter_id text,p_provider text,p_model text,
 p_currency text,p_reserved_amount_micros bigint,p_reserved_credits bigint,
 p_idempotency_key text,p_quote_evidence jsonb
) returns table(reservation_id uuid,credit_reservation_id uuid,available_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; p executive_visuals.video_transformation_plans%rowtype;
 t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype;
 cr executive_visuals.billing_credit_reservations%rowtype;
 policy_row executive_visuals.video_generation_budget_policies%rowtype;
 balance_now bigint; reserved_now bigint; credit_id uuid; financial_id uuid; provider_amount numeric(14,6);
begin
 if p_job_id is null or p_task_id is null or p_plan_id is null or p_owner_id is null or p_project_id is null
  or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null
  or p_adapter_id is null or char_length(btrim(p_adapter_id)) not between 1 and 80
  or p_provider is null or char_length(btrim(p_provider)) not between 1 and 100
  or p_model is null or char_length(btrim(p_model)) not between 1 and 160
  or p_currency is null or char_length(p_currency)<>3 or p_currency !~ '^[A-Z]{3}' or p_reserved_amount_micros is null or p_reserved_amount_micros<=0
  or p_reserved_credits is null or p_reserved_credits<=0 or p_reserved_credits>100000000
  or p_idempotency_key is null or char_length(p_idempotency_key) not between 1 and 200
  or p_quote_evidence is null or jsonb_typeof(p_quote_evidence)<>'object' or octet_length(p_quote_evidence::text)>8000 then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_ARGUMENTS_INVALID';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id
  and project_id=p_project_id and job_type='video.transform' and status='processing'
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LEASE_INVALID'; end if;
 if j.input->>'planId'<>p_plan_id::text or j.input->>'adapterId'<>p_adapter_id
  or p_adapter_id not like p_provider||':%' then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_JOB_SCOPE_INVALID';
 end if;
 select * into p from executive_visuals.video_transformation_plans
  where id=p_plan_id and owner_id=p_owner_id and project_id=p_project_id for update;
 if p.id is null or p.status not in ('approved','queued','running') or p.adapter_id<>p_adapter_id
  or p.currency<>p_currency or p.approved_budget_micros<>p_reserved_amount_micros then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_APPROVAL_MISMATCH';
 end if;
 select * into t from executive_visuals.video_transformation_tasks
  where id=p_task_id and job_id=p_job_id and plan_id=p_plan_id and owner_id=p_owner_id
   and project_id=p_project_id and request_hash=p.request_hash and adapter_id=p_adapter_id for update;
 if t.id is null or t.state not in ('reserved','submitting','submitted','processing','succeeded') then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_TASK_MISMATCH';
 end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where job_id=p_job_id for update;
 if fr.id is not null then
  if fr.task_id<>p_task_id or fr.plan_id<>p_plan_id or fr.owner_id<>p_owner_id
   or fr.adapter_id<>p_adapter_id or fr.provider<>p_provider or fr.model<>p_model
   or fr.currency<>p_currency or fr.reserved_amount_micros<>p_reserved_amount_micros
   or fr.reserved_credits<>p_reserved_credits or fr.idempotency_key<>p_idempotency_key
   or fr.quote_evidence<>p_quote_evidence or fr.state='released' then
   raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_IDEMPOTENCY_CONFLICT';
  end if;
  select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  select coalesce(sum(reserved_credits),0) into reserved_now from executive_visuals.billing_credit_reservations where owner_id=p_owner_id and state='reserved';
  return query select fr.id,fr.credit_reservation_id,balance_now-reserved_now,true;
  return;
 end if;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if cr.id is not null then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_CONFLICT'; end if;
 insert into executive_visuals.billing_credit_accounts(owner_id) values(p_owner_id) on conflict(owner_id) do nothing;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=p_owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 provider_amount:=p_reserved_amount_micros::numeric/1000000;
 select * into policy_row from executive_visuals.video_generation_budget_policies
  where owner_id=p_owner_id and project_id is not distinct from j.project_id
   and provider=p_provider and model=p_model for update;
 if policy_row.id is null or not policy_row.enabled or policy_row.currency<>p_currency then
  raise exception 'VIDEO_TRANSFORMATION_BUDGET_POLICY_DISABLED_OR_MISSING';
 end if;
 if provider_amount>policy_row.max_per_job_amount
  or policy_row.reserved_amount+policy_row.spent_amount+provider_amount>policy_row.spend_limit_amount then
  raise exception 'VIDEO_TRANSFORMATION_BUDGET_LIMIT_EXCEEDED';
 end if;
 if policy_row.rolling_24h_request_limit>0 and
  (select count(*) from executive_visuals.video_generation_usage_reservations u
   where u.owner_id=p_owner_id and u.provider=p_provider and u.model=p_model
    and u.created_at>clock_timestamp()-interval '24 hours')>=policy_row.rolling_24h_request_limit then
  raise exception 'VIDEO_TRANSFORMATION_BUDGET_ROLLING_REQUEST_LIMIT';
 end if;
 select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 select coalesce(sum(reserved_credits),0) into reserved_now from executive_visuals.billing_credit_reservations where owner_id=p_owner_id and state='reserved';
 if balance_now-reserved_now<p_reserved_credits then raise exception 'BILLING_INSUFFICIENT_CREDITS'; end if;
 insert into executive_visuals.billing_credit_reservations(owner_id,job_id,idempotency_key,reserved_credits)
 values(p_owner_id,p_job_id,p_idempotency_key,p_reserved_credits) returning id into credit_id;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(p_owner_id,-p_reserved_credits,'generation_reserve',p_job_id,'credit-reserve:'||p_idempotency_key,
  'Video transformation customer-credit reservation',p_quote_evidence);
 insert into executive_visuals.video_transformation_financial_reservations(
  job_id,task_id,plan_id,owner_id,project_id,adapter_id,provider,model,currency,
  reserved_amount_micros,policy_id,reserved_amount,credit_reservation_id,reserved_credits,idempotency_key,quote_evidence
 ) values(p_job_id,p_task_id,p_plan_id,p_owner_id,p_project_id,p_adapter_id,p_provider,p_model,p_currency,
  p_reserved_amount_micros,policy_row.id,provider_amount,credit_id,p_reserved_credits,p_idempotency_key,p_quote_evidence)
 returning id into financial_id;
 insert into executive_visuals.video_generation_usage_reservations(job_id,owner_id,provider,model,capability)
 values(p_job_id,p_owner_id,p_provider,p_model,'video.transform');
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount+provider_amount,updated_at=clock_timestamp()
  where id=policy_row.id;
 update executive_visuals.video_transformation_plans set status='running',updated_at=clock_timestamp()
  where id=p_plan_id and status in ('approved','queued');
 return query select financial_id,credit_id,balance_now-reserved_now-p_reserved_credits,false;
end $$;

create or replace function executive_visuals.settle_video_transformation_customer_credits_v1(
 p_job_id uuid,p_task_id uuid,p_worker_id text,p_lease_token uuid,p_owner_id uuid,p_project_id uuid,
 p_actual_amount_micros bigint,p_actual_credits bigint,p_evidence jsonb
) returns table(settlement_id uuid,ledger_entry_id uuid,balance bigint,adjustment bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype;
 cr executive_visuals.billing_credit_reservations%rowtype;
 policy_row executive_visuals.video_generation_budget_policies%rowtype;
 prior executive_visuals.video_transformation_settlement_receipts%rowtype;
 delta bigint; current_balance bigint; ledger_id uuid; receipt_id uuid;
begin
 if p_job_id is null or p_task_id is null or p_owner_id is null or p_project_id is null
  or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null
  or p_actual_amount_micros is null or p_actual_amount_micros<0
  or p_actual_credits is null or p_actual_credits<0 or p_actual_credits>1000000000
  or jsonb_typeof(coalesce(p_evidence,'{}'::jsonb))<>'object' or octet_length(p_evidence::text)>8000 then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_SETTLEMENT_ARGUMENTS_INVALID';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id
  and project_id=p_project_id and job_type='video.transform' and status='processing'
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=p_owner_id and project_id=p_project_id and state='succeeded' for update;
 if t.id is null or p_actual_amount_micros<>t.actual_cost_micros
  or coalesce(p_evidence->>'providerTaskId','')<>coalesce(t.provider_task_id,'')
  or coalesce(p_evidence->>'provider','')<>coalesce(t.provider,'')
  or coalesce(p_evidence->>'model','')<>coalesce(t.model,'')
  or coalesce(p_evidence->>'evidenceReference','')<>coalesce(t.cost_evidence_id,'')
  or coalesce(p_evidence->>'evidenceId','')<>coalesce(t.cost_evidence_id,'')
  or coalesce(p_evidence->>'evidenceType','')<>'provider_usage_reconciliation' then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_COST_EVIDENCE_MISMATCH';
 end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where job_id=p_job_id and task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id and owner_id=p_owner_id for update;
 if fr.id is null or cr.id is null or fr.owner_id<>p_owner_id or fr.project_id<>p_project_id
  or fr.provider<>t.provider or fr.model<>t.model or fr.currency<>t.currency
  or p_actual_amount_micros>fr.reserved_amount_micros or p_actual_credits>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_MISMATCH';
 end if;
 select * into policy_row from executive_visuals.video_generation_budget_policies where id=fr.policy_id for update;
 if policy_row.id is null or policy_row.reserved_amount<fr.reserved_amount then
  raise exception 'VIDEO_TRANSFORMATION_BUDGET_RESERVATION_CORRUPT';
 end if;
 select * into prior from executive_visuals.video_transformation_settlement_receipts where job_id=p_job_id for update;
 if prior.id is not null then
  if prior.action<>'settled' or prior.actual_amount_micros<>p_actual_amount_micros
   or prior.actual_credits<>p_actual_credits or prior.provider_task_id<>t.provider_task_id
   or prior.evidence<>p_evidence then
   raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_REPLAY_CONFLICT';
  end if;
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select prior.id,prior.ledger_entry_id,current_balance,cr.reserved_credits-cr.actual_credits,true;
  return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_STATE_INVALID'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=p_owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 delta:=cr.reserved_credits-p_actual_credits;
 if delta<>0 then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(p_owner_id,delta,case when delta>0 then 'generation_refund' else 'generation_settlement' end,
   p_job_id,'credit-finalize:'||cr.id::text,'Verified video transformation customer-credit settlement',p_evidence)
  returning id into ledger_id;
 end if;
 insert into executive_visuals.video_transformation_cost_ledger(
  job_id,reservation_id,task_id,owner_id,project_id,provider,model,provider_task_id,currency,
  reserved_amount_micros,actual_amount_micros,evidence_reference,idempotency_key,evidence
 ) values(p_job_id,fr.id,p_task_id,p_owner_id,p_project_id,fr.provider,fr.model,t.provider_task_id,fr.currency,
  fr.reserved_amount_micros,p_actual_amount_micros,t.cost_evidence_id,'video-transformation-cost:'||p_job_id::text,p_evidence);
 insert into executive_visuals.video_transformation_settlement_receipts(
  job_id,reservation_id,ledger_entry_id,idempotency_key,action,provider_task_id,actual_amount_micros,actual_credits,evidence
 ) values(p_job_id,fr.id,ledger_id,'video-transformation-settlement:'||p_job_id::text,'settled',
  t.provider_task_id,p_actual_amount_micros,p_actual_credits,p_evidence) returning id into receipt_id;
 update executive_visuals.billing_credit_reservations set actual_credits=p_actual_credits,state='settled',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount_micros=p_actual_amount_micros,
  actual_credits=p_actual_credits,state='settled',settlement_evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  spent_amount=spent_amount+(p_actual_amount_micros::numeric/1000000),updated_at=clock_timestamp() where id=fr.policy_id;
 select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 return query select receipt_id,ledger_id,current_balance,delta,false;
end $$;

create or replace function executive_visuals.release_unsubmitted_video_transformation_credits_v1(
 p_job_id uuid,p_worker_id text,p_lease_token uuid,p_owner_id uuid,p_project_id uuid,p_evidence jsonb
) returns table(release_id uuid,released boolean,balance bigint)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 policy_row executive_visuals.video_generation_budget_policies%rowtype;
 receipt executive_visuals.video_transformation_settlement_receipts%rowtype; ledger_id uuid; receipt_id uuid; current_balance bigint;
begin
 if p_job_id is null or p_owner_id is null or p_project_id is null or p_worker_id is null
  or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null
  or coalesce(p_evidence->>'evidenceType','')<>'verified_no_submission'
  or coalesce(p_evidence->>'evidenceId','')='' or coalesce(p_evidence->>'evidenceReference','')=''
  or jsonb_typeof(coalesce(p_evidence,'{}'::jsonb))<>'object' then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RELEASE_ARGUMENTS_INVALID';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id and project_id=p_project_id
  and job_type='video.transform' and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where job_id=p_job_id and owner_id=p_owner_id for update;
 select * into fr from executive_visuals.video_transformation_financial_reservations where job_id=p_job_id for update;
 if fr.id is null then
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select null::uuid,false,current_balance; return;
 end if;
 if t.id is null or t.state<>'failed' or t.provider_task_id is not null or fr.state<>'reserved' then
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select null::uuid,false,current_balance; return;
 end if;
 select * into cr from executive_visuals.billing_credit_reservations where id=fr.credit_reservation_id for update;
 if cr.id is null or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RELEASE_STATE_INVALID'; end if;
 select * into policy_row from executive_visuals.video_generation_budget_policies where id=fr.policy_id for update;
 if policy_row.id is null or policy_row.reserved_amount<fr.reserved_amount then
  raise exception 'VIDEO_TRANSFORMATION_BUDGET_RESERVATION_CORRUPT';
 end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=p_owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(p_owner_id,cr.reserved_credits,'generation_refund',p_job_id,'credit-release:'||cr.id::text,
  'Transformation credits released after verified no-submission failure',p_evidence) returning id into ledger_id;
 insert into executive_visuals.video_transformation_settlement_receipts(
  job_id,reservation_id,ledger_entry_id,idempotency_key,action,actual_amount_micros,actual_credits,evidence
 ) values(p_job_id,fr.id,ledger_id,'video-transformation-release:'||p_job_id::text,'released',0,0,p_evidence)
 returning id into receipt_id;
 update executive_visuals.billing_credit_reservations set actual_credits=0,state='released',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount_micros=0,
  actual_credits=0,state='released',settlement_evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,updated_at=clock_timestamp()
  where id=fr.policy_id;
 delete from executive_visuals.video_generation_usage_reservations where job_id=p_job_id and capability='video.transform';
 select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 return query select receipt_id,true,current_balance;
end $$;

create or replace function executive_visuals.get_video_transformation_financial_readiness_v1()
returns table(reservation_table_ready boolean,cost_ledger_ready boolean,settlement_receipt_ready boolean,
 reserve_rpc_ready boolean,settle_rpc_ready boolean,release_rpc_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.video_transformation_financial_reservations') is not null,
 to_regclass('executive_visuals.video_transformation_cost_ledger') is not null,
 to_regclass('executive_visuals.video_transformation_settlement_receipts') is not null,
 to_regprocedure('executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,uuid,text,text,text,text,bigint,bigint,text,jsonb)') is not null,
 to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,jsonb)') is not null,
 to_regprocedure('executive_visuals.release_unsubmitted_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb)') is not null;
$$;

revoke all on executive_visuals.video_transformation_financial_reservations,
 executive_visuals.video_transformation_cost_ledger,
 executive_visuals.video_transformation_settlement_receipts from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,uuid,text,text,text,text,bigint,bigint,text,jsonb) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,jsonb) from public;
revoke all on function executive_visuals.release_unsubmitted_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb) from public;
revoke all on function executive_visuals.get_video_transformation_financial_readiness_v1() from public;
grant execute on function executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,uuid,text,text,text,text,bigint,bigint,text,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_unsubmitted_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_financial_readiness_v1() to executive_visuals_worker_login;

commit;
 or p_reserved_amount_micros is null or p_reserved_amount_micros<=0
  or p_reserved_credits is null or p_reserved_credits<=0 or p_reserved_credits>100000000
  or p_idempotency_key is null or char_length(p_idempotency_key) not between 1 and 200
  or jsonb_typeof(coalesce(p_quote_evidence,'{}'::jsonb))<>'object' then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_ARGUMENTS_INVALID';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id
  and project_id=p_project_id and job_type='video.transform' and status='processing'
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LEASE_INVALID'; end if;
 if j.input->>'planId'<>p_plan_id::text or j.input->>'adapterId'<>p_adapter_id
  or p_adapter_id not like p_provider||':%' then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_JOB_SCOPE_INVALID';
 end if;
 select * into p from executive_visuals.video_transformation_plans
  where id=p_plan_id and owner_id=p_owner_id and project_id=p_project_id for update;
 if p.id is null or p.status not in ('approved','queued','running') or p.adapter_id<>p_adapter_id
  or p.currency<>p_currency or p.approved_budget_micros<>p_reserved_amount_micros then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_APPROVAL_MISMATCH';
 end if;
 select * into t from executive_visuals.video_transformation_tasks
  where id=p_task_id and job_id=p_job_id and plan_id=p_plan_id and owner_id=p_owner_id
   and project_id=p_project_id and request_hash=p.request_hash and adapter_id=p_adapter_id for update;
 if t.id is null or t.state not in ('reserved','submitting','submitted','processing','succeeded') then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_TASK_MISMATCH';
 end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where job_id=p_job_id for update;
 if fr.id is not null then
  if fr.task_id<>p_task_id or fr.plan_id<>p_plan_id or fr.owner_id<>p_owner_id
   or fr.adapter_id<>p_adapter_id or fr.provider<>p_provider or fr.model<>p_model
   or fr.currency<>p_currency or fr.reserved_amount_micros<>p_reserved_amount_micros
   or fr.reserved_credits<>p_reserved_credits or fr.idempotency_key<>p_idempotency_key
   or fr.quote_evidence<>p_quote_evidence or fr.state='released' then
   raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_IDEMPOTENCY_CONFLICT';
  end if;
  select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  select coalesce(sum(reserved_credits),0) into reserved_now from executive_visuals.billing_credit_reservations where owner_id=p_owner_id and state='reserved';
  return query select fr.id,fr.credit_reservation_id,balance_now-reserved_now,(fr.state<>'reserved');
  return;
 end if;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if cr.id is not null then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_CONFLICT'; end if;
 insert into executive_visuals.billing_credit_accounts(owner_id) values(p_owner_id) on conflict(owner_id) do nothing;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=p_owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 select coalesce(sum(reserved_credits),0) into reserved_now from executive_visuals.billing_credit_reservations where owner_id=p_owner_id and state='reserved';
 if balance_now-reserved_now<p_reserved_credits then raise exception 'BILLING_INSUFFICIENT_CREDITS'; end if;
 insert into executive_visuals.billing_credit_reservations(owner_id,job_id,idempotency_key,reserved_credits)
 values(p_owner_id,p_job_id,p_idempotency_key,p_reserved_credits) returning id into credit_id;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(p_owner_id,-p_reserved_credits,'generation_reserve',p_job_id,'credit-reserve:'||p_idempotency_key,
  'Video transformation customer-credit reservation',p_quote_evidence);
 insert into executive_visuals.video_transformation_financial_reservations(
  job_id,task_id,plan_id,owner_id,project_id,adapter_id,provider,model,currency,
  reserved_amount_micros,credit_reservation_id,reserved_credits,idempotency_key,quote_evidence
 ) values(p_job_id,p_task_id,p_plan_id,p_owner_id,p_project_id,p_adapter_id,p_provider,p_model,p_currency,
  p_reserved_amount_micros,credit_id,p_reserved_credits,p_idempotency_key,p_quote_evidence)
 returning id into financial_id;
 update executive_visuals.video_transformation_plans set status='running',updated_at=clock_timestamp()
  where id=p_plan_id and status in ('approved','queued');
 return query select financial_id,credit_id,balance_now-reserved_now-p_reserved_credits,false;
end $$;

create or replace function executive_visuals.settle_video_transformation_customer_credits_v1(
 p_job_id uuid,p_task_id uuid,p_worker_id text,p_lease_token uuid,p_owner_id uuid,p_project_id uuid,
 p_actual_amount_micros bigint,p_actual_credits bigint,p_evidence jsonb
) returns table(settlement_id uuid,ledger_entry_id uuid,balance bigint,adjustment bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype;
 cr executive_visuals.billing_credit_reservations%rowtype;
 prior executive_visuals.video_transformation_settlement_receipts%rowtype;
 delta bigint; current_balance bigint; ledger_id uuid; receipt_id uuid;
begin
 if p_job_id is null or p_task_id is null or p_owner_id is null or p_project_id is null
  or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null
  or p_actual_amount_micros is null or p_actual_amount_micros<0
  or p_actual_credits is null or p_actual_credits<0 or p_actual_credits>1000000000
  or jsonb_typeof(coalesce(p_evidence,'{}'::jsonb))<>'object' or octet_length(p_evidence::text)>8000 then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_SETTLEMENT_ARGUMENTS_INVALID';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id
  and project_id=p_project_id and job_type='video.transform' and status='processing'
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=p_owner_id and project_id=p_project_id and state='succeeded' for update;
 if t.id is null or p_actual_amount_micros<>t.actual_cost_micros
  or coalesce(p_evidence->>'providerTaskId','')<>coalesce(t.provider_task_id,'')
  or coalesce(p_evidence->>'provider','')<>coalesce(t.provider,'')
  or coalesce(p_evidence->>'model','')<>coalesce(t.model,'')
  or coalesce(p_evidence->>'evidenceReference','')<>coalesce(t.cost_evidence_id,'')
  or coalesce(p_evidence->>'evidenceId','')<>coalesce(t.cost_evidence_id,'')
  or coalesce(p_evidence->>'evidenceType','')<>'provider_usage_reconciliation' then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_COST_EVIDENCE_MISMATCH';
 end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where job_id=p_job_id and task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id and owner_id=p_owner_id for update;
 if fr.id is null or cr.id is null or fr.owner_id<>p_owner_id or fr.project_id<>p_project_id
  or fr.provider<>t.provider or fr.model<>t.model or fr.currency<>t.currency
  or p_actual_amount_micros>fr.reserved_amount_micros or p_actual_credits>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_MISMATCH';
 end if;
 select * into prior from executive_visuals.video_transformation_settlement_receipts where job_id=p_job_id for update;
 if prior.id is not null then
  if prior.action<>'settled' or prior.actual_amount_micros<>p_actual_amount_micros
   or prior.actual_credits<>p_actual_credits or prior.provider_task_id<>t.provider_task_id
   or prior.evidence<>p_evidence then
   raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_REPLAY_CONFLICT';
  end if;
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select prior.id,prior.ledger_entry_id,current_balance,cr.reserved_credits-cr.actual_credits,true;
  return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_STATE_INVALID'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=p_owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 delta:=cr.reserved_credits-p_actual_credits;
 if delta<>0 then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(p_owner_id,delta,case when delta>0 then 'generation_refund' else 'generation_settlement' end,
   p_job_id,'credit-finalize:'||cr.id::text,'Verified video transformation customer-credit settlement',p_evidence)
  returning id into ledger_id;
 end if;
 insert into executive_visuals.video_transformation_cost_ledger(
  job_id,reservation_id,task_id,owner_id,project_id,provider,model,provider_task_id,currency,
  reserved_amount_micros,actual_amount_micros,evidence_reference,idempotency_key,evidence
 ) values(p_job_id,fr.id,p_task_id,p_owner_id,p_project_id,fr.provider,fr.model,t.provider_task_id,fr.currency,
  fr.reserved_amount_micros,p_actual_amount_micros,t.cost_evidence_id,'video-transformation-cost:'||p_job_id::text,p_evidence);
 insert into executive_visuals.video_transformation_settlement_receipts(
  job_id,reservation_id,ledger_entry_id,idempotency_key,action,provider_task_id,actual_amount_micros,actual_credits,evidence
 ) values(p_job_id,fr.id,ledger_id,'video-transformation-settlement:'||p_job_id::text,'settled',
  t.provider_task_id,p_actual_amount_micros,p_actual_credits,p_evidence) returning id into receipt_id;
 update executive_visuals.billing_credit_reservations set actual_credits=p_actual_credits,state='settled',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount_micros=p_actual_amount_micros,
  actual_credits=p_actual_credits,state='settled',settlement_evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 return query select receipt_id,ledger_id,current_balance,delta,false;
end $$;

create or replace function executive_visuals.release_unsubmitted_video_transformation_credits_v1(
 p_job_id uuid,p_worker_id text,p_lease_token uuid,p_owner_id uuid,p_project_id uuid,p_evidence jsonb
) returns table(release_id uuid,released boolean,balance bigint)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 receipt executive_visuals.video_transformation_settlement_receipts%rowtype; ledger_id uuid; receipt_id uuid; current_balance bigint;
begin
 if p_job_id is null or p_owner_id is null or p_project_id is null or p_worker_id is null
  or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null
  or coalesce(p_evidence->>'evidenceType','')<>'verified_no_submission'
  or coalesce(p_evidence->>'evidenceId','')='' or coalesce(p_evidence->>'evidenceReference','')=''
  or jsonb_typeof(coalesce(p_evidence,'{}'::jsonb))<>'object' then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RELEASE_ARGUMENTS_INVALID';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id and project_id=p_project_id
  and job_type='video.transform' and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where job_id=p_job_id and owner_id=p_owner_id for update;
 select * into fr from executive_visuals.video_transformation_financial_reservations where job_id=p_job_id for update;
 if fr.id is null then
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select null::uuid,false,current_balance; return;
 end if;
 if t.id is null or t.state<>'failed' or t.provider_task_id is not null or fr.state<>'reserved' then
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select null::uuid,false,current_balance; return;
 end if;
 select * into cr from executive_visuals.billing_credit_reservations where id=fr.credit_reservation_id for update;
 if cr.id is null or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RELEASE_STATE_INVALID'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=p_owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(p_owner_id,cr.reserved_credits,'generation_refund',p_job_id,'credit-release:'||cr.id::text,
  'Transformation credits released after verified no-submission failure',p_evidence) returning id into ledger_id;
 insert into executive_visuals.video_transformation_settlement_receipts(
  job_id,reservation_id,ledger_entry_id,idempotency_key,action,actual_amount_micros,actual_credits,evidence
 ) values(p_job_id,fr.id,ledger_id,'video-transformation-release:'||p_job_id::text,'released',0,0,p_evidence)
 returning id into receipt_id;
 update executive_visuals.billing_credit_reservations set actual_credits=0,state='released',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount_micros=0,
  actual_credits=0,state='released',settlement_evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 return query select receipt_id,true,current_balance;
end $$;

create or replace function executive_visuals.get_video_transformation_financial_readiness_v1()
returns table(reservation_table_ready boolean,cost_ledger_ready boolean,settlement_receipt_ready boolean,
 reserve_rpc_ready boolean,settle_rpc_ready boolean,release_rpc_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.video_transformation_financial_reservations') is not null,
 to_regclass('executive_visuals.video_transformation_cost_ledger') is not null,
 to_regclass('executive_visuals.video_transformation_settlement_receipts') is not null,
 to_regprocedure('executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,uuid,text,text,text,text,bigint,bigint,text,jsonb)') is not null,
 to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,jsonb)') is not null,
 to_regprocedure('executive_visuals.release_unsubmitted_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb)') is not null;
$$;

revoke all on executive_visuals.video_transformation_financial_reservations,
 executive_visuals.video_transformation_cost_ledger,
 executive_visuals.video_transformation_settlement_receipts from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,uuid,text,text,text,text,bigint,bigint,text,jsonb) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,jsonb) from public;
revoke all on function executive_visuals.release_unsubmitted_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb) from public;
revoke all on function executive_visuals.get_video_transformation_financial_readiness_v1() from public;
grant execute on function executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,uuid,text,text,text,text,bigint,bigint,text,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_unsubmitted_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_financial_readiness_v1() to executive_visuals_worker_login;

commit;
 or p_reserved_amount_micros is null or p_reserved_amount_micros<=0
  or p_reserved_credits is null or p_reserved_credits<=0 or p_reserved_credits>100000000
  or p_idempotency_key is null or char_length(p_idempotency_key) not between 1 and 200
  or p_quote_evidence is null or jsonb_typeof(p_quote_evidence)<>'object' or octet_length(p_quote_evidence::text)>8000 then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_ARGUMENTS_INVALID';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id
  and project_id=p_project_id and job_type='video.transform' and status='processing'
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LEASE_INVALID'; end if;
 if j.input->>'planId'<>p_plan_id::text or j.input->>'adapterId'<>p_adapter_id
  or p_adapter_id not like p_provider||':%' then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_JOB_SCOPE_INVALID';
 end if;
 select * into p from executive_visuals.video_transformation_plans
  where id=p_plan_id and owner_id=p_owner_id and project_id=p_project_id for update;
 if p.id is null or p.status not in ('approved','queued','running') or p.adapter_id<>p_adapter_id
  or p.currency<>p_currency or p.approved_budget_micros<>p_reserved_amount_micros then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_APPROVAL_MISMATCH';
 end if;
 select * into t from executive_visuals.video_transformation_tasks
  where id=p_task_id and job_id=p_job_id and plan_id=p_plan_id and owner_id=p_owner_id
   and project_id=p_project_id and request_hash=p.request_hash and adapter_id=p_adapter_id for update;
 if t.id is null or t.state not in ('reserved','submitting','submitted','processing','succeeded') then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_TASK_MISMATCH';
 end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where job_id=p_job_id for update;
 if fr.id is not null then
  if fr.task_id<>p_task_id or fr.plan_id<>p_plan_id or fr.owner_id<>p_owner_id
   or fr.adapter_id<>p_adapter_id or fr.provider<>p_provider or fr.model<>p_model
   or fr.currency<>p_currency or fr.reserved_amount_micros<>p_reserved_amount_micros
   or fr.reserved_credits<>p_reserved_credits or fr.idempotency_key<>p_idempotency_key
   or fr.quote_evidence<>p_quote_evidence or fr.state='released' then
   raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_IDEMPOTENCY_CONFLICT';
  end if;
  select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  select coalesce(sum(reserved_credits),0) into reserved_now from executive_visuals.billing_credit_reservations where owner_id=p_owner_id and state='reserved';
  return query select fr.id,fr.credit_reservation_id,balance_now-reserved_now,true;
  return;
 end if;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if cr.id is not null then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_CONFLICT'; end if;
 insert into executive_visuals.billing_credit_accounts(owner_id) values(p_owner_id) on conflict(owner_id) do nothing;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=p_owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 provider_amount:=p_reserved_amount_micros::numeric/1000000;
 select * into policy_row from executive_visuals.video_generation_budget_policies
  where owner_id=p_owner_id and project_id is not distinct from j.project_id
   and provider=p_provider and model=p_model for update;
 if policy_row.id is null or not policy_row.enabled or policy_row.currency<>p_currency then
  raise exception 'VIDEO_TRANSFORMATION_BUDGET_POLICY_DISABLED_OR_MISSING';
 end if;
 if provider_amount>policy_row.max_per_job_amount
  or policy_row.reserved_amount+policy_row.spent_amount+provider_amount>policy_row.spend_limit_amount then
  raise exception 'VIDEO_TRANSFORMATION_BUDGET_LIMIT_EXCEEDED';
 end if;
 if policy_row.rolling_24h_request_limit>0 and
  (select count(*) from executive_visuals.video_generation_usage_reservations u
   where u.owner_id=p_owner_id and u.provider=p_provider and u.model=p_model
    and u.created_at>clock_timestamp()-interval '24 hours')>=policy_row.rolling_24h_request_limit then
  raise exception 'VIDEO_TRANSFORMATION_BUDGET_ROLLING_REQUEST_LIMIT';
 end if;
 select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 select coalesce(sum(reserved_credits),0) into reserved_now from executive_visuals.billing_credit_reservations where owner_id=p_owner_id and state='reserved';
 if balance_now-reserved_now<p_reserved_credits then raise exception 'BILLING_INSUFFICIENT_CREDITS'; end if;
 insert into executive_visuals.billing_credit_reservations(owner_id,job_id,idempotency_key,reserved_credits)
 values(p_owner_id,p_job_id,p_idempotency_key,p_reserved_credits) returning id into credit_id;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(p_owner_id,-p_reserved_credits,'generation_reserve',p_job_id,'credit-reserve:'||p_idempotency_key,
  'Video transformation customer-credit reservation',p_quote_evidence);
 insert into executive_visuals.video_transformation_financial_reservations(
  job_id,task_id,plan_id,owner_id,project_id,adapter_id,provider,model,currency,
  reserved_amount_micros,policy_id,reserved_amount,credit_reservation_id,reserved_credits,idempotency_key,quote_evidence
 ) values(p_job_id,p_task_id,p_plan_id,p_owner_id,p_project_id,p_adapter_id,p_provider,p_model,p_currency,
  p_reserved_amount_micros,policy_row.id,provider_amount,credit_id,p_reserved_credits,p_idempotency_key,p_quote_evidence)
 returning id into financial_id;
 insert into executive_visuals.video_generation_usage_reservations(job_id,owner_id,provider,model,capability)
 values(p_job_id,p_owner_id,p_provider,p_model,'video.transform');
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount+provider_amount,updated_at=clock_timestamp()
  where id=policy_row.id;
 update executive_visuals.video_transformation_plans set status='running',updated_at=clock_timestamp()
  where id=p_plan_id and status in ('approved','queued');
 return query select financial_id,credit_id,balance_now-reserved_now-p_reserved_credits,false;
end $$;

create or replace function executive_visuals.settle_video_transformation_customer_credits_v1(
 p_job_id uuid,p_task_id uuid,p_worker_id text,p_lease_token uuid,p_owner_id uuid,p_project_id uuid,
 p_actual_amount_micros bigint,p_actual_credits bigint,p_evidence jsonb
) returns table(settlement_id uuid,ledger_entry_id uuid,balance bigint,adjustment bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype;
 cr executive_visuals.billing_credit_reservations%rowtype;
 policy_row executive_visuals.video_generation_budget_policies%rowtype;
 prior executive_visuals.video_transformation_settlement_receipts%rowtype;
 delta bigint; current_balance bigint; ledger_id uuid; receipt_id uuid;
begin
 if p_job_id is null or p_task_id is null or p_owner_id is null or p_project_id is null
  or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null
  or p_actual_amount_micros is null or p_actual_amount_micros<0
  or p_actual_credits is null or p_actual_credits<0 or p_actual_credits>1000000000
  or jsonb_typeof(coalesce(p_evidence,'{}'::jsonb))<>'object' or octet_length(p_evidence::text)>8000 then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_SETTLEMENT_ARGUMENTS_INVALID';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id
  and project_id=p_project_id and job_type='video.transform' and status='processing'
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=p_owner_id and project_id=p_project_id and state='succeeded' for update;
 if t.id is null or p_actual_amount_micros<>t.actual_cost_micros
  or coalesce(p_evidence->>'providerTaskId','')<>coalesce(t.provider_task_id,'')
  or coalesce(p_evidence->>'provider','')<>coalesce(t.provider,'')
  or coalesce(p_evidence->>'model','')<>coalesce(t.model,'')
  or coalesce(p_evidence->>'evidenceReference','')<>coalesce(t.cost_evidence_id,'')
  or coalesce(p_evidence->>'evidenceId','')<>coalesce(t.cost_evidence_id,'')
  or coalesce(p_evidence->>'evidenceType','')<>'provider_usage_reconciliation' then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_COST_EVIDENCE_MISMATCH';
 end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where job_id=p_job_id and task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id and owner_id=p_owner_id for update;
 if fr.id is null or cr.id is null or fr.owner_id<>p_owner_id or fr.project_id<>p_project_id
  or fr.provider<>t.provider or fr.model<>t.model or fr.currency<>t.currency
  or p_actual_amount_micros>fr.reserved_amount_micros or p_actual_credits>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_MISMATCH';
 end if;
 select * into policy_row from executive_visuals.video_generation_budget_policies where id=fr.policy_id for update;
 if policy_row.id is null or policy_row.reserved_amount<fr.reserved_amount then
  raise exception 'VIDEO_TRANSFORMATION_BUDGET_RESERVATION_CORRUPT';
 end if;
 select * into prior from executive_visuals.video_transformation_settlement_receipts where job_id=p_job_id for update;
 if prior.id is not null then
  if prior.action<>'settled' or prior.actual_amount_micros<>p_actual_amount_micros
   or prior.actual_credits<>p_actual_credits or prior.provider_task_id<>t.provider_task_id
   or prior.evidence<>p_evidence then
   raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_REPLAY_CONFLICT';
  end if;
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select prior.id,prior.ledger_entry_id,current_balance,cr.reserved_credits-cr.actual_credits,true;
  return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_STATE_INVALID'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=p_owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 delta:=cr.reserved_credits-p_actual_credits;
 if delta<>0 then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(p_owner_id,delta,case when delta>0 then 'generation_refund' else 'generation_settlement' end,
   p_job_id,'credit-finalize:'||cr.id::text,'Verified video transformation customer-credit settlement',p_evidence)
  returning id into ledger_id;
 end if;
 insert into executive_visuals.video_transformation_cost_ledger(
  job_id,reservation_id,task_id,owner_id,project_id,provider,model,provider_task_id,currency,
  reserved_amount_micros,actual_amount_micros,evidence_reference,idempotency_key,evidence
 ) values(p_job_id,fr.id,p_task_id,p_owner_id,p_project_id,fr.provider,fr.model,t.provider_task_id,fr.currency,
  fr.reserved_amount_micros,p_actual_amount_micros,t.cost_evidence_id,'video-transformation-cost:'||p_job_id::text,p_evidence);
 insert into executive_visuals.video_transformation_settlement_receipts(
  job_id,reservation_id,ledger_entry_id,idempotency_key,action,provider_task_id,actual_amount_micros,actual_credits,evidence
 ) values(p_job_id,fr.id,ledger_id,'video-transformation-settlement:'||p_job_id::text,'settled',
  t.provider_task_id,p_actual_amount_micros,p_actual_credits,p_evidence) returning id into receipt_id;
 update executive_visuals.billing_credit_reservations set actual_credits=p_actual_credits,state='settled',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount_micros=p_actual_amount_micros,
  actual_credits=p_actual_credits,state='settled',settlement_evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,
  spent_amount=spent_amount+(p_actual_amount_micros::numeric/1000000),updated_at=clock_timestamp() where id=fr.policy_id;
 select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 return query select receipt_id,ledger_id,current_balance,delta,false;
end $$;

create or replace function executive_visuals.release_unsubmitted_video_transformation_credits_v1(
 p_job_id uuid,p_worker_id text,p_lease_token uuid,p_owner_id uuid,p_project_id uuid,p_evidence jsonb
) returns table(release_id uuid,released boolean,balance bigint)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 policy_row executive_visuals.video_generation_budget_policies%rowtype;
 receipt executive_visuals.video_transformation_settlement_receipts%rowtype; ledger_id uuid; receipt_id uuid; current_balance bigint;
begin
 if p_job_id is null or p_owner_id is null or p_project_id is null or p_worker_id is null
  or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null
  or coalesce(p_evidence->>'evidenceType','')<>'verified_no_submission'
  or coalesce(p_evidence->>'evidenceId','')='' or coalesce(p_evidence->>'evidenceReference','')=''
  or jsonb_typeof(coalesce(p_evidence,'{}'::jsonb))<>'object' then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RELEASE_ARGUMENTS_INVALID';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id and project_id=p_project_id
  and job_type='video.transform' and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where job_id=p_job_id and owner_id=p_owner_id for update;
 select * into fr from executive_visuals.video_transformation_financial_reservations where job_id=p_job_id for update;
 if fr.id is null then
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select null::uuid,false,current_balance; return;
 end if;
 if t.id is null or t.state<>'failed' or t.provider_task_id is not null or fr.state<>'reserved' then
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select null::uuid,false,current_balance; return;
 end if;
 select * into cr from executive_visuals.billing_credit_reservations where id=fr.credit_reservation_id for update;
 if cr.id is null or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RELEASE_STATE_INVALID'; end if;
 select * into policy_row from executive_visuals.video_generation_budget_policies where id=fr.policy_id for update;
 if policy_row.id is null or policy_row.reserved_amount<fr.reserved_amount then
  raise exception 'VIDEO_TRANSFORMATION_BUDGET_RESERVATION_CORRUPT';
 end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=p_owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(p_owner_id,cr.reserved_credits,'generation_refund',p_job_id,'credit-release:'||cr.id::text,
  'Transformation credits released after verified no-submission failure',p_evidence) returning id into ledger_id;
 insert into executive_visuals.video_transformation_settlement_receipts(
  job_id,reservation_id,ledger_entry_id,idempotency_key,action,actual_amount_micros,actual_credits,evidence
 ) values(p_job_id,fr.id,ledger_id,'video-transformation-release:'||p_job_id::text,'released',0,0,p_evidence)
 returning id into receipt_id;
 update executive_visuals.billing_credit_reservations set actual_credits=0,state='released',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount_micros=0,
  actual_credits=0,state='released',settlement_evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 update executive_visuals.video_generation_budget_policies set reserved_amount=reserved_amount-fr.reserved_amount,updated_at=clock_timestamp()
  where id=fr.policy_id;
 delete from executive_visuals.video_generation_usage_reservations where job_id=p_job_id and capability='video.transform';
 select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 return query select receipt_id,true,current_balance;
end $$;

create or replace function executive_visuals.get_video_transformation_financial_readiness_v1()
returns table(reservation_table_ready boolean,cost_ledger_ready boolean,settlement_receipt_ready boolean,
 reserve_rpc_ready boolean,settle_rpc_ready boolean,release_rpc_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.video_transformation_financial_reservations') is not null,
 to_regclass('executive_visuals.video_transformation_cost_ledger') is not null,
 to_regclass('executive_visuals.video_transformation_settlement_receipts') is not null,
 to_regprocedure('executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,uuid,text,text,text,text,bigint,bigint,text,jsonb)') is not null,
 to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,jsonb)') is not null,
 to_regprocedure('executive_visuals.release_unsubmitted_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb)') is not null;
$$;

revoke all on executive_visuals.video_transformation_financial_reservations,
 executive_visuals.video_transformation_cost_ledger,
 executive_visuals.video_transformation_settlement_receipts from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,uuid,text,text,text,text,bigint,bigint,text,jsonb) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,jsonb) from public;
revoke all on function executive_visuals.release_unsubmitted_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb) from public;
revoke all on function executive_visuals.get_video_transformation_financial_readiness_v1() from public;
grant execute on function executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,uuid,text,text,text,text,bigint,bigint,text,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_unsubmitted_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_financial_readiness_v1() to executive_visuals_worker_login;

commit;
 or p_reserved_amount_micros is null or p_reserved_amount_micros<=0
  or p_reserved_credits is null or p_reserved_credits<=0 or p_reserved_credits>100000000
  or p_idempotency_key is null or char_length(p_idempotency_key) not between 1 and 200
  or jsonb_typeof(coalesce(p_quote_evidence,'{}'::jsonb))<>'object' then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_ARGUMENTS_INVALID';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id
  and project_id=p_project_id and job_type='video.transform' and status='processing'
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LEASE_INVALID'; end if;
 if j.input->>'planId'<>p_plan_id::text or j.input->>'adapterId'<>p_adapter_id
  or p_adapter_id not like p_provider||':%' then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_JOB_SCOPE_INVALID';
 end if;
 select * into p from executive_visuals.video_transformation_plans
  where id=p_plan_id and owner_id=p_owner_id and project_id=p_project_id for update;
 if p.id is null or p.status not in ('approved','queued','running') or p.adapter_id<>p_adapter_id
  or p.currency<>p_currency or p.approved_budget_micros<>p_reserved_amount_micros then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_APPROVAL_MISMATCH';
 end if;
 select * into t from executive_visuals.video_transformation_tasks
  where id=p_task_id and job_id=p_job_id and plan_id=p_plan_id and owner_id=p_owner_id
   and project_id=p_project_id and request_hash=p.request_hash and adapter_id=p_adapter_id for update;
 if t.id is null or t.state not in ('reserved','submitting','submitted','processing','succeeded') then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_TASK_MISMATCH';
 end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where job_id=p_job_id for update;
 if fr.id is not null then
  if fr.task_id<>p_task_id or fr.plan_id<>p_plan_id or fr.owner_id<>p_owner_id
   or fr.adapter_id<>p_adapter_id or fr.provider<>p_provider or fr.model<>p_model
   or fr.currency<>p_currency or fr.reserved_amount_micros<>p_reserved_amount_micros
   or fr.reserved_credits<>p_reserved_credits or fr.idempotency_key<>p_idempotency_key
   or fr.quote_evidence<>p_quote_evidence or fr.state='released' then
   raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_IDEMPOTENCY_CONFLICT';
  end if;
  select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  select coalesce(sum(reserved_credits),0) into reserved_now from executive_visuals.billing_credit_reservations where owner_id=p_owner_id and state='reserved';
  return query select fr.id,fr.credit_reservation_id,balance_now-reserved_now,(fr.state<>'reserved');
  return;
 end if;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id for update;
 if cr.id is not null then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_CONFLICT'; end if;
 insert into executive_visuals.billing_credit_accounts(owner_id) values(p_owner_id) on conflict(owner_id) do nothing;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=p_owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 select coalesce(sum(reserved_credits),0) into reserved_now from executive_visuals.billing_credit_reservations where owner_id=p_owner_id and state='reserved';
 if balance_now-reserved_now<p_reserved_credits then raise exception 'BILLING_INSUFFICIENT_CREDITS'; end if;
 insert into executive_visuals.billing_credit_reservations(owner_id,job_id,idempotency_key,reserved_credits)
 values(p_owner_id,p_job_id,p_idempotency_key,p_reserved_credits) returning id into credit_id;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(p_owner_id,-p_reserved_credits,'generation_reserve',p_job_id,'credit-reserve:'||p_idempotency_key,
  'Video transformation customer-credit reservation',p_quote_evidence);
 insert into executive_visuals.video_transformation_financial_reservations(
  job_id,task_id,plan_id,owner_id,project_id,adapter_id,provider,model,currency,
  reserved_amount_micros,credit_reservation_id,reserved_credits,idempotency_key,quote_evidence
 ) values(p_job_id,p_task_id,p_plan_id,p_owner_id,p_project_id,p_adapter_id,p_provider,p_model,p_currency,
  p_reserved_amount_micros,credit_id,p_reserved_credits,p_idempotency_key,p_quote_evidence)
 returning id into financial_id;
 update executive_visuals.video_transformation_plans set status='running',updated_at=clock_timestamp()
  where id=p_plan_id and status in ('approved','queued');
 return query select financial_id,credit_id,balance_now-reserved_now-p_reserved_credits,false;
end $$;

create or replace function executive_visuals.settle_video_transformation_customer_credits_v1(
 p_job_id uuid,p_task_id uuid,p_worker_id text,p_lease_token uuid,p_owner_id uuid,p_project_id uuid,
 p_actual_amount_micros bigint,p_actual_credits bigint,p_evidence jsonb
) returns table(settlement_id uuid,ledger_entry_id uuid,balance bigint,adjustment bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype;
 cr executive_visuals.billing_credit_reservations%rowtype;
 prior executive_visuals.video_transformation_settlement_receipts%rowtype;
 delta bigint; current_balance bigint; ledger_id uuid; receipt_id uuid;
begin
 if p_job_id is null or p_task_id is null or p_owner_id is null or p_project_id is null
  or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null
  or p_actual_amount_micros is null or p_actual_amount_micros<0
  or p_actual_credits is null or p_actual_credits<0 or p_actual_credits>1000000000
  or jsonb_typeof(coalesce(p_evidence,'{}'::jsonb))<>'object' or octet_length(p_evidence::text)>8000 then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_SETTLEMENT_ARGUMENTS_INVALID';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id
  and project_id=p_project_id and job_type='video.transform' and status='processing'
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=p_owner_id and project_id=p_project_id and state='succeeded' for update;
 if t.id is null or p_actual_amount_micros<>t.actual_cost_micros
  or coalesce(p_evidence->>'providerTaskId','')<>coalesce(t.provider_task_id,'')
  or coalesce(p_evidence->>'provider','')<>coalesce(t.provider,'')
  or coalesce(p_evidence->>'model','')<>coalesce(t.model,'')
  or coalesce(p_evidence->>'evidenceReference','')<>coalesce(t.cost_evidence_id,'')
  or coalesce(p_evidence->>'evidenceId','')<>coalesce(t.cost_evidence_id,'')
  or coalesce(p_evidence->>'evidenceType','')<>'provider_usage_reconciliation' then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_COST_EVIDENCE_MISMATCH';
 end if;
 select * into fr from executive_visuals.video_transformation_financial_reservations where job_id=p_job_id and task_id=p_task_id for update;
 select * into cr from executive_visuals.billing_credit_reservations where job_id=p_job_id and owner_id=p_owner_id for update;
 if fr.id is null or cr.id is null or fr.owner_id<>p_owner_id or fr.project_id<>p_project_id
  or fr.provider<>t.provider or fr.model<>t.model or fr.currency<>t.currency
  or p_actual_amount_micros>fr.reserved_amount_micros or p_actual_credits>fr.reserved_credits then
  raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_RESERVATION_MISMATCH';
 end if;
 select * into prior from executive_visuals.video_transformation_settlement_receipts where job_id=p_job_id for update;
 if prior.id is not null then
  if prior.action<>'settled' or prior.actual_amount_micros<>p_actual_amount_micros
   or prior.actual_credits<>p_actual_credits or prior.provider_task_id<>t.provider_task_id
   or prior.evidence<>p_evidence then
   raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_REPLAY_CONFLICT';
  end if;
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select prior.id,prior.ledger_entry_id,current_balance,cr.reserved_credits-cr.actual_credits,true;
  return;
 end if;
 if fr.state<>'reserved' or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_STATE_INVALID'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=p_owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 delta:=cr.reserved_credits-p_actual_credits;
 if delta<>0 then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(p_owner_id,delta,case when delta>0 then 'generation_refund' else 'generation_settlement' end,
   p_job_id,'credit-finalize:'||cr.id::text,'Verified video transformation customer-credit settlement',p_evidence)
  returning id into ledger_id;
 end if;
 insert into executive_visuals.video_transformation_cost_ledger(
  job_id,reservation_id,task_id,owner_id,project_id,provider,model,provider_task_id,currency,
  reserved_amount_micros,actual_amount_micros,evidence_reference,idempotency_key,evidence
 ) values(p_job_id,fr.id,p_task_id,p_owner_id,p_project_id,fr.provider,fr.model,t.provider_task_id,fr.currency,
  fr.reserved_amount_micros,p_actual_amount_micros,t.cost_evidence_id,'video-transformation-cost:'||p_job_id::text,p_evidence);
 insert into executive_visuals.video_transformation_settlement_receipts(
  job_id,reservation_id,ledger_entry_id,idempotency_key,action,provider_task_id,actual_amount_micros,actual_credits,evidence
 ) values(p_job_id,fr.id,ledger_id,'video-transformation-settlement:'||p_job_id::text,'settled',
  t.provider_task_id,p_actual_amount_micros,p_actual_credits,p_evidence) returning id into receipt_id;
 update executive_visuals.billing_credit_reservations set actual_credits=p_actual_credits,state='settled',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount_micros=p_actual_amount_micros,
  actual_credits=p_actual_credits,state='settled',settlement_evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 return query select receipt_id,ledger_id,current_balance,delta,false;
end $$;

create or replace function executive_visuals.release_unsubmitted_video_transformation_credits_v1(
 p_job_id uuid,p_worker_id text,p_lease_token uuid,p_owner_id uuid,p_project_id uuid,p_evidence jsonb
) returns table(release_id uuid,released boolean,balance bigint)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 fr executive_visuals.video_transformation_financial_reservations%rowtype; cr executive_visuals.billing_credit_reservations%rowtype;
 receipt executive_visuals.video_transformation_settlement_receipts%rowtype; ledger_id uuid; receipt_id uuid; current_balance bigint;
begin
 if p_job_id is null or p_owner_id is null or p_project_id is null or p_worker_id is null
  or char_length(btrim(p_worker_id)) not between 1 and 128 or p_lease_token is null
  or coalesce(p_evidence->>'evidenceType','')<>'verified_no_submission'
  or coalesce(p_evidence->>'evidenceId','')='' or coalesce(p_evidence->>'evidenceReference','')=''
  or jsonb_typeof(coalesce(p_evidence,'{}'::jsonb))<>'object' then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RELEASE_ARGUMENTS_INVALID';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id and project_id=p_project_id
  and job_type='video.transform' and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
  and lease_expires_at>clock_timestamp() for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_FINANCIAL_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where job_id=p_job_id and owner_id=p_owner_id for update;
 select * into fr from executive_visuals.video_transformation_financial_reservations where job_id=p_job_id for update;
 if fr.id is null then
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select null::uuid,false,current_balance; return;
 end if;
 if t.id is null or t.state<>'failed' or t.provider_task_id is not null or fr.state<>'reserved' then
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select null::uuid,false,current_balance; return;
 end if;
 select * into cr from executive_visuals.billing_credit_reservations where id=fr.credit_reservation_id for update;
 if cr.id is null or cr.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RELEASE_STATE_INVALID'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=p_owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(p_owner_id,cr.reserved_credits,'generation_refund',p_job_id,'credit-release:'||cr.id::text,
  'Transformation credits released after verified no-submission failure',p_evidence) returning id into ledger_id;
 insert into executive_visuals.video_transformation_settlement_receipts(
  job_id,reservation_id,ledger_entry_id,idempotency_key,action,actual_amount_micros,actual_credits,evidence
 ) values(p_job_id,fr.id,ledger_id,'video-transformation-release:'||p_job_id::text,'released',0,0,p_evidence)
 returning id into receipt_id;
 update executive_visuals.billing_credit_reservations set actual_credits=0,state='released',
  evidence=p_evidence,settled_at=clock_timestamp() where id=cr.id;
 update executive_visuals.video_transformation_financial_reservations set actual_amount_micros=0,
  actual_credits=0,state='released',settlement_evidence=p_evidence,settled_at=clock_timestamp() where id=fr.id;
 select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 return query select receipt_id,true,current_balance;
end $$;

create or replace function executive_visuals.get_video_transformation_financial_readiness_v1()
returns table(reservation_table_ready boolean,cost_ledger_ready boolean,settlement_receipt_ready boolean,
 reserve_rpc_ready boolean,settle_rpc_ready boolean,release_rpc_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.video_transformation_financial_reservations') is not null,
 to_regclass('executive_visuals.video_transformation_cost_ledger') is not null,
 to_regclass('executive_visuals.video_transformation_settlement_receipts') is not null,
 to_regprocedure('executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,uuid,text,text,text,text,bigint,bigint,text,jsonb)') is not null,
 to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,jsonb)') is not null,
 to_regprocedure('executive_visuals.release_unsubmitted_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb)') is not null;
$$;

revoke all on executive_visuals.video_transformation_financial_reservations,
 executive_visuals.video_transformation_cost_ledger,
 executive_visuals.video_transformation_settlement_receipts from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,uuid,text,text,text,text,bigint,bigint,text,jsonb) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,jsonb) from public;
revoke all on function executive_visuals.release_unsubmitted_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb) from public;
revoke all on function executive_visuals.get_video_transformation_financial_readiness_v1() from public;
grant execute on function executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,uuid,text,text,text,text,bigint,bigint,text,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_unsubmitted_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_financial_readiness_v1() to executive_visuals_worker_login;

commit;
