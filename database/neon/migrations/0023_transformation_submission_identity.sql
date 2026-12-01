-- Batch 202: immutable one-submission identity for provider-backed transformations.
-- Source-controlled only. Apply to isolated Neon staging after explicit approval.
begin;

create table executive_visuals.video_transformation_submission_receipts (
 id uuid primary key,
 job_id uuid not null unique references executive_visuals.jobs(id) on delete restrict,
 task_id uuid not null unique references executive_visuals.video_transformation_tasks(id) on delete restrict,
 owner_id uuid not null,
 project_id uuid not null,
 provider text not null check(char_length(provider) between 1 and 100),
 model text not null check(char_length(model) between 1 and 160),
 usage_tag text not null unique check(char_length(usage_tag) between 1 and 64),
 idempotency_key text not null unique check(char_length(idempotency_key) between 1 and 200),
 state text not null check(state in ('dispatching','submitted','unknown','rejected')),
 provider_task_id text,
 dispatch_started_at timestamptz not null default clock_timestamp(),
 provider_accepted_at timestamptz,
 updated_at timestamptz not null default clock_timestamp(),
 check((state='submitted')=(provider_task_id is not null)),
 check((state='submitted')=(provider_accepted_at is not null))
);
create unique index ev_transform_submission_provider_task_uq
 on executive_visuals.video_transformation_submission_receipts(provider,provider_task_id)
 where provider_task_id is not null;
create index ev_transform_submission_owner_created
 on executive_visuals.video_transformation_submission_receipts(owner_id,dispatch_started_at desc);

create table executive_visuals.video_transformation_submission_conflicts (
 id uuid primary key default gen_random_uuid(),
 receipt_id uuid not null references executive_visuals.video_transformation_submission_receipts(id) on delete restrict,
 job_id uuid not null references executive_visuals.jobs(id) on delete restrict,
 task_id uuid not null references executive_visuals.video_transformation_tasks(id) on delete restrict,
 provider text not null,
 expected_provider_task_id text,
 observed_provider_task_id text not null,
 conflicting_receipt_id uuid references executive_visuals.video_transformation_submission_receipts(id) on delete restrict,
 conflicting_task_id uuid references executive_visuals.video_transformation_tasks(id) on delete restrict,
 created_at timestamptz not null default clock_timestamp(),
 unique(receipt_id,observed_provider_task_id),
 check(expected_provider_task_id is null or expected_provider_task_id<>observed_provider_task_id)
);
create index ev_transform_submission_conflict_job
 on executive_visuals.video_transformation_submission_conflicts(job_id,created_at desc);

create or replace function executive_visuals.reject_video_transformation_submission_identity_mutation_v1()
returns trigger language plpgsql set search_path=pg_catalog,executive_visuals as $function$
begin
 if new.id is distinct from old.id or new.job_id is distinct from old.job_id
  or new.task_id is distinct from old.task_id or new.owner_id is distinct from old.owner_id
  or new.project_id is distinct from old.project_id or new.provider is distinct from old.provider
  or new.model is distinct from old.model or new.usage_tag is distinct from old.usage_tag
  or new.idempotency_key is distinct from old.idempotency_key
  or new.dispatch_started_at is distinct from old.dispatch_started_at then
  raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_IDENTITY_IMMUTABLE';
 end if;
 if old.state='submitted' and (new.state is distinct from old.state or new.provider_task_id is distinct from old.provider_task_id
  or new.provider_accepted_at is distinct from old.provider_accepted_at) then
  raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_RECEIPT_IMMUTABLE';
 end if;
 if old.state in ('unknown','rejected') and new.state is distinct from old.state then
  raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_TERMINAL';
 end if;
 if new.state='submitted' and (new.provider_task_id is null or new.provider_accepted_at is null) then
  raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_RECEIPT_INCOMPLETE';
 end if;
 new.updated_at:=clock_timestamp();
 return new;
end;
$function$;
create trigger ev_transform_submission_identity_guard
 before update on executive_visuals.video_transformation_submission_receipts
 for each row execute function executive_visuals.reject_video_transformation_submission_identity_mutation_v1();

create or replace function executive_visuals.begin_video_transformation_submission_v1(
 p_job_id uuid,p_task_id uuid,p_worker_id text,p_lease_token uuid,p_owner_id uuid,p_project_id uuid,
 p_provider text,p_model text,p_idempotency_key text
) returns table(attempt_id uuid,usage_tag text,state text,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $function$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
 prior executive_visuals.video_transformation_submission_receipts%rowtype; new_id uuid; tag_value text;
begin
 if p_job_id is null or p_task_id is null or p_owner_id is null or p_project_id is null or p_lease_token is null
  or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_provider is null or char_length(btrim(p_provider)) not between 1 and 100
  or p_model is null or char_length(btrim(p_model)) not between 1 and 160
  or p_idempotency_key is null or char_length(p_idempotency_key) not between 1 and 200 then
  raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_ARGUMENTS_INVALID';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id
  and project_id=p_project_id and job_type='video.transform' and status='processing'
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_LEASE_INVALID'; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=p_owner_id and project_id=p_project_id for update;
 if t.id is null or t.state<>'submitting' or t.provider_task_id is not null then
  raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_TASK_STATE_INVALID';
 end if;
 select * into prior from executive_visuals.video_transformation_submission_receipts where task_id=p_task_id for update;
 if prior.id is not null then
  if prior.job_id<>p_job_id or prior.owner_id<>p_owner_id or prior.project_id<>p_project_id
   or prior.provider<>p_provider or prior.model<>p_model or prior.idempotency_key<>p_idempotency_key then
   raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_IDENTITY_CONFLICT';
  end if;
  return query select prior.id,prior.usage_tag,prior.state,true;
  return;
 end if;
 new_id:=gen_random_uuid();
 tag_value:='evjob:'||p_job_id::text;
 insert into executive_visuals.video_transformation_submission_receipts(
  id,job_id,task_id,owner_id,project_id,provider,model,usage_tag,idempotency_key,state
 ) values(new_id,p_job_id,p_task_id,p_owner_id,p_project_id,p_provider,p_model,tag_value,p_idempotency_key,'dispatching');
 return query select new_id,tag_value,'dispatching'::text,false;
end;
$function$;

create or replace function executive_visuals.record_video_transformation_provider_receipt_v1(
 p_job_id uuid,p_task_id uuid,p_worker_id text,p_lease_token uuid,p_owner_id uuid,p_project_id uuid,
 p_provider text,p_provider_task_id text
) returns table(receipt_id uuid,usage_tag text,replayed boolean,conflict boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $function$
declare j executive_visuals.jobs%rowtype; r executive_visuals.video_transformation_submission_receipts%rowtype;
 conflicting executive_visuals.video_transformation_submission_receipts%rowtype;
begin
 if p_job_id is null or p_task_id is null or p_owner_id is null or p_project_id is null or p_lease_token is null
  or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_provider is null or char_length(btrim(p_provider)) not between 1 and 100
  or p_provider_task_id is null or char_length(btrim(p_provider_task_id)) not between 1 and 240 then
  raise exception 'VIDEO_TRANSFORMATION_PROVIDER_RECEIPT_ARGUMENTS_INVALID';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id
  and project_id=p_project_id and job_type='video.transform' and status='processing'
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_LEASE_INVALID'; end if;
 select * into r from executive_visuals.video_transformation_submission_receipts
  where job_id=p_job_id and task_id=p_task_id and owner_id=p_owner_id and project_id=p_project_id
   and provider=p_provider for update;
 if r.id is null then raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_INTENT_MISSING'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_provider || ':' || p_provider_task_id,0));
 select * into conflicting from executive_visuals.video_transformation_submission_receipts
  where provider=p_provider and provider_task_id=p_provider_task_id and task_id<>p_task_id for update;
 if conflicting.id is not null then
  insert into executive_visuals.video_transformation_submission_conflicts(
   receipt_id,job_id,task_id,provider,expected_provider_task_id,observed_provider_task_id,
   conflicting_receipt_id,conflicting_task_id
  ) values(r.id,p_job_id,p_task_id,p_provider,null,p_provider_task_id,conflicting.id,conflicting.task_id)
  on conflict(receipt_id,observed_provider_task_id) do nothing;
  return query select r.id,r.usage_tag,true,true;
  return;
 end if;
 if r.state='submitted' then
  if r.provider_task_id<>p_provider_task_id then
   insert into executive_visuals.video_transformation_submission_conflicts(
    receipt_id,job_id,task_id,provider,expected_provider_task_id,observed_provider_task_id
   ) values(r.id,p_job_id,p_task_id,p_provider,r.provider_task_id,p_provider_task_id)
   on conflict(receipt_id,observed_provider_task_id) do nothing;
   return query select r.id,r.usage_tag,true,true;
   return;
  end if;
  return query select r.id,r.usage_tag,true,false;
  return;
 end if;
 if r.state<>'dispatching' then raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_NOT_RECONCILABLE'; end if;
 update executive_visuals.video_transformation_submission_receipts set state='submitted',
  provider_task_id=p_provider_task_id,provider_accepted_at=clock_timestamp()
  where id=r.id;
 return query select r.id,r.usage_tag,false,false;
end;
$function$;

create or replace function executive_visuals.mark_video_transformation_submission_unknown_v1(
 p_job_id uuid,p_task_id uuid,p_worker_id text,p_lease_token uuid,p_owner_id uuid,p_project_id uuid,p_provider text
) returns boolean language plpgsql security definer set search_path=pg_catalog,executive_visuals as $function$
declare j executive_visuals.jobs%rowtype; r executive_visuals.video_transformation_submission_receipts%rowtype;
begin
 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id
  and project_id=p_project_id and job_type='video.transform' and status='processing'
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_LEASE_INVALID'; end if;
 select * into r from executive_visuals.video_transformation_submission_receipts
  where job_id=p_job_id and task_id=p_task_id and owner_id=p_owner_id and project_id=p_project_id
   and provider=p_provider for update;
 if r.id is null then raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_INTENT_MISSING'; end if;
 if r.state='unknown' then return true; end if;
 if r.state<>'dispatching' then raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_NOT_AMBIGUOUS'; end if;
 update executive_visuals.video_transformation_submission_receipts set state='unknown' where id=r.id;
 return true;
end;
$function$;

create or replace function executive_visuals.reject_video_transformation_submission_v1(
 p_job_id uuid,p_task_id uuid,p_worker_id text,p_lease_token uuid,p_owner_id uuid,p_project_id uuid,p_provider text
) returns boolean language plpgsql security definer set search_path=pg_catalog,executive_visuals as $function$
declare j executive_visuals.jobs%rowtype; r executive_visuals.video_transformation_submission_receipts%rowtype;
begin
 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id
  and project_id=p_project_id and job_type='video.transform' and status='processing'
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_LEASE_INVALID'; end if;
 select * into r from executive_visuals.video_transformation_submission_receipts
  where job_id=p_job_id and task_id=p_task_id and owner_id=p_owner_id and project_id=p_project_id
   and provider=p_provider for update;
 if r.id is null then raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_INTENT_MISSING'; end if;
 if r.state='rejected' then return true; end if;
 if r.state<>'dispatching' or r.provider_task_id is not null then
  raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_NOT_REJECTABLE';
 end if;
 update executive_visuals.video_transformation_submission_receipts set state='rejected' where id=r.id;
 return true;
end;
$function$;

create or replace function executive_visuals.get_video_transformation_submission_receipt_v1(
 p_job_id uuid,p_task_id uuid,p_worker_id text,p_lease_token uuid,p_owner_id uuid,p_project_id uuid
) returns table(attempt_id uuid,provider text,model text,usage_tag text,state text,provider_task_id text,conflict_count bigint)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $function$
declare j executive_visuals.jobs%rowtype;
begin
 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id
  and project_id=p_project_id and job_type='video.transform' and status='processing'
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_LEASE_INVALID'; end if;
 return query
 select r.id,r.provider,r.model,r.usage_tag,r.state,r.provider_task_id,count(c.id)::bigint
 from executive_visuals.video_transformation_submission_receipts r
 left join executive_visuals.video_transformation_submission_conflicts c on c.receipt_id=r.id
 where r.job_id=p_job_id and r.task_id=p_task_id and r.owner_id=p_owner_id and r.project_id=p_project_id
 group by r.id;
end;
$function$;

create or replace function executive_visuals.get_video_transformation_submission_readiness_v1()
returns table(receipt_table_ready boolean,conflict_table_ready boolean,identity_guard_ready boolean,begin_rpc_ready boolean,
 provider_receipt_rpc_ready boolean,get_receipt_rpc_ready boolean,unknown_rpc_ready boolean,reject_rpc_ready boolean,unique_provider_task_ready boolean)
language sql stable security definer set search_path=pg_catalog,executive_visuals as $function$
 select to_regclass('executive_visuals.video_transformation_submission_receipts') is not null,
  to_regclass('executive_visuals.video_transformation_submission_conflicts') is not null,
  to_regprocedure('executive_visuals.reject_video_transformation_submission_identity_mutation_v1()') is not null,
  to_regprocedure('executive_visuals.begin_video_transformation_submission_v1(uuid,uuid,text,uuid,uuid,uuid,text,text,text)') is not null,
  to_regprocedure('executive_visuals.record_video_transformation_provider_receipt_v1(uuid,uuid,text,uuid,uuid,uuid,text,text)') is not null,
  to_regprocedure('executive_visuals.get_video_transformation_submission_receipt_v1(uuid,uuid,text,uuid,uuid,uuid)') is not null,
  to_regprocedure('executive_visuals.mark_video_transformation_submission_unknown_v1(uuid,uuid,text,uuid,uuid,uuid,text)') is not null,
  to_regprocedure('executive_visuals.reject_video_transformation_submission_v1(uuid,uuid,text,uuid,uuid,uuid,text)') is not null,
  to_regclass('executive_visuals.ev_transform_submission_provider_task_uq') is not null;
$function$;

revoke all on executive_visuals.video_transformation_submission_receipts from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on executive_visuals.video_transformation_submission_conflicts from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.begin_video_transformation_submission_v1(uuid,uuid,text,uuid,uuid,uuid,text,text,text) from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.record_video_transformation_provider_receipt_v1(uuid,uuid,text,uuid,uuid,uuid,text,text) from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.get_video_transformation_submission_receipt_v1(uuid,uuid,text,uuid,uuid,uuid) from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.mark_video_transformation_submission_unknown_v1(uuid,uuid,text,uuid,uuid,uuid,text) from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.reject_video_transformation_submission_v1(uuid,uuid,text,uuid,uuid,uuid,text) from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.get_video_transformation_submission_readiness_v1() from public,executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.begin_video_transformation_submission_v1(uuid,uuid,text,uuid,uuid,uuid,text,text,text) to executive_visuals_worker_login;
grant execute on function executive_visuals.record_video_transformation_provider_receipt_v1(uuid,uuid,text,uuid,uuid,uuid,text,text) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_submission_receipt_v1(uuid,uuid,text,uuid,uuid,uuid) to executive_visuals_worker_login;
grant execute on function executive_visuals.mark_video_transformation_submission_unknown_v1(uuid,uuid,text,uuid,uuid,uuid,text) to executive_visuals_worker_login;
grant execute on function executive_visuals.reject_video_transformation_submission_v1(uuid,uuid,text,uuid,uuid,uuid,text) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_submission_readiness_v1() to executive_visuals_worker_login;

commit;
