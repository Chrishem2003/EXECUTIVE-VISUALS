-- Enforce the server-resolved subscription concurrency ceiling at the same
-- transaction boundary that creates billable video jobs and reserves credits.
-- The 8-argument compatibility overload permits only idempotent replays.
-- Source-controlled for isolated staging verification; do not apply to production.
begin;

create or replace function executive_visuals.enqueue_video_generation_job_v1(
 p_owner_id uuid,
 p_project_id uuid,
 p_idempotency_key text,
 p_input jsonb,
 p_budget_approval_id uuid,
 p_reserved_amount numeric,
 p_reserved_credits bigint,
 p_max_attempts integer,
 p_max_concurrent_jobs integer
) returns table(
 job_id uuid,
 job_status text,
 idempotent_replay boolean,
 budget_reservation_id uuid,
 credit_reservation_id uuid,
 available_credits bigint
)
language plpgsql security definer
set search_path=pg_catalog,executive_visuals
as $$
declare
 queued record;
 reserved record;
 credit_key text;
 active_video_jobs bigint;
 job_row executive_visuals.jobs;
 budget_row executive_visuals.video_generation_budget_reservations;
 credit_row executive_visuals.billing_credit_reservations;
 lifecycle_valid boolean:=false;
begin
 if p_owner_id is null or p_budget_approval_id is null
  or p_idempotency_key is null or char_length(p_idempotency_key) not between 1 and 200
  or p_input is null or jsonb_typeof(p_input)<>'object'
  or octet_length(p_input::text)>1048576
  or coalesce(p_input->>'provider','')=''
  or coalesce(p_input->>'model','')=''
  or coalesce(p_input->>'requestHash','') !~ '^[a-f0-9]{64}$'
  or p_reserved_amount is null or p_reserved_amount<=0 or p_reserved_amount>1000000
  or p_reserved_credits is null or p_reserved_credits<1 or p_reserved_credits>100000000
  or p_max_attempts is null or p_max_attempts not between 1 and 10 then
  raise exception 'VIDEO_ENQUEUE_ARGUMENTS_INVALID';
 end if;

 -- Serialize all billable video admissions for this account. The lock is held
 -- until the caller's transaction commits or rolls back.
 perform pg_catalog.pg_advisory_xact_lock(
  pg_catalog.hashtextextended('video-generation-owner:'||p_owner_id::text,0)
 );

 select * into queued from executive_visuals.enqueue_job_v1(
  p_owner_id,p_project_id,'video.generate',p_input,p_idempotency_key,p_max_attempts
 );
 if queued.job_id is null then raise exception 'VIDEO_ENQUEUE_JOB_ADMISSION_FAILED'; end if;

 -- Replays do not create additional concurrent work and must remain replayable
 -- after plan change or expiry. New jobs must have the trusted plan limit
 -- resolved by the authenticated server, passed separately from job input.
 if not coalesce(queued.replayed,false) then
  if p_max_concurrent_jobs is null or p_max_concurrent_jobs not between 1 and 10000 then
   raise exception 'SUBSCRIPTION_LIMIT_NOT_CONFIGURED' using errcode='42501';
  end if;
  select count(*) into active_video_jobs
  from executive_visuals.jobs j
  where j.owner_id=p_owner_id
    and j.job_type='video.generate'
    and j.status in ('queued','processing');
  if active_video_jobs>p_max_concurrent_jobs then
   raise exception 'SUBSCRIPTION_LIMIT_EXCEEDED' using errcode='42501';
  end if;
 end if;

 credit_key:='video-generation-reserve:'||queued.job_id::text;
 select * into reserved from executive_visuals.reserve_video_generation_financials_v1(
  queued.job_id,p_owner_id,p_budget_approval_id,p_reserved_amount,p_reserved_credits,credit_key
 );
 if reserved.budget_reservation_id is null or reserved.credit_reservation_id is null then
  raise exception 'VIDEO_ENQUEUE_FINANCIAL_RESERVATION_FAILED';
 end if;

 -- Preserve the lifecycle guard from migration 0014 on every idempotent
 -- replay, including calls through the legacy 8-argument overload.
 if coalesce(queued.replayed,false) then
  select * into job_row from executive_visuals.jobs
   where id=queued.job_id and owner_id=p_owner_id and job_type='video.generate'
   for update;
  select reservation.* into budget_row from executive_visuals.video_generation_budget_reservations as reservation
   where reservation.job_id=queued.job_id for update;
  select reservation.* into credit_row from executive_visuals.billing_credit_reservations as reservation
   where reservation.job_id=queued.job_id for update;

  if job_row.id is null or budget_row.id is null or credit_row.id is null
   or budget_row.owner_id is distinct from p_owner_id
   or credit_row.owner_id is distinct from p_owner_id
   or budget_row.approval_id is distinct from p_budget_approval_id
   or budget_row.reserved_amount is distinct from p_reserved_amount
   or credit_row.reserved_credits is distinct from p_reserved_credits then
   raise exception 'VIDEO_FINANCIAL_REPLAY_RESERVATION_CONFLICT';
  end if;

  if job_row.status in ('queued','processing','reviewing','blocked','needs_input') then
   lifecycle_valid:=budget_row.state='reserved'
    and credit_row.state in ('reserved','settled');
   if credit_row.state='settled' then
    lifecycle_valid:=lifecycle_valid
     and credit_row.actual_credits is not null
     and jsonb_typeof(credit_row.evidence)='object'
     and coalesce(credit_row.evidence->>'provider','')=budget_row.provider
     and coalesce(credit_row.evidence->>'evidenceId','')<>''
     and coalesce(credit_row.evidence->>'evidenceReference','')<>'';
   end if;
  elsif job_row.status in ('succeeded','partial') then
   lifecycle_valid:=budget_row.state='settled'
    and credit_row.state='settled'
    and budget_row.actual_amount is not null
    and credit_row.actual_credits is not null;
  elsif job_row.status in ('failed','cancelled') then
   lifecycle_valid:=budget_row.state='released'
    and credit_row.state='released'
    and credit_row.actual_credits=0
    and coalesce(credit_row.evidence->>'evidenceType','') in
      ('verified_no_charge_cancellation','verified_no_submission');
  end if;

  if not lifecycle_valid then
   raise exception 'VIDEO_FINANCIAL_REPLAY_LIFECYCLE_CONFLICT';
  end if;
 end if;

 return query select queued.job_id,queued.status,queued.replayed,
  reserved.budget_reservation_id,reserved.credit_reservation_id,reserved.available_credits;
end $$;

-- Legacy 8-argument callers can replay an existing idempotent job, but cannot
-- admit a new job without a server-resolved concurrency ceiling.
create or replace function executive_visuals.enqueue_video_generation_job_v1(
 p_owner_id uuid,
 p_project_id uuid,
 p_idempotency_key text,
 p_input jsonb,
 p_budget_approval_id uuid,
 p_reserved_amount numeric,
 p_reserved_credits bigint,
 p_max_attempts integer default 2
) returns table(
 job_id uuid,
 job_status text,
 idempotent_replay boolean,
 budget_reservation_id uuid,
 credit_reservation_id uuid,
 available_credits bigint
)
language sql security definer
set search_path=pg_catalog,executive_visuals
as $$
 select * from executive_visuals.enqueue_video_generation_job_v1(
  p_owner_id,p_project_id,p_idempotency_key,p_input,p_budget_approval_id,
  p_reserved_amount,p_reserved_credits,p_max_attempts,null::integer
 )
$$;

comment on function executive_visuals.enqueue_video_generation_job_v1(uuid,uuid,text,jsonb,uuid,numeric,bigint,integer,integer)
 is 'Atomically serializes owner video admissions and enforces the server-resolved maxConcurrentJobs plan limit before financial reservation.';

revoke all on function executive_visuals.enqueue_video_generation_job_v1(uuid,uuid,text,jsonb,uuid,numeric,bigint,integer,integer) from public;
grant execute on function executive_visuals.enqueue_video_generation_job_v1(uuid,uuid,text,jsonb,uuid,numeric,bigint,integer,integer) to executive_visuals_api_login;
revoke all on function executive_visuals.enqueue_video_generation_job_v1(uuid,uuid,text,jsonb,uuid,numeric,bigint,integer) from public;
commit;
