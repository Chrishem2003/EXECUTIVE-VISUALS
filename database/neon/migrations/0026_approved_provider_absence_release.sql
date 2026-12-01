-- Batch 207: close an unknown provider submission only after two-person-approved absence evidence.
-- Reuses the existing lease-fenced unsubmitted-credit release ledger; never retries a provider POST.
begin;

alter table executive_visuals.video_transformation_submission_operator_review_events
 drop constraint if exists ev_transform_operator_review_event_type_check;
alter table executive_visuals.video_transformation_submission_operator_review_events
 add constraint ev_transform_operator_review_event_type_check
 check(event_type in ('opened','approved','rejected','reconciled','absence_resolved'));
alter table executive_visuals.video_transformation_submission_operator_review_events
 drop constraint if exists ev_transform_operator_review_event_worker_check;
alter table executive_visuals.video_transformation_submission_operator_review_events
 add constraint ev_transform_operator_review_event_worker_check
 check((event_type in ('reconciled','absence_resolved'))=(worker_id is not null));

-- Narrow, transaction-local authority for unknown -> rejected only after the
-- absence-resolution RPC has validated the approved two-person review.
create or replace function executive_visuals.reject_video_transformation_submission_identity_mutation_v1()
returns trigger language plpgsql set search_path=pg_catalog,executive_visuals,pg_temp,pg_temp as $function$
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
   and coalesce(current_setting('executive_visuals.operator_reconciliation',true),'off')='on')
  and not (old.state='unknown' and new.state='rejected'
   and coalesce(current_setting('executive_visuals.operator_absence_resolution',true),'off')='on') then
  raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_TERMINAL';
 end if;
 if new.state='submitted' and (new.provider_task_id is null or new.provider_accepted_at is null) then
  raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_RECEIPT_INCOMPLETE';
 end if;
 if new.state='rejected' and (new.provider_task_id is not null or new.provider_accepted_at is not null) then
  raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_REJECTION_INVALID';
 end if;
 new.updated_at:=clock_timestamp();
 return new;
end;
$function$;

create or replace function executive_visuals.resolve_approved_video_transformation_provider_absence_v1(
 p_job_id uuid,p_task_id uuid,p_worker_id text,p_lease_token uuid,p_owner_id uuid,p_project_id uuid
) returns table(resolved boolean,released boolean,release_id uuid,balance bigint,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals,pg_temp,pg_temp as $function$
declare
 j executive_visuals.jobs%rowtype;
 t executive_visuals.video_transformation_tasks%rowtype;
 r executive_visuals.video_transformation_submission_receipts%rowtype;
 review_row executive_visuals.video_transformation_submission_operator_reviews%rowtype;
 release_row record;
 prior_event executive_visuals.video_transformation_submission_operator_review_events%rowtype;
 prior_receipt executive_visuals.video_transformation_settlement_receipts%rowtype;
 current_balance bigint;
 evidence_payload jsonb;
 changed boolean;
begin
 if p_job_id is null or p_task_id is null or p_owner_id is null or p_project_id is null
  or p_lease_token is null or p_worker_id is null
  or char_length(btrim(p_worker_id)) not between 1 and 128 then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_ABSENCE_ARGUMENTS_INVALID';
 end if;

 select * into j from executive_visuals.jobs job_row where job_row.id=p_job_id
  and job_row.owner_id=p_owner_id and job_row.project_id=p_project_id
  and job_row.job_type='video.transform' and job_row.status='processing'
  and job_row.lease_owner=p_worker_id and job_row.lease_token=p_lease_token
  and job_row.lease_expires_at>clock_timestamp() for update;
 if j.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_ABSENCE_LEASE_INVALID'; end if;

 select * into t from executive_visuals.video_transformation_tasks task_row
  where task_row.id=p_task_id and task_row.job_id=p_job_id
   and task_row.owner_id=p_owner_id and task_row.project_id=p_project_id for update;
 if t.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_ABSENCE_TASK_NOT_FOUND'; end if;

 select * into r from executive_visuals.video_transformation_submission_receipts receipt_row
  where receipt_row.job_id=p_job_id and receipt_row.task_id=p_task_id
   and receipt_row.owner_id=p_owner_id and receipt_row.project_id=p_project_id for update;
 if r.id is null then raise exception 'VIDEO_TRANSFORMATION_OPERATOR_ABSENCE_RECEIPT_NOT_FOUND'; end if;

 select * into review_row from executive_visuals.video_transformation_submission_operator_reviews review_case
  where review_case.receipt_id=r.id for update;
 if review_row.id is null or review_row.status<>'approved'
  or review_row.decision<>'provider_absence_confirmed'
  or review_row.reviewed_by is null or review_row.reviewed_by=review_row.opened_by
  or review_row.evidence_reference is null or review_row.evidence_sha256 is null
  or review_row.review_evidence_reference is null or review_row.review_evidence_sha256 is null then
  return query select false,false,null::uuid,null::bigint,false;
  return;
 end if;

 -- Idempotent replay is allowed only after the original receipt/task are both terminal
 -- and the immutable absence-resolved event already exists.
 if r.state='rejected' and t.state='failed' and t.provider_task_id is null then
  select * into prior_event from executive_visuals.video_transformation_submission_operator_review_events event_row
   where event_row.review_id=review_row.id and event_row.event_type='absence_resolved'
   order by event_row.created_at desc limit 1;
  if prior_event.id is not null then
   select * into prior_receipt from executive_visuals.video_transformation_settlement_receipts settlement_row
    where settlement_row.job_id=p_job_id and settlement_row.action='released';
   select coalesce(sum(ledger_row.amount),0) into current_balance
    from executive_visuals.billing_credit_ledger ledger_row where ledger_row.owner_id=p_owner_id;
   return query select true,prior_receipt.id is not null,prior_receipt.id,current_balance,true;
   return;
  end if;
 end if;

 -- Never resolve a live dispatch, a task that already has a provider identity,
 -- a conflicting submission, or a task with cost/settlement evidence.
 if r.state<>'unknown' or r.provider_task_id is not null
  or t.state<>'submission_unknown' or t.provider_task_id is not null then
  return query select false,false,null::uuid,null::bigint,false;
  return;
 end if;
 if exists(select 1 from executive_visuals.video_transformation_submission_conflicts conflict_row
  where conflict_row.receipt_id=r.id)
  or exists(select 1 from executive_visuals.video_transformation_cost_ledger cost_row
   where cost_row.job_id=p_job_id)
  or exists(select 1 from executive_visuals.video_transformation_settlement_receipts settlement_row
   where settlement_row.job_id=p_job_id) then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_ABSENCE_FINANCIAL_OR_IDENTITY_CONFLICT';
 end if;

 -- Existing reservation state must be internally consistent before the task is closed.
 if exists(select 1 from executive_visuals.video_transformation_financial_reservations financial_row
  where financial_row.job_id=p_job_id and
   (financial_row.task_id<>p_task_id or financial_row.owner_id<>p_owner_id
    or financial_row.project_id<>p_project_id or financial_row.provider<>r.provider
    or financial_row.model<>r.model or financial_row.state<>'reserved'
    or financial_row.actual_amount_micros is not null or financial_row.actual_credits is not null
    or not exists(select 1 from executive_visuals.billing_credit_reservations credit_row
     where credit_row.id=financial_row.credit_reservation_id and credit_row.job_id=p_job_id
      and credit_row.owner_id=p_owner_id and credit_row.state='reserved'
      and credit_row.actual_credits is null and credit_row.reserved_credits=financial_row.reserved_credits)
    or not exists(select 1 from executive_visuals.video_generation_budget_policies policy_row
     where policy_row.id=financial_row.policy_id and policy_row.owner_id=p_owner_id
      and (policy_row.project_id is null or policy_row.project_id=p_project_id)
      and policy_row.provider=r.provider and policy_row.model=r.model
      and policy_row.currency=financial_row.currency
      and policy_row.reserved_amount>=financial_row.reserved_amount))) then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_ABSENCE_FINANCIAL_RESERVATION_INVALID';
 end if;
 if exists(select 1 from executive_visuals.billing_credit_reservations credit_row
  where credit_row.job_id=p_job_id and credit_row.state<>'reserved') then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_ABSENCE_CREDIT_RESERVATION_INVALID';
 end if;
 if not exists(select 1 from executive_visuals.video_transformation_financial_reservations financial_row
   where financial_row.job_id=p_job_id)
  and exists(select 1 from executive_visuals.billing_credit_reservations credit_row
   where credit_row.job_id=p_job_id) then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_ABSENCE_CREDIT_RESERVATION_ORPHANED';
 end if;

 -- Close the original submission as rejected, never as a provider task, and fail
 -- the original task under the same live worker lease.
 perform set_config('executive_visuals.operator_absence_resolution','on',true);
 update executive_visuals.video_transformation_submission_receipts
  set state='rejected',provider_task_id=null,provider_accepted_at=null where id=r.id;
 perform set_config('executive_visuals.operator_absence_resolution','off',true);

 select executive_visuals.transition_video_transformation_task_v1(
  p_task_id,p_job_id,p_worker_id,p_lease_token,'submission_unknown','failed',
  null,null,null,'PROVIDER_TASK_ABSENCE_CONFIRMED','ABSENT'
 ) into changed;
 if changed is distinct from true then
  raise exception 'VIDEO_TRANSFORMATION_OPERATOR_ABSENCE_TASK_TRANSITION_FAILED';
 end if;

 evidence_payload:=jsonb_build_object(
  'evidenceType','verified_no_submission',
  'evidenceId',review_row.evidence_sha256,
  'evidenceReference',review_row.evidence_reference,
  'provider',r.provider,'model',r.model,'receiptId',r.id,'taskId',t.id,'jobId',j.id,
  'operatorReviewId',review_row.id,'openedBy',review_row.opened_by,
  'approvedBy',review_row.reviewed_by,'approvalEvidenceReference',review_row.review_evidence_reference,
  'approvalEvidenceSha256',review_row.review_evidence_sha256,
  'operatorRationale',review_row.rationale,'approvalRationale',review_row.review_rationale,
  'providerTaskId',null,'actualProviderCostMicros',0
 );

 select * into release_row from executive_visuals.release_unsubmitted_video_transformation_credits_v1(
  p_job_id,p_worker_id,p_lease_token,p_owner_id,p_project_id,evidence_payload
 );
 insert into executive_visuals.video_transformation_submission_operator_review_events(
  review_id,actor_id,event_type,evidence_reference,evidence_sha256,rationale,worker_id
 ) values(review_row.id,review_row.reviewed_by,'absence_resolved',review_row.review_evidence_reference,
  review_row.review_evidence_sha256,
  'Approved provider absence closed the original submission and released only its verified unsubmitted credit reservation.',
  p_worker_id);

 return query select true,coalesce(release_row.released,false),release_row.release_id,release_row.balance,false;
end;
$function$;

create or replace function executive_visuals.get_video_transformation_operator_absence_readiness_v1()
returns table(absence_resolution_rpc_ready boolean,worker_only_grant_ready boolean,
 absence_event_type_ready boolean,unsubmitted_credit_release_ready boolean)
language sql stable security definer set search_path=pg_catalog,executive_visuals,pg_temp,pg_temp as $function$
 select
  to_regprocedure('executive_visuals.resolve_approved_video_transformation_provider_absence_v1(uuid,uuid,text,uuid,uuid,uuid)') is not null,
  has_function_privilege('executive_visuals_worker_login',
   'executive_visuals.resolve_approved_video_transformation_provider_absence_v1(uuid,uuid,text,uuid,uuid,uuid)','EXECUTE')
   and not has_function_privilege('executive_visuals_api_login',
   'executive_visuals.resolve_approved_video_transformation_provider_absence_v1(uuid,uuid,text,uuid,uuid,uuid)','EXECUTE'),
  exists(select 1 from pg_constraint where conrelid='executive_visuals.video_transformation_submission_operator_review_events'::regclass
   and conname='ev_transform_operator_review_event_type_check'
   and pg_get_constraintdef(oid) like '%absence_resolved%'),
  to_regprocedure('executive_visuals.release_unsubmitted_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb)') is not null
   and has_function_privilege('executive_visuals_worker_login',
   'executive_visuals.release_unsubmitted_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb)','EXECUTE');
$function$;

revoke all on function executive_visuals.get_video_transformation_operator_absence_readiness_v1()
 from public,executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_operator_absence_readiness_v1()
 to executive_visuals_worker_login;

revoke all on function executive_visuals.resolve_approved_video_transformation_provider_absence_v1(uuid,uuid,text,uuid,uuid,uuid)
 from public,executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.resolve_approved_video_transformation_provider_absence_v1(uuid,uuid,text,uuid,uuid,uuid)
 to executive_visuals_worker_login;

commit;
