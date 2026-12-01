-- Batch 204: two-person, append-only operator review for ambiguous provider submissions.
-- Source-controlled only. Apply to isolated Neon staging after explicit approval.
begin;

create table executive_visuals.video_transformation_submission_operator_reviews (
 id uuid primary key default gen_random_uuid(),
 receipt_id uuid not null references executive_visuals.video_transformation_submission_receipts(id) on delete restrict,
 job_id uuid not null references executive_visuals.jobs(id) on delete restrict,
 task_id uuid not null references executive_visuals.video_transformation_tasks(id) on delete restrict,
 provider text not null check(char_length(provider) between 1 and 100),
 decision text not null check(decision in ('provider_task_found','provider_absence_confirmed')),
 observed_provider_task_id text,
 opened_by uuid not null,
 evidence_type text not null check(char_length(evidence_type) between 1 and 80),
 evidence_reference text not null check(char_length(evidence_reference) between 1 and 500),
 evidence_sha256 text not null check(evidence_sha256 ~ '^[a-f0-9]{64}$'),
 rationale text not null check(char_length(rationale) between 12 and 2000),
 status text not null default 'pending' check(status in ('pending','approved','rejected')),
 reviewed_by uuid,
 review_evidence_reference text,
 review_evidence_sha256 text,
 review_rationale text,
 created_at timestamptz not null default clock_timestamp(),
 reviewed_at timestamptz,
 check((decision='provider_task_found')=(observed_provider_task_id is not null)),
 check((status='pending')=(reviewed_by is null and reviewed_at is null)),
 check((status='pending')=(review_evidence_reference is null and review_evidence_sha256 is null and review_rationale is null)),
 check(review_evidence_sha256 is null or review_evidence_sha256 ~ '^[a-f0-9]{64}$'),
 check(review_evidence_reference is null or char_length(review_evidence_reference) between 1 and 500),
 check(review_rationale is null or char_length(review_rationale) between 12 and 2000),
 check(reviewed_by is null or reviewed_by<>opened_by)
);
create unique index ev_transform_operator_review_receipt_uq
 on executive_visuals.video_transformation_submission_operator_reviews(receipt_id);
create index ev_transform_operator_review_queue_idx
 on executive_visuals.video_transformation_submission_operator_reviews(status,created_at desc);
create index ev_transform_operator_review_job_idx
 on executive_visuals.video_transformation_submission_operator_reviews(job_id,created_at desc);

create table executive_visuals.video_transformation_submission_operator_review_events (
 id uuid primary key default gen_random_uuid(),
 review_id uuid not null references executive_visuals.video_transformation_submission_operator_reviews(id) on delete restrict,
 actor_id uuid not null,
 event_type text not null check(event_type in ('opened','approved','rejected')),
 evidence_reference text,
 evidence_sha256 text,
 rationale text,
 created_at timestamptz not null default clock_timestamp(),
 check(evidence_sha256 is null or evidence_sha256 ~ '^[a-f0-9]{64}$')
);
create index ev_transform_operator_review_events_idx
 on executive_visuals.video_transformation_submission_operator_review_events(review_id,created_at);

create or replace function executive_visuals.guard_video_transformation_operator_review_v1()
returns trigger language plpgsql set search_path=pg_catalog,executive_visuals as $function$
begin
 if tg_op='DELETE' then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_REVIEW_IMMUTABLE'; end if;
 if new.id is distinct from old.id or new.receipt_id is distinct from old.receipt_id
  or new.job_id is distinct from old.job_id or new.task_id is distinct from old.task_id
  or new.provider is distinct from old.provider or new.decision is distinct from old.decision
  or new.observed_provider_task_id is distinct from old.observed_provider_task_id
  or new.opened_by is distinct from old.opened_by or new.evidence_type is distinct from old.evidence_type
  or new.evidence_reference is distinct from old.evidence_reference
  or new.evidence_sha256 is distinct from old.evidence_sha256 or new.rationale is distinct from old.rationale
  or new.created_at is distinct from old.created_at then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_REVIEW_IDENTITY_IMMUTABLE';
 end if;
 if old.status<>'pending' or new.status not in ('approved','rejected') or new.reviewed_by is null
  or new.reviewed_at is null or new.reviewed_by=old.opened_by
  or new.review_evidence_reference is null or new.review_evidence_sha256 is null
  or new.review_rationale is null then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_REVIEW_TRANSITION_INVALID';
 end if;
 return new;
end;
$function$;
create trigger ev_transform_operator_review_guard
 before update or delete on executive_visuals.video_transformation_submission_operator_reviews
 for each row execute function executive_visuals.guard_video_transformation_operator_review_v1();

create or replace function executive_visuals.reject_video_transformation_operator_review_event_mutation_v1()
returns trigger language plpgsql set search_path=pg_catalog,executive_visuals as $function$
begin raise exception 'VIDEO_TRANSFORMATION_OPERATOR_REVIEW_EVENT_IMMUTABLE'; end;
$function$;
create trigger ev_transform_operator_review_event_guard
 before update or delete on executive_visuals.video_transformation_submission_operator_review_events
 for each row execute function executive_visuals.reject_video_transformation_operator_review_event_mutation_v1();

create or replace function executive_visuals.open_video_transformation_submission_operator_review_v1(
 p_receipt_id uuid,p_actor_id uuid,p_decision text,p_observed_provider_task_id text,
 p_evidence_type text,p_evidence_reference text,p_evidence_sha256 text,p_rationale text
) returns table(review_id uuid,status text,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $function$
declare r executive_visuals.video_transformation_submission_receipts%rowtype;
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
 select * into r from executive_visuals.video_transformation_submission_receipts where id=p_receipt_id for update;
 if r.id is null or r.state not in ('unknown','dispatching') then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_REVIEW_RECEIPT_NOT_AMBIGUOUS';
 end if;
 if p_decision='provider_task_found' then
  perform pg_advisory_xact_lock(hashtextextended(r.provider || ':' || p_observed_provider_task_id,0));
  if exists(select 1 from executive_visuals.video_transformation_submission_receipts
    where provider=r.provider and provider_task_id=p_observed_provider_task_id and task_id<>r.task_id) then
   raise exception 'VIDEO_TRANSFORMATION_OPERATOR_PROVIDER_TASK_CONFLICT';
  end if;
 end if;
 select * into prior from executive_visuals.video_transformation_submission_operator_reviews
  where receipt_id=p_receipt_id for update;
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

create or replace function executive_visuals.decide_video_transformation_submission_operator_review_v1(
 p_review_id uuid,p_actor_id uuid,p_decision text,p_evidence_reference text,
 p_evidence_sha256 text,p_rationale text
) returns table(review_id uuid,status text,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $function$
declare r executive_visuals.video_transformation_submission_operator_reviews%rowtype;
begin
 if p_review_id is null or p_actor_id is null or p_decision is null or p_decision not in ('approved','rejected')
  or p_evidence_reference is null or char_length(btrim(p_evidence_reference)) not between 1 and 500
  or p_evidence_sha256 is null or p_evidence_sha256 !~ '^[a-f0-9]{64}$'
  or p_rationale is null or char_length(btrim(p_rationale)) not between 12 and 2000 then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_REVIEW_DECISION_ARGUMENTS_INVALID';
 end if;
 select * into r from executive_visuals.video_transformation_submission_operator_reviews where id=p_review_id for update;
 if r.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_REVIEW_NOT_FOUND'; end if;
 if r.status<>'pending' then
  if r.status=p_decision and r.reviewed_by=p_actor_id and r.review_evidence_sha256=p_evidence_sha256
   and r.review_evidence_reference=p_evidence_reference and r.review_rationale=p_rationale then
   return query select r.id,r.status,true; return;
  end if;
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_REVIEW_ALREADY_DECIDED';
 end if;
 if r.opened_by=p_actor_id then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_TWO_PERSON_APPROVAL_REQUIRED'; end if;
 if p_decision='approved' and r.decision='provider_task_found' then
  perform pg_advisory_xact_lock(hashtextextended(r.provider || ':' || r.observed_provider_task_id,0));
  if exists(select 1 from executive_visuals.video_transformation_submission_receipts
    where provider=r.provider and provider_task_id=r.observed_provider_task_id and task_id<>r.task_id) then
   raise exception 'VIDEO_TRANSFORMATION_OPERATOR_PROVIDER_TASK_CONFLICT';
  end if;
 end if;
 update executive_visuals.video_transformation_submission_operator_reviews
 set status=p_decision,reviewed_by=p_actor_id,reviewed_at=clock_timestamp(),
  review_evidence_reference=p_evidence_reference,review_evidence_sha256=p_evidence_sha256,
  review_rationale=p_rationale where id=r.id;
 insert into executive_visuals.video_transformation_submission_operator_review_events(
  review_id,actor_id,event_type,evidence_reference,evidence_sha256,rationale
 ) values(r.id,p_actor_id,p_decision,p_evidence_reference,p_evidence_sha256,p_rationale);
 return query select r.id,p_decision,false;
end;
$function$;

create or replace function executive_visuals.list_video_transformation_submission_operator_reviews_v1(
 p_status text default null,p_limit integer default 100
) returns table(review_id uuid,receipt_id uuid,job_id uuid,task_id uuid,provider text,decision text,
 observed_provider_task_id text,opened_by uuid,evidence_type text,evidence_reference text,evidence_sha256 text,
 rationale text,status text,reviewed_by uuid,review_evidence_reference text,review_evidence_sha256 text,
 review_rationale text,created_at timestamptz,reviewed_at timestamptz)
language plpgsql stable security definer set search_path=pg_catalog,executive_visuals as $function$
begin
 if p_limit is null or p_limit not between 1 and 200 or (p_status is not null and p_status not in ('pending','approved','rejected')) then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_REVIEW_QUERY_INVALID';
 end if;
 return query select r.id,r.receipt_id,r.job_id,r.task_id,r.provider,r.decision,r.observed_provider_task_id,
  r.opened_by,r.evidence_type,r.evidence_reference,r.evidence_sha256,r.rationale,r.status,r.reviewed_by,
  r.review_evidence_reference,r.review_evidence_sha256,r.review_rationale,r.created_at,r.reviewed_at
 from executive_visuals.video_transformation_submission_operator_reviews r
 where p_status is null or r.status=p_status order by r.created_at desc limit p_limit;
end;
$function$;

revoke all on executive_visuals.video_transformation_submission_operator_reviews from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on executive_visuals.video_transformation_submission_operator_review_events from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on function executive_visuals.open_video_transformation_submission_operator_review_v1(uuid,uuid,text,text,text,text,text,text) from public,executive_visuals_worker_login;
revoke all on function executive_visuals.decide_video_transformation_submission_operator_review_v1(uuid,uuid,text,text,text,text) from public,executive_visuals_worker_login;
revoke all on function executive_visuals.list_video_transformation_submission_operator_reviews_v1(text,integer) from public,executive_visuals_worker_login;
grant execute on function executive_visuals.open_video_transformation_submission_operator_review_v1(uuid,uuid,text,text,text,text,text,text) to executive_visuals_api_login;
grant execute on function executive_visuals.decide_video_transformation_submission_operator_review_v1(uuid,uuid,text,text,text,text) to executive_visuals_api_login;
grant execute on function executive_visuals.list_video_transformation_submission_operator_reviews_v1(text,integer) to executive_visuals_api_login;

commit;
