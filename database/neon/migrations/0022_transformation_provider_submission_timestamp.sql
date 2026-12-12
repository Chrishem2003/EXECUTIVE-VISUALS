-- Batch 214: persist the provider-accepted submission timestamp used for exact usage reconciliation.
-- Source-controlled only. Apply to isolated staging only after explicit approval.
begin;

alter table executive_visuals.video_transformation_tasks
 add column if not exists provider_submitted_at timestamptz;

do $provider_submission_timestamp_constraint$
begin
 if not exists(select 1 from pg_constraint where conname='ev_video_transform_provider_submitted_at_check'
   and conrelid='executive_visuals.video_transformation_tasks'::regclass) then
  alter table executive_visuals.video_transformation_tasks
   add constraint ev_video_transform_provider_submitted_at_check
   check(provider_submitted_at is null or provider_task_id is not null);
 end if;
end
$provider_submission_timestamp_constraint$;

-- Retire the older worker-callable transition signature. New code must submit
-- the timestamp captured from the provider acceptance response.
revoke all on function executive_visuals.transition_video_transformation_task_v1(
 uuid,uuid,text,uuid,text,text,text,text,text,text,text
) from public,executive_visuals_worker_login;

create or replace function executive_visuals.transition_video_transformation_task_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_expected_state text,p_next_state text,
 p_provider_task_id text default null,p_provider text default null,p_model text default null,
 p_error_code text default null,p_provider_status text default null,p_provider_submitted_at timestamptz default null
) returns boolean language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
begin
 select * into j from executive_visuals.jobs where id=p_job_id and status='processing'
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if not found then return false; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state<>p_expected_state then return false; end if;
 if not (
  (p_expected_state='reserved' and p_next_state='submitting') or
  (p_expected_state='submitting' and p_next_state in ('submitted','submission_unknown','failed')) or
  (p_expected_state='submission_unknown' and p_next_state in ('submitted','failed')) or
  (p_expected_state='submitted' and p_next_state in ('processing','failed')) or
  (p_expected_state='processing' and p_next_state in ('processing','failed'))
 ) then raise exception 'VIDEO_TRANSFORMATION_TASK_TRANSITION_INVALID' using errcode='22023'; end if;
 if p_next_state='submitted' and (
    p_provider_task_id is null or char_length(p_provider_task_id) not between 1 and 240
    or p_provider_submitted_at is null
    or p_provider_submitted_at<t.created_at-interval '5 minutes'
    or p_provider_submitted_at>clock_timestamp()+interval '1 minute'
    or (t.provider_submitted_at is not null and t.provider_submitted_at<>p_provider_submitted_at)
 ) then
  raise exception 'VIDEO_TRANSFORMATION_PROVIDER_SUBMISSION_RECEIPT_INVALID' using errcode='22023';
 end if;
 if p_next_state<>'submitted' and p_provider_submitted_at is not null then
  raise exception 'VIDEO_TRANSFORMATION_SUBMISSION_TIMESTAMP_STATE_INVALID' using errcode='22023';
 end if;
 update executive_visuals.video_transformation_tasks set state=p_next_state,
  provider_task_id=coalesce(p_provider_task_id,provider_task_id),
  provider_submitted_at=case when p_next_state='submitted' then coalesce(provider_submitted_at,p_provider_submitted_at) else provider_submitted_at end,
  provider=coalesce(p_provider,provider),model=coalesce(p_model,model),
  provider_status=case when p_provider_status is null then provider_status else left(p_provider_status,40) end,
  error_code=case when p_error_code is null then error_code else left(p_error_code,100) end,
  updated_at=clock_timestamp(),completed_at=case when p_next_state='failed' then clock_timestamp() else completed_at end
 where id=p_task_id;
 if p_next_state='failed' then
  update executive_visuals.video_transformation_plans set status='failed',updated_at=clock_timestamp() where id=t.plan_id;
 end if;
 return true;
end $$;

create or replace function executive_visuals.get_video_transformation_task_v1(p_task_id uuid,p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $$
 select jsonb_build_object('id',t.id,'planId',t.plan_id,'jobId',t.job_id,'ownerId',t.owner_id,'projectId',t.project_id,
  'requestHash',t.request_hash,'adapterId',t.adapter_id,'provider',t.provider,'model',t.model,'state',t.state,
  'providerTaskId',t.provider_task_id,'providerSubmittedAt',t.provider_submitted_at,
  'providerStatus',t.provider_status,'outputAssetId',t.output_asset_id,'estimatedCostMicros',t.estimated_cost_micros,
  'approvedBudgetMicros',t.approved_budget_micros,'actualCostMicros',t.actual_cost_micros,'currency',t.currency,
  'costEvidenceId',t.cost_evidence_id,'qaEvidenceId',t.qa_evidence_id,'errorCode',t.error_code,
  'createdAt',t.created_at,'updatedAt',t.updated_at,'completedAt',t.completed_at)
 from executive_visuals.video_transformation_tasks t
 where t.id=p_task_id and t.owner_id=p_owner_id and t.project_id=p_project_id;
$$;

revoke all on function executive_visuals.transition_video_transformation_task_v1(
 uuid,uuid,text,uuid,text,text,text,text,text,text,text,timestamptz
) from public;
grant execute on function executive_visuals.transition_video_transformation_task_v1(
 uuid,uuid,text,uuid,text,text,text,text,text,text,text,timestamptz
) to executive_visuals_worker_login;
revoke all on function executive_visuals.get_video_transformation_task_v1(uuid,uuid,uuid) from public;
grant execute on function executive_visuals.get_video_transformation_task_v1(uuid,uuid,uuid)
 to executive_visuals_api_login,executive_visuals_worker_login;

commit;
