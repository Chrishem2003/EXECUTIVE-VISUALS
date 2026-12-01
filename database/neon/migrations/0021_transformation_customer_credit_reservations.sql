-- Batch 200: durable customer-credit reservations and settlement for video.transform jobs.
-- Source-controlled only. Apply only to the isolated Neon staging branch after explicit approval.
begin;

create table if not exists executive_visuals.video_transformation_credit_reservations (
 id uuid primary key default gen_random_uuid(),
 job_id uuid not null unique references executive_visuals.jobs(id) on delete restrict,
 plan_id uuid not null references executive_visuals.video_transformation_plans(id) on delete restrict,
 owner_id uuid not null references executive_visuals.billing_credit_accounts(owner_id) on delete restrict,
 idempotency_key text not null unique check(char_length(idempotency_key) between 1 and 200),
 reserved_credits bigint not null check(reserved_credits>0),
 actual_credits bigint check(actual_credits is null or actual_credits>=0),
 state text not null default 'reserved' check(state in ('reserved','settled','released')),
 evidence jsonb not null default '{}'::jsonb check(jsonb_typeof(evidence)='object'),
 created_at timestamptz not null default clock_timestamp(),
 settled_at timestamptz
);
create index if not exists ev_transform_credit_owner_created
 on executive_visuals.video_transformation_credit_reservations(owner_id,created_at desc);

revoke all on executive_visuals.video_transformation_credit_reservations from public,executive_visuals_api_login,executive_visuals_worker_login;

create or replace function executive_visuals.reserve_video_transformation_customer_credits_v1(
 p_job_id uuid,p_owner_id uuid,p_worker_id text,p_lease_token uuid,p_plan_id uuid,
 p_reserved_credits bigint,p_idempotency_key text
) returns table(reservation_id uuid,reserved_credits bigint,available_credits bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; p executive_visuals.video_transformation_plans%rowtype;
 r executive_visuals.video_transformation_credit_reservations%rowtype;
 balance_now bigint; new_id uuid;
begin
 if p_job_id is null or p_owner_id is null or p_plan_id is null or p_lease_token is null
  or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_reserved_credits is null or p_reserved_credits<1 or p_reserved_credits>100000000
  or p_idempotency_key is null or char_length(p_idempotency_key) not between 1 and 200 then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into j from executive_visuals.jobs
  where id=p_job_id and owner_id=p_owner_id and project_id is not null and job_type='video.transform'
   and status='processing' and lease_owner=p_worker_id and lease_token=p_lease_token
   and lease_expires_at>clock_timestamp() for update;
 if not found or coalesce(j.input->>'planId','')<>p_plan_id::text then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_JOB_LEASE_INVALID' using errcode='42501';
 end if;
 select * into p from executive_visuals.video_transformation_plans
  where id=p_plan_id and owner_id=p_owner_id and project_id=j.project_id for update;
 if not found or p.status not in ('approved','queued','running') or p.approval_id is null then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_PLAN_NOT_APPROVED' using errcode='42501';
 end if;
 select * into r from executive_visuals.video_transformation_credit_reservations where job_id=p_job_id for update;
 if found then
  if r.owner_id<>p_owner_id or r.plan_id<>p_plan_id or r.reserved_credits<>p_reserved_credits
   or r.idempotency_key<>p_idempotency_key then
   raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_CONFLICT' using errcode='23505';
  end if;
  if r.state='released' then
   raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_RELEASED' using errcode='40001';
  end if;
  select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select r.id,r.reserved_credits,balance_now,true; return;
 end if;
 insert into executive_visuals.billing_credit_accounts(owner_id) values(p_owner_id) on conflict(owner_id) do nothing;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=p_owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 select coalesce(sum(amount),0) into balance_now from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 if balance_now<p_reserved_credits then raise exception 'BILLING_INSUFFICIENT_CREDITS'; end if;
 insert into executive_visuals.video_transformation_credit_reservations(
  job_id,plan_id,owner_id,idempotency_key,reserved_credits
 ) values(p_job_id,p_plan_id,p_owner_id,p_idempotency_key,p_reserved_credits) returning id into new_id;
 insert into executive_visuals.billing_credit_ledger(
  owner_id,amount,event_type,reference_id,idempotency_key,description,evidence
 ) values(p_owner_id,-p_reserved_credits,'generation_reserve',p_job_id,
  'transformation-credit-reserve:'||p_idempotency_key,
  'Approved video transformation customer-credit reservation',
  jsonb_build_object('planId',p_plan_id,'jobId',p_job_id,'reservationId',new_id));
 return query select new_id,p_reserved_credits,balance_now-p_reserved_credits,false;
end $$;

create or replace function executive_visuals.settle_video_transformation_customer_credits_v1(
 p_job_id uuid,p_owner_id uuid,p_worker_id text,p_lease_token uuid,
 p_actual_credits bigint,p_evidence jsonb
) returns table(reservation_id uuid,balance bigint,adjustment bigint,replayed boolean,settled boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 r executive_visuals.video_transformation_credit_reservations%rowtype;
 current_balance bigint; delta bigint;
begin
 if p_job_id is null or p_owner_id is null or p_lease_token is null
  or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_actual_credits is null or p_actual_credits<0 or p_actual_credits>100000000
  or p_evidence is null or jsonb_typeof(p_evidence)<>'object' or octet_length(p_evidence::text)>8000 then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_SETTLEMENT_ARGUMENTS_INVALID' using errcode='22023';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id
  and job_type='video.transform' and status='processing' and lease_owner=p_worker_id
  and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_CREDIT_JOB_LEASE_INVALID' using errcode='42501'; end if;
 select * into t from executive_visuals.video_transformation_tasks
  where job_id=p_job_id and owner_id=p_owner_id and project_id=j.project_id for update;
 if not found or t.state<>'succeeded' or t.provider_task_id is null
  or t.actual_cost_micros is null or t.cost_evidence_id is null
  or coalesce(p_evidence->>'provider','')<>coalesce(t.provider,'')
  or coalesce(p_evidence->>'model','')<>coalesce(t.model,'')
  or coalesce(p_evidence->>'providerTaskId','')<>t.provider_task_id
  or coalesce(p_evidence->>'evidenceReference','')<>t.cost_evidence_id
  or coalesce(p_evidence->>'evidenceId','')='' 
  or coalesce(p_evidence->>'evidenceType','')<>'provider_usage_reconciliation'
  or coalesce(p_evidence->>'currency','')<>t.currency then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_PROVIDER_EVIDENCE_INVALID' using errcode='22023';
 end if;
 select * into r from executive_visuals.video_transformation_credit_reservations
  where job_id=p_job_id and owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_MISSING'; end if;
 if p_actual_credits>r.reserved_credits then raise exception 'VIDEO_TRANSFORMATION_ACTUAL_CREDITS_EXCEED_RESERVATION'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=p_owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 if r.state='settled' then
  if r.actual_credits<>p_actual_credits or r.evidence<>p_evidence then
   raise exception 'VIDEO_TRANSFORMATION_CREDIT_SETTLEMENT_CONFLICT' using errcode='23505';
  end if;
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select r.id,current_balance,r.reserved_credits-r.actual_credits,true,true; return;
 end if;
 if r.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_NOT_ACTIVE'; end if;
 delta:=r.reserved_credits-p_actual_credits;
 if delta<>0 then
  insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
  values(p_owner_id,delta,case when delta>0 then 'generation_refund' else 'generation_settlement' end,
   p_job_id,'transformation-credit-settle:'||r.id::text,
   'Provider-verified video transformation customer-credit settlement',p_evidence);
 end if;
 update executive_visuals.video_transformation_credit_reservations
  set actual_credits=p_actual_credits,state='settled',evidence=p_evidence,settled_at=clock_timestamp()
  where id=r.id;
 select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 return query select r.id,current_balance,delta,false,true;
end $$;

create or replace function executive_visuals.release_video_transformation_customer_credits_v1(
 p_job_id uuid,p_owner_id uuid,p_worker_id text,p_lease_token uuid,p_evidence jsonb
) returns table(reservation_id uuid,balance bigint,replayed boolean,released boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; r executive_visuals.video_transformation_credit_reservations%rowtype;
 current_balance bigint;
begin
 if p_job_id is null or p_owner_id is null or p_lease_token is null
  or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_evidence is null or jsonb_typeof(p_evidence)<>'object' or octet_length(p_evidence::text)>8000
  or coalesce(p_evidence->>'evidenceType','')<>'verified_no_submission'
  or coalesce(p_evidence->>'evidenceId','')='' or coalesce(p_evidence->>'evidenceReference','')='' then
  raise exception 'VIDEO_TRANSFORMATION_CREDIT_RELEASE_EVIDENCE_INVALID' using errcode='22023';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id
  and job_type='video.transform' and status='processing' and lease_owner=p_worker_id
  and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_CREDIT_JOB_LEASE_INVALID' using errcode='42501'; end if;
 select * into r from executive_visuals.video_transformation_credit_reservations
  where job_id=p_job_id and owner_id=p_owner_id for update;
 if not found then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_MISSING'; end if;
 if exists(select 1 from executive_visuals.video_transformation_tasks x
  where x.job_id=p_job_id and (x.provider_task_id is not null
   or x.state in ('submitting','submission_unknown','submitted','processing','succeeded'))) then
  raise exception 'VIDEO_TRANSFORMATION_PROVIDER_SUBMISSION_MAY_HAVE_OCCURRED' using errcode='42501';
 end if;
 if r.state='released' then
  if r.evidence<>p_evidence then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RELEASE_CONFLICT' using errcode='23505'; end if;
  select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
  return query select r.id,current_balance,true,true; return;
 end if;
 if r.state<>'reserved' then raise exception 'VIDEO_TRANSFORMATION_CREDIT_RESERVATION_NOT_ACTIVE'; end if;
 perform 1 from executive_visuals.billing_credit_accounts where owner_id=p_owner_id and status='active' for update;
 if not found then raise exception 'BILLING_ACCOUNT_NOT_ACTIVE'; end if;
 insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,reference_id,idempotency_key,description,evidence)
 values(p_owner_id,r.reserved_credits,'generation_refund',p_job_id,
  'transformation-credit-release:'||r.id::text,
  'Transformation credits released after verified no-submission evidence',p_evidence);
 update executive_visuals.video_transformation_credit_reservations
  set actual_credits=0,state='released',evidence=p_evidence,settled_at=clock_timestamp() where id=r.id;
 select coalesce(sum(amount),0) into current_balance from executive_visuals.billing_credit_ledger where owner_id=p_owner_id;
 return query select r.id,current_balance,false,true;
end $$;

drop function if exists executive_visuals.get_video_financial_readiness_v1();
create function executive_visuals.get_video_financial_readiness_v1()
returns table(schema_ready boolean,credit_ledger_ready boolean,budget_ready boolean,cost_ledger_ready boolean,
 customer_credit_settlement_ready boolean,transformation_credit_reservation_ready boolean)
language sql security definer set search_path=pg_catalog,executive_visuals as $$
 select to_regclass('executive_visuals.jobs') is not null,
  to_regclass('executive_visuals.billing_credit_ledger') is not null and to_regclass('executive_visuals.billing_credit_reservations') is not null,
  to_regclass('executive_visuals.video_generation_budget_policies') is not null and to_regclass('executive_visuals.video_generation_budget_approvals') is not null and to_regclass('executive_visuals.video_generation_budget_reservations') is not null,
  to_regclass('executive_visuals.video_generation_cost_ledger') is not null,
  to_regprocedure('executive_visuals.settle_video_generation_customer_credits_v1(uuid,uuid,text,bigint,jsonb)') is not null,
  to_regclass('executive_visuals.video_transformation_credit_reservations') is not null
  and to_regprocedure('executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,bigint,text)') is not null
  and to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,bigint,jsonb)') is not null
  and to_regprocedure('executive_visuals.release_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,jsonb)') is not null;
$$;

revoke all on function executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,bigint,text) from public;
revoke all on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,bigint,jsonb) from public;
revoke all on function executive_visuals.release_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,jsonb) from public;
revoke all on function executive_visuals.get_video_financial_readiness_v1() from public;

grant execute on function executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,bigint,text) to executive_visuals_worker_login;
grant execute on function executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,bigint,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.release_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,jsonb) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_financial_readiness_v1() to executive_visuals_api_login,executive_visuals_worker_login;

commit;
