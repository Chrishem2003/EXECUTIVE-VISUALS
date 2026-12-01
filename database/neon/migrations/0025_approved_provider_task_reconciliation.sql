-- Batch 206: apply a two-person-approved provider task ID to the original leased transformation.
-- This reconciles an existing provider task; it never submits another generation or settles credits.
begin;

alter table executive_visuals.video_transformation_submission_operator_review_events
 add column worker_id text;
alter table executive_visuals.video_transformation_submission_operator_review_events
 drop constraint if exists video_transformation_submission_operator_review_events_event_type_check;
alter table executive_visuals.video_transformation_submission_operator_review_events
 drop constraint if exists video_transformation_submission_operator_revie_event_type_check;
alter table executive_visuals.video_transformation_submission_operator_review_events
 add constraint ev_transform_operator_review_event_type_check
 check(event_type in ('opened','approved','rejected','reconciled'));
alter table executive_visuals.video_transformation_submission_operator_review_events
 add constraint ev_transform_operator_review_event_worker_check
 check((event_type='reconciled')=(worker_id is not null));
alter table executive_visuals.video_transformation_submission_operator_review_events
 add constraint ev_transform_operator_review_event_worker_id_check
 check(worker_id is null or char_length(btrim(worker_id)) between 1 and 128);

-- Permit the one evidence-backed unknown -> submitted transition only inside the
-- lease-fenced operator reconciliation RPC. All other terminal receipt transitions
-- remain immutable.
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
 if old.state in ('unknown','rejected') and new.state is distinct from old.state
  and not (old.state='unknown' and new.state='submitted'
   and coalesce(current_setting('executive_visuals.operator_reconciliation',true),'off')='on') then
  raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_TERMINAL';
 end if;
 if new.state='submitted' and (new.provider_task_id is null or new.provider_accepted_at is null) then
  raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_RECEIPT_INCOMPLETE';
 end if;
 new.updated_at:=clock_timestamp();
 return new;
end;
$function$;

create or replace function executive_visuals.reconcile_approved_video_transformation_submission_v1(
 p_job_id uuid,p_task_id uuid,p_worker_id text,p_lease_token uuid,p_owner_id uuid,p_project_id uuid
) returns table(reconciled boolean,receipt_id uuid,provider_task_id text,provider text,model text,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $function$
declare
 j executive_visuals.jobs%rowtype;
 t executive_visuals.video_transformation_tasks%rowtype;
 r executive_visuals.video_transformation_submission_receipts%rowtype;
 review executive_visuals.video_transformation_submission_operator_reviews%rowtype;
 conflicting executive_visuals.video_transformation_submission_receipts%rowtype;
 changed boolean;
begin
 if p_job_id is null or p_task_id is null or p_owner_id is null or p_project_id is null
  or p_lease_token is null or p_worker_id is null
  or char_length(btrim(p_worker_id)) not between 1 and 128 then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_RECONCILIATION_ARGUMENTS_INVALID';
 end if;

 select * into j from executive_visuals.jobs where id=p_job_id and owner_id=p_owner_id
  and project_id=p_project_id and job_type='video.transform' and status='processing'
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_RECONCILIATION_LEASE_INVALID'; end if;

 select * into t from executive_visuals.video_transformation_tasks
  where id=p_task_id and job_id=p_job_id and owner_id=p_owner_id and project_id=p_project_id for update;
 if t.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_RECONCILIATION_TASK_NOT_FOUND'; end if;

 select * into r from executive_visuals.video_transformation_submission_receipts
  where job_id=p_job_id and task_id=p_task_id and owner_id=p_owner_id and project_id=p_project_id for update;
 if r.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_RECONCILIATION_RECEIPT_NOT_FOUND'; end if;

 select * into review from executive_visuals.video_transformation_submission_operator_reviews review_row
  where review_row.receipt_id=r.id for update;
 if review.id is null or review.status<>'approved' or review.decision<>'provider_task_found'
  or review.reviewed_by is null or review.reviewed_by=review.opened_by
  or review.observed_provider_task_id is null then
  return query select false,null::uuid,null::text,null::text,null::text,false;
  return;
 end if;

 perform pg_advisory_xact_lock(hashtextextended(r.provider || ':' || review.observed_provider_task_id,0));
 select * into conflicting from executive_visuals.video_transformation_submission_receipts receipt_row
  where receipt_row.provider=r.provider and receipt_row.provider_task_id=review.observed_provider_task_id
   and receipt_row.task_id<>p_task_id for update;
 if conflicting.id is not null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_PROVIDER_TASK_CONFLICT'; end if;
 if exists(select 1 from executive_visuals.video_transformation_tasks task_row
  where task_row.provider=r.provider and task_row.provider_task_id=review.observed_provider_task_id
   and task_row.id<>p_task_id) then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_PROVIDER_TASK_CONFLICT';
 end if;

 if r.state='submitted' and r.provider_task_id is distinct from review.observed_provider_task_id then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_RECEIPT_ID_CONFLICT';
 end if;
 if t.provider_task_id is not null and t.provider_task_id is distinct from review.observed_provider_task_id then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_TASK_ID_CONFLICT';
 end if;

 if r.state='submitted' and t.provider_task_id=review.observed_provider_task_id
  and t.state in ('submitted','processing','succeeded','failed','cancelled') then
  return query select true,r.id,review.observed_provider_task_id,r.provider,r.model,true;
  return;
 end if;

 if r.state not in ('dispatching','unknown','submitted') then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_RECEIPT_NOT_RECONCILABLE';
 end if;
 if t.state not in ('submitting','submission_unknown','submitted','processing','succeeded','failed','cancelled') then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_TASK_NOT_RECONCILABLE';
 end if;

 if r.state<>'submitted' then
  if r.state='unknown' then perform set_config('executive_visuals.operator_reconciliation','on',true); end if;
  update executive_visuals.video_transformation_submission_receipts
   set state='submitted',provider_task_id=review.observed_provider_task_id,provider_accepted_at=clock_timestamp()
   where id=r.id;
  if r.state='unknown' then perform set_config('executive_visuals.operator_reconciliation','off',true); end if;
 end if;

 if t.state in ('submitting','submission_unknown') then
  select executive_visuals.transition_video_transformation_task_v1(
   p_task_id,p_job_id,p_worker_id,p_lease_token,t.state,'submitted',
   review.observed_provider_task_id,r.provider,r.model,null,null
  ) into changed;
  if changed is distinct from true then
   raise exception 'VIDEO_TRANSFORMATION_OPERATOR_TASK_TRANSITION_FAILED';
  end if;
 elsif t.provider_task_id is distinct from review.observed_provider_task_id then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_TASK_ID_CONFLICT';
 end if;

 insert into executive_visuals.video_transformation_submission_operator_review_events(
  review_id,actor_id,event_type,evidence_reference,evidence_sha256,rationale,worker_id
 ) values(review.id,review.reviewed_by,'reconciled',review.review_evidence_reference,
  review.review_evidence_sha256,'Approved provider task ID attached to the original transformation under a fenced worker lease.',p_worker_id);

 return query select true,r.id,review.observed_provider_task_id,r.provider,r.model,false;
end;
$function$;

create or replace function executive_visuals.get_video_transformation_operator_reconciliation_readiness_v1()
returns table(review_event_worker_column_ready boolean,reconciliation_rpc_ready boolean,
 worker_only_grant_ready boolean,append_only_event_guard_ready boolean)
language sql stable security definer set search_path=pg_catalog,executive_visuals as $function$
 select exists(select 1 from information_schema.columns
   where table_schema='executive_visuals' and table_name='video_transformation_submission_operator_review_events'
    and column_name='worker_id'),
  to_regprocedure('executive_visuals.reconcile_approved_video_transformation_submission_v1(uuid,uuid,text,uuid,uuid,uuid)') is not null,
  has_function_privilege('executive_visuals_worker_login',
   'executive_visuals.reconcile_approved_video_transformation_submission_v1(uuid,uuid,text,uuid,uuid,uuid)','EXECUTE'),
  exists(select 1 from pg_trigger where tgrelid='executive_visuals.video_transformation_submission_operator_review_events'::regclass
   and tgname='ev_transform_operator_review_event_guard' and not tgisinternal);
$function$;

revoke all on function executive_visuals.reconcile_approved_video_transformation_submission_v1(uuid,uuid,text,uuid,uuid,uuid)
 from public,executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.reconcile_approved_video_transformation_submission_v1(uuid,uuid,text,uuid,uuid,uuid)
 to executive_visuals_worker_login;
revoke all on function executive_visuals.get_video_transformation_operator_reconciliation_readiness_v1()
 from public,executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_operator_reconciliation_readiness_v1()
 to executive_visuals_worker_login;

commit;
