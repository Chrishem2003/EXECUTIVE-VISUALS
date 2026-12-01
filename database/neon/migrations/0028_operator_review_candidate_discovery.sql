-- Batch 208: discover ambiguous submissions and constrain absence-review creation.
begin;

create or replace function executive_visuals.open_video_transformation_submission_operator_review_v1(
 p_receipt_id uuid,p_actor_id uuid,p_decision text,p_observed_provider_task_id text,
 p_evidence_type text,p_evidence_reference text,p_evidence_sha256 text,p_rationale text
) returns table(review_id uuid,status text,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
declare r executive_visuals.video_transformation_submission_receipts%rowtype;
 j executive_visuals.jobs%rowtype;
 t executive_visuals.video_transformation_tasks%rowtype;
 prior executive_visuals.video_transformation_submission_operator_reviews%rowtype;
 new_id uuid;
begin
 if p_receipt_id is null or p_actor_id is null or p_decision is null
  or p_decision not in ('provider_task_found','provider_absence_confirmed')
  or (p_decision='provider_task_found' and (p_observed_provider_task_id is null or char_length(btrim(p_observed_provider_task_id)) not between 1 and 240))
  or (p_decision='provider_absence_confirmed' and p_observed_provider_task_id is not null)
  or p_evidence_type is null or char_length(btrim(p_evidence_type)) not between 1 and 80
  or p_evidence_reference is null or char_length(btrim(p_evidence_reference)) not between 1 and 500
  or p_evidence_sha256 is null or p_evidence_sha256 !~ '^[a-f0-9]{64}$'
  or p_rationale is null or char_length(btrim(p_rationale)) not between 12 and 2000 then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_REVIEW_ARGUMENTS_INVALID';
 end if;
 -- Read the receipt identity first, then lock job -> task -> receipt in the
 -- same order as the worker to avoid operator/worker lock inversion.
 select * into r from executive_visuals.video_transformation_submission_receipts receipt_row
  where receipt_row.id=p_receipt_id;
 if r.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_REVIEW_RECEIPT_NOT_AMBIGUOUS'; end if;
 select * into j from executive_visuals.jobs job_row
  where job_row.id=r.job_id and job_row.owner_id=r.owner_id and job_row.project_id=r.project_id
   and job_row.job_type='video.transform' and job_row.status in ('processing','queued','quarantined') for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_REVIEW_JOB_NOT_ELIGIBLE'; end if;
 select * into t from executive_visuals.video_transformation_tasks task_row
  where task_row.id=r.task_id and task_row.job_id=r.job_id
   and task_row.owner_id=r.owner_id and task_row.project_id=r.project_id for update;
 if t.id is null or t.provider_task_id is not null or t.state not in ('submitting','submission_unknown')
  or t.provider is distinct from r.provider or t.model is distinct from r.model then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_REVIEW_TASK_NOT_AMBIGUOUS';
 end if;
 select * into r from executive_visuals.video_transformation_submission_receipts receipt_row
  where receipt_row.id=p_receipt_id and receipt_row.job_id=j.id and receipt_row.task_id=t.id for update;
 if r.id is null or r.state not in ('unknown','dispatching') or r.provider_task_id is not null then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_REVIEW_RECEIPT_NOT_AMBIGUOUS';
 end if;
 if p_decision='provider_absence_confirmed' and (r.state<>'unknown' or t.state<>'submission_unknown') then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_ABSENCE_NOT_READY';
 end if;
 if p_decision='provider_task_found' then
  perform pg_advisory_xact_lock(hashtextextended(r.provider || ':' || p_observed_provider_task_id,0));
  if exists(select 1 from executive_visuals.video_transformation_submission_receipts receipt_row
    where receipt_row.provider=r.provider and receipt_row.provider_task_id=p_observed_provider_task_id and receipt_row.task_id<>r.task_id)
   or exists(select 1 from executive_visuals.video_transformation_tasks task_row
    where task_row.provider=r.provider and task_row.provider_task_id=p_observed_provider_task_id and task_row.id<>r.task_id) then
   raise exception 'VIDEO_TRANSFORMATION_OPERATOR_PROVIDER_TASK_CONFLICT';
  end if;
 end if;
 select * into prior from executive_visuals.video_transformation_submission_operator_reviews review_row
  where review_row.receipt_id=p_receipt_id for update;
 if prior.id is not null then
  if prior.opened_by<>p_actor_id or prior.decision<>p_decision
   or prior.observed_provider_task_id is distinct from p_observed_provider_task_id
   or prior.evidence_type<>p_evidence_type or prior.evidence_reference<>p_evidence_reference
   or prior.evidence_sha256<>p_evidence_sha256 or prior.rationale<>p_rationale then
   raise exception 'VIDEO_TRANSFORMATION_OPERATOR_REVIEW_ALREADY_EXISTS';
  end if;
  return query select prior.id,prior.status,true; return;
 end if;
 new_id:=gen_random_uuid();
 insert into executive_visuals.video_transformation_submission_operator_reviews(
  id,receipt_id,job_id,task_id,provider,decision,observed_provider_task_id,opened_by,
  evidence_type,evidence_reference,evidence_sha256,rationale
 ) values(new_id,r.id,r.job_id,r.task_id,r.provider,p_decision,p_observed_provider_task_id,p_actor_id,
  p_evidence_type,p_evidence_reference,p_evidence_sha256,p_rationale);
 insert into executive_visuals.video_transformation_submission_operator_review_events(
  review_id,actor_id,event_type,evidence_reference,evidence_sha256,rationale
 ) values(new_id,p_actor_id,'opened',p_evidence_reference,p_evidence_sha256,p_rationale);
 return query select new_id,'pending'::text,false;
end;
$function$;

create or replace function executive_visuals.list_video_transformation_submission_operator_review_candidates_v1(
 p_limit integer default 100
) returns table(receipt_id uuid,job_id uuid,task_id uuid,owner_id uuid,project_id uuid,
 provider text,model text,receipt_state text,task_state text,job_status text,
 created_at timestamptz,updated_at timestamptz,lease_expires_at timestamptz,usage_tag text)
language plpgsql stable security definer set search_path=pg_catalog,executive_visuals,pg_temp as $function$
begin
 if p_limit is null or p_limit not between 1 and 200 then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_REVIEW_QUERY_INVALID';
 end if;
 return query
 select receipt_row.id,receipt_row.job_id,receipt_row.task_id,receipt_row.owner_id,receipt_row.project_id,
  receipt_row.provider,receipt_row.model,receipt_row.state,task_row.state,job_row.status,
  receipt_row.dispatch_started_at,receipt_row.updated_at,job_row.lease_expires_at,receipt_row.usage_tag
 from executive_visuals.video_transformation_submission_receipts receipt_row
 join executive_visuals.video_transformation_tasks task_row
  on task_row.id=receipt_row.task_id and task_row.job_id=receipt_row.job_id
 join executive_visuals.jobs job_row
  on job_row.id=receipt_row.job_id and job_row.owner_id=receipt_row.owner_id and job_row.project_id=receipt_row.project_id
 left join executive_visuals.video_transformation_submission_operator_reviews review_row
  on review_row.receipt_id=receipt_row.id
 where receipt_row.state in ('dispatching','unknown') and receipt_row.provider_task_id is null
  and task_row.state in ('submitting','submission_unknown') and task_row.provider_task_id is null
  and task_row.provider=receipt_row.provider and task_row.model=receipt_row.model
  and job_row.job_type='video.transform' and job_row.status in ('processing','queued','quarantined')
  and review_row.id is null
 order by job_row.updated_at desc,receipt_row.dispatch_started_at desc
 limit p_limit;
end;
$function$;

alter function executive_visuals.open_video_transformation_submission_operator_review_v1(uuid,uuid,text,text,text,text,text,text)
 set search_path=pg_catalog,executive_visuals,pg_temp;
revoke all on function executive_visuals.open_video_transformation_submission_operator_review_v1(uuid,uuid,text,text,text,text,text,text)
 from public,executive_visuals_worker_login;
revoke all on function executive_visuals.list_video_transformation_submission_operator_review_candidates_v1(integer)
 from public,executive_visuals_worker_login;
grant execute on function executive_visuals.open_video_transformation_submission_operator_review_v1(uuid,uuid,text,text,text,text,text,text)
 to executive_visuals_api_login;
grant execute on function executive_visuals.list_video_transformation_submission_operator_review_candidates_v1(integer)
 to executive_visuals_api_login;

commit;
