-- Batch 190: durable, tenant-scoped transformation plans and execution tasks.
-- Source-controlled only. Apply to isolated staging only after explicit approval.
begin;

create table executive_visuals.video_transformation_plans (
 id uuid primary key,
 owner_id uuid not null,
 project_id uuid not null,
 source_asset_id uuid not null references executive_visuals.workflow_assets(id),
 operation text not null check(operation in (
  'vehicle_replace','wardrobe_replace','wardrobe_transform','object_replace','background_replace',
  'person_replace','style_transfer','visual_restyle','object_remove','relight'
 )),
 prompt text not null check(char_length(btrim(prompt)) between 8 and 8000),
 duration_seconds integer not null check(duration_seconds between 1 and 30),
 reference_asset_ids jsonb not null default '[]'::jsonb check(
  jsonb_typeof(reference_asset_ids)='array' and jsonb_array_length(reference_asset_ids)<=4
 ),
 preservation jsonb not null default '[]'::jsonb check(
  jsonb_typeof(preservation)='array' and jsonb_array_length(preservation)<=10
 ),
 rights_confirmed boolean not null check(rights_confirmed),
 subject_consent_confirmed boolean not null default false,
 request_hash text not null check(request_hash ~ '^[a-f0-9]{64}$'),
 idempotency_key text not null check(char_length(idempotency_key) between 8 and 180),
 status text not null default 'draft' check(status in ('draft','approved','queued','running','succeeded','failed','cancelled')),
 estimated_cost_micros bigint,
 approved_budget_micros bigint,
 currency text,
 adapter_id text,
 capability text,
 approval_id uuid,
 approved_at timestamptz,
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 unique(owner_id,idempotency_key),
 check((operation='person_replace' and subject_consent_confirmed) or operation<>'person_replace'),
 check(
  (status='draft' and approval_id is null and approved_at is null)
  or (status<>'draft' and approval_id is not null and approved_at is not null)
 ),
 check(estimated_cost_micros is null or estimated_cost_micros>=0),
 check(approved_budget_micros is null or approved_budget_micros>=0),
 check(currency is null or currency ~ '^[A-Z]{3}$')
);
create index ev_video_transform_plans_project_created
 on executive_visuals.video_transformation_plans(owner_id,project_id,created_at desc);

create table executive_visuals.video_transformation_tasks (
 id uuid primary key default gen_random_uuid(),
 plan_id uuid not null references executive_visuals.video_transformation_plans(id),
 job_id uuid not null references executive_visuals.jobs(id),
 owner_id uuid not null,
 project_id uuid not null,
 request_hash text not null check(request_hash ~ '^[a-f0-9]{64}$'),
 adapter_id text not null check(char_length(adapter_id) between 1 and 80),
 provider text,
 model text,
 provider_status text,
 state text not null default 'reserved' check(state in ('reserved','submitting','submission_unknown','submitted','processing','succeeded','failed','cancelled')),
 provider_task_id text,
 output_asset_id uuid references executive_visuals.workflow_assets(id),
 estimated_cost_micros bigint not null check(estimated_cost_micros>=0),
 approved_budget_micros bigint not null check(approved_budget_micros>=estimated_cost_micros),
 actual_cost_micros bigint,
 currency text not null check(currency ~ '^[A-Z]{3}$'),
 cost_evidence_id text,
 qa_evidence_id text,
 error_code text,
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 completed_at timestamptz,
 unique(plan_id,request_hash),
 unique(provider,provider_task_id),
 check(actual_cost_micros is null or actual_cost_micros>=0),
 check((state='succeeded')=(output_asset_id is not null and actual_cost_micros is not null and cost_evidence_id is not null and qa_evidence_id is not null and completed_at is not null))
);
create index ev_video_transform_tasks_job on executive_visuals.video_transformation_tasks(job_id);
create index ev_video_transform_tasks_plan on executive_visuals.video_transformation_tasks(plan_id,created_at desc);
create index ev_video_transform_tasks_reconcile on executive_visuals.video_transformation_tasks(updated_at)
 where state in ('submission_unknown','submitted','processing');

revoke all on executive_visuals.video_transformation_plans from public,executive_visuals_api_login,executive_visuals_worker_login;
revoke all on executive_visuals.video_transformation_tasks from public,executive_visuals_api_login,executive_visuals_worker_login;

-- These tables are created after the earlier default-deny workflow migration.
-- Keep direct API/worker table access denied; callers use the narrow RPC surface below.
alter table executive_visuals.video_transformation_plans enable row level security;
alter table executive_visuals.video_transformation_tasks enable row level security;

create or replace function executive_visuals.create_video_transformation_plan_v1(
 p_id uuid,p_owner_id uuid,p_project_id uuid,p_source_asset_id uuid,p_operation text,p_prompt text,
 p_duration_seconds integer,p_reference_asset_ids jsonb,p_preservation jsonb,p_rights_confirmed boolean,
 p_subject_consent_confirmed boolean,p_request_hash text,p_idempotency_key text
) returns table(plan_id uuid,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare existing executive_visuals.video_transformation_plans%rowtype; inserted integer; ref_id uuid;
begin
 if p_id is null or p_owner_id is null or p_project_id is null or p_source_asset_id is null
  or p_operation not in ('vehicle_replace','wardrobe_replace','wardrobe_transform','object_replace','background_replace','person_replace','style_transfer','visual_restyle','object_remove','relight')
  or p_prompt is null or char_length(btrim(p_prompt)) not between 8 and 8000
  or p_duration_seconds not between 1 and 30
  or p_reference_asset_ids is null or jsonb_typeof(p_reference_asset_ids)<>'array' or jsonb_array_length(p_reference_asset_ids)>4
  or p_preservation is null or jsonb_typeof(p_preservation)<>'array' or jsonb_array_length(p_preservation)>10
  or p_rights_confirmed is distinct from true
  or (p_operation='person_replace' and p_subject_consent_confirmed is distinct from true)
  or p_request_hash is null or p_request_hash !~ '^[a-f0-9]{64}$'
  or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 180 then
  raise exception 'VIDEO_TRANSFORMATION_PLAN_INPUT_INVALID' using errcode='22023';
 end if;
 if exists(select 1 from jsonb_array_elements(p_reference_asset_ids) x where jsonb_typeof(x.value)<>'string') then
  raise exception 'VIDEO_TRANSFORMATION_REFERENCE_INVALID' using errcode='22023';
 end if;
 if exists(select 1 from jsonb_array_elements(p_preservation) x where jsonb_typeof(x)<>'string') then
  raise exception 'VIDEO_TRANSFORMATION_PRESERVATION_INVALID' using errcode='22023';
 end if;
 if (select count(distinct value) from jsonb_array_elements_text(p_reference_asset_ids))<>jsonb_array_length(p_reference_asset_ids) then
  raise exception 'VIDEO_TRANSFORMATION_REFERENCE_DUPLICATE' using errcode='22023';
 end if;
 if exists(select 1 from jsonb_array_elements_text(p_preservation) x(value)
  where x.value not in ('camera_movement','camera_motion','timing','composition','source_audio','subject_identity','pose_movement','pose','lighting','background')) then
  raise exception 'VIDEO_TRANSFORMATION_PRESERVATION_INVALID' using errcode='22023';
 end if;
 if (select count(distinct value) from jsonb_array_elements_text(p_preservation))<>jsonb_array_length(p_preservation) then
  raise exception 'VIDEO_TRANSFORMATION_PRESERVATION_DUPLICATE' using errcode='22023';
 end if;
 if not exists(select 1 from executive_visuals.workflow_assets a where a.id=p_source_asset_id
  and a.owner_id=p_owner_id and a.project_id=p_project_id and a.state='ready'
  and a.media_type like 'video/%') then
  raise exception 'VIDEO_TRANSFORMATION_SOURCE_SCOPE_INVALID' using errcode='42501';
 end if;
 for ref_id in select value::text::uuid from jsonb_array_elements_text(p_reference_asset_ids) loop
  if not exists(select 1 from executive_visuals.workflow_assets a where a.id=ref_id
   and a.owner_id=p_owner_id and a.project_id=p_project_id and a.state='ready' and a.media_type like 'image/%') then
   raise exception 'VIDEO_TRANSFORMATION_REFERENCE_SCOPE_INVALID' using errcode='42501';
  end if;
 end loop;
 insert into executive_visuals.video_transformation_plans(
  id,owner_id,project_id,source_asset_id,operation,prompt,duration_seconds,reference_asset_ids,preservation,
  rights_confirmed,subject_consent_confirmed,request_hash,idempotency_key
 ) values(p_id,p_owner_id,p_project_id,p_source_asset_id,p_operation,p_prompt,p_duration_seconds,
  p_reference_asset_ids,p_preservation,p_rights_confirmed,p_subject_consent_confirmed,p_request_hash,p_idempotency_key)
 on conflict(owner_id,idempotency_key) do nothing;
 get diagnostics inserted=row_count;
 select * into existing from executive_visuals.video_transformation_plans
  where owner_id=p_owner_id and idempotency_key=p_idempotency_key for update;
 if not found or existing.project_id<>p_project_id or existing.source_asset_id<>p_source_asset_id
  or existing.request_hash<>p_request_hash or existing.operation<>p_operation or existing.prompt<>p_prompt
  or existing.duration_seconds<>p_duration_seconds or existing.reference_asset_ids<>p_reference_asset_ids
  or existing.preservation<>p_preservation or existing.subject_consent_confirmed<>p_subject_consent_confirmed then
  raise exception 'VIDEO_TRANSFORMATION_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;
 return query select existing.id,(inserted=0);
end $$;

create or replace function executive_visuals.approve_video_transformation_plan_v1(
 p_plan_id uuid,p_owner_id uuid,p_estimated_cost_micros bigint,p_approved_budget_micros bigint,
 p_currency text,p_adapter_id text,p_capability text
) returns jsonb language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare p executive_visuals.video_transformation_plans%rowtype; approval uuid;
begin
 if p_estimated_cost_micros is null or p_estimated_cost_micros<0
  or p_approved_budget_micros is null or p_approved_budget_micros<p_estimated_cost_micros
  or p_currency is null or p_currency !~ '^[A-Z]{3}$'
  or p_adapter_id is null or char_length(btrim(p_adapter_id)) not between 1 and 80
  or p_capability is null or char_length(btrim(p_capability)) not between 1 and 120 then
  raise exception 'VIDEO_TRANSFORMATION_APPROVAL_INVALID' using errcode='22023';
 end if;
 select * into p from executive_visuals.video_transformation_plans
  where id=p_plan_id and owner_id=p_owner_id for update;
 if not found or p.status<>'draft' then raise exception 'VIDEO_TRANSFORMATION_PLAN_NOT_APPROVABLE' using errcode='40001'; end if;
 approval:=gen_random_uuid();
 update executive_visuals.video_transformation_plans set status='approved',approval_id=approval,
  estimated_cost_micros=p_estimated_cost_micros,approved_budget_micros=p_approved_budget_micros,
  currency=p_currency,adapter_id=p_adapter_id,capability=p_capability,approved_at=clock_timestamp(),updated_at=clock_timestamp()
 where id=p_plan_id;
 return jsonb_build_object('id',p_plan_id,'ownerId',p_owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'preservation',p.preservation,'status','approved',
  'requestHash',p.request_hash,'approval',jsonb_build_object('id',approval,'estimatedCostMicros',p_estimated_cost_micros,
  'approvedBudgetMicros',p_approved_budget_micros,'currency',p_currency,'adapterId',p_adapter_id,
  'capability',p_capability,'approvedAt',clock_timestamp()));
end $$;

create or replace function executive_visuals.get_video_transformation_plan_v1(p_plan_id uuid,p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $$
 select jsonb_build_object('id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'preservation',p.preservation,'status',p.status,
  'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,'requestHash',p.request_hash,
  'approval',case when p.approval_id is null then null else jsonb_build_object('id',p.approval_id,
   'estimatedCostMicros',p.estimated_cost_micros,'approvedBudgetMicros',p.approved_budget_micros,
   'currency',p.currency,'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at) end)
 from executive_visuals.video_transformation_plans p
 where p.id=p_plan_id and p.owner_id=p_owner_id and p.project_id=p_project_id;
$$;

create or replace function executive_visuals.reserve_video_transformation_task_v1(
 p_job_id uuid,p_worker_id text,p_lease_token uuid,p_plan_id uuid,p_owner_id uuid,p_project_id uuid,p_request_hash text
) returns table(task_id uuid,state text,provider_task_id text,output_asset_id uuid)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; p executive_visuals.video_transformation_plans%rowtype;
 t executive_visuals.video_transformation_tasks%rowtype; inserted integer;
begin
 select * into j from executive_visuals.jobs where id=p_job_id and status='processing'
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if not found or j.job_type<>'video.transform' or j.owner_id<>p_owner_id or j.project_id<>p_project_id then
  raise exception 'VIDEO_TRANSFORMATION_JOB_LEASE_INVALID' using errcode='42501';
 end if;
 select * into p from executive_visuals.video_transformation_plans
  where id=p_plan_id and owner_id=p_owner_id and project_id=p_project_id for update;
 if not found or p.status not in ('approved','queued','running') or p.request_hash<>p_request_hash
  or p.approval_id is null or p.approved_budget_micros is null then
  raise exception 'VIDEO_TRANSFORMATION_PLAN_NOT_APPROVED' using errcode='42501';
 end if;
 insert into executive_visuals.video_transformation_tasks(plan_id,job_id,owner_id,project_id,request_hash,adapter_id,
  estimated_cost_micros,approved_budget_micros,currency)
 values(p.id,p_job_id,p_owner_id,p_project_id,p.request_hash,p.adapter_id,p.estimated_cost_micros,p.approved_budget_micros,p.currency)
 on conflict(plan_id,request_hash) do nothing;
 get diagnostics inserted=row_count;
 select * into t from executive_visuals.video_transformation_tasks where plan_id=p.id and request_hash=p.request_hash for update;
 if t.job_id<>p_job_id or t.owner_id<>p_owner_id or t.project_id<>p_project_id or t.adapter_id<>p.adapter_id then
  raise exception 'VIDEO_TRANSFORMATION_TASK_IDENTITY_CONFLICT' using errcode='23505';
 end if;
 update executive_visuals.video_transformation_plans set status='queued',updated_at=clock_timestamp()
  where id=p.id and status='approved';
 return query select t.id,t.state,t.provider_task_id,t.output_asset_id;
end $$;

create or replace function executive_visuals.transition_video_transformation_task_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_expected_state text,p_next_state text,
 p_provider_task_id text default null,p_provider text default null,p_model text default null,
 p_error_code text default null,p_provider_status text default null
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
 if p_next_state='submitted' and (p_provider_task_id is null or char_length(p_provider_task_id) not between 1 and 240) then
  raise exception 'VIDEO_TRANSFORMATION_PROVIDER_TASK_ID_INVALID' using errcode='22023';
 end if;
 update executive_visuals.video_transformation_tasks set state=p_next_state,
  provider_task_id=coalesce(p_provider_task_id,provider_task_id),provider=coalesce(p_provider,provider),
  model=coalesce(p_model,model),provider_status=case when p_provider_status is null then provider_status else left(p_provider_status,40) end,error_code=case when p_error_code is null then error_code else left(p_error_code,100) end,
  updated_at=clock_timestamp(),completed_at=case when p_next_state='failed' then clock_timestamp() else completed_at end
 where id=p_task_id;
 if p_next_state='failed' then
  update executive_visuals.video_transformation_plans set status='failed',updated_at=clock_timestamp() where id=t.plan_id;
 end if;
 return true;
end $$;

create or replace function executive_visuals.succeed_video_transformation_task_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_output_asset_id uuid,
 p_actual_cost_micros bigint,p_currency text,p_cost_evidence_id text,p_qa_evidence_id text
) returns boolean language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
begin
 select * into j from executive_visuals.jobs where id=p_job_id and status='processing'
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if not found then return false; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state not in ('submitted','processing') then return false; end if;
 if p_actual_cost_micros is null or p_actual_cost_micros<0 or p_actual_cost_micros>t.approved_budget_micros
  or p_currency is distinct from t.currency
  or p_cost_evidence_id is null or char_length(btrim(p_cost_evidence_id)) not between 1 and 240
  or p_qa_evidence_id is null or char_length(btrim(p_qa_evidence_id)) not between 1 and 240
  or not exists(select 1 from executive_visuals.workflow_assets a where a.id=p_output_asset_id
    and a.owner_id=t.owner_id and a.project_id=t.project_id and a.state='ready' and a.media_type like 'video/%') then
  raise exception 'VIDEO_TRANSFORMATION_SUCCESS_EVIDENCE_INVALID' using errcode='22023';
 end if;
 update executive_visuals.video_transformation_tasks set state='succeeded',output_asset_id=p_output_asset_id,
  actual_cost_micros=p_actual_cost_micros,cost_evidence_id=p_cost_evidence_id,qa_evidence_id=p_qa_evidence_id,
  completed_at=clock_timestamp(),updated_at=clock_timestamp() where id=p_task_id;
 update executive_visuals.video_transformation_plans set status='succeeded',updated_at=clock_timestamp()
  where id=t.plan_id;
 return true;
end $$;

create or replace function executive_visuals.get_video_transformation_task_v1(p_task_id uuid,p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $$
 select jsonb_build_object('id',t.id,'planId',t.plan_id,'jobId',t.job_id,'ownerId',t.owner_id,'projectId',t.project_id,
  'requestHash',t.request_hash,'adapterId',t.adapter_id,'provider',t.provider,'model',t.model,'state',t.state,
  'providerTaskId',t.provider_task_id,'providerStatus',t.provider_status,'outputAssetId',t.output_asset_id,'estimatedCostMicros',t.estimated_cost_micros,
  'approvedBudgetMicros',t.approved_budget_micros,'actualCostMicros',t.actual_cost_micros,'currency',t.currency,
  'costEvidenceId',t.cost_evidence_id,'qaEvidenceId',t.qa_evidence_id,'errorCode',t.error_code,
  'createdAt',t.created_at,'updatedAt',t.updated_at,'completedAt',t.completed_at)
 from executive_visuals.video_transformation_tasks t where t.id=p_task_id and t.owner_id=p_owner_id and t.project_id=p_project_id;
$$;

revoke all on function executive_visuals.create_video_transformation_plan_v1(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,boolean,boolean,text,text) from public;
revoke all on function executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text) from public;
revoke all on function executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.reserve_video_transformation_task_v1(uuid,text,uuid,uuid,uuid,uuid,text) from public;
revoke all on function executive_visuals.transition_video_transformation_task_v1(uuid,uuid,text,uuid,text,text,text,text,text,text,text) from public;
revoke all on function executive_visuals.succeed_video_transformation_task_v1(uuid,uuid,text,uuid,uuid,bigint,text,text,text) from public;
revoke all on function executive_visuals.get_video_transformation_task_v1(uuid,uuid,uuid) from public;

grant execute on function executive_visuals.create_video_transformation_plan_v1(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,boolean,boolean,text,text) to executive_visuals_api_login;
grant execute on function executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid) to executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.reserve_video_transformation_task_v1(uuid,text,uuid,uuid,uuid,uuid,text) to executive_visuals_worker_login;
grant execute on function executive_visuals.transition_video_transformation_task_v1(uuid,uuid,text,uuid,text,text,text,text,text,text,text) to executive_visuals_worker_login;
grant execute on function executive_visuals.succeed_video_transformation_task_v1(uuid,uuid,text,uuid,uuid,bigint,text,text,text) to executive_visuals_worker_login;
grant execute on function executive_visuals.get_video_transformation_task_v1(uuid,uuid,uuid) to executive_visuals_api_login,executive_visuals_worker_login;

commit;
