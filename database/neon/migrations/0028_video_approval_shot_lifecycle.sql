-- Batch 298: persist each approved production shot's execution outcome and private asset lineage.
-- Job completion and approval-shot receipt updates run in one database transaction via a SECURITY DEFINER trigger.
begin;

alter table executive_visuals.video_generation_approvals
  drop constraint if exists video_generation_approvals_status_check;
alter table executive_visuals.video_generation_approvals
  add constraint video_generation_approvals_status_check
  check(status in ('approved_pending_submission','processing','completed','partial','failed','cancelled'));

alter table executive_visuals.video_generation_approval_shots
  add column if not exists status text not null default 'queued'
    check(status in ('queued','processing','succeeded','partial','failed','cancelled','blocked','needs_input')),
  add column if not exists storyboard_shot_id text,
  add column if not exists provider_task_id text,
  add column if not exists output_asset_ids jsonb not null default '[]'::jsonb
    check(jsonb_typeof(output_asset_ids)='array'),
  add column if not exists actual_amount_micros bigint check(actual_amount_micros is null or actual_amount_micros>=0),
  add column if not exists actual_credits bigint check(actual_credits is null or actual_credits>=0),
  add column if not exists currency text check(currency is null or currency ~ '^[A-Z]{3}$'),
  add column if not exists cost_evidence_reference text,
  add column if not exists error_json jsonb check(error_json is null or jsonb_typeof(error_json)='object'),
  add column if not exists started_at timestamptz,
  add column if not exists completed_at timestamptz;

create index if not exists ev_neon_approval_shots_status
  on executive_visuals.video_generation_approval_shots(owner_id,approval_id,status,shot_index);

-- Backfill already-finished approved shots so the new receipt API is immediately useful after migration.
update executive_visuals.video_generation_approval_shots s
set status=case
      when j.status in ('processing','succeeded','partial','failed','cancelled','blocked','needs_input') then j.status
      else 'queued'
    end,
    storyboard_shot_id=coalesce(nullif(j.input->>'storyboardShotId',''),s.storyboard_shot_id),
    provider_task_id=nullif(j.output->>'providerTaskId',''),
    output_asset_ids=case when jsonb_typeof(j.output->'assetIds')='array' then j.output->'assetIds' else '[]'::jsonb end,
    actual_amount_micros=case when coalesce(j.output->>'actualAmount','') ~ '^[0-9]+(\.[0-9]+)?
returns trigger
language plpgsql
security definer
set search_path=''
as $function$
declare
  v_approval_id uuid;
  v_shot_index integer;
  v_approval_request_hash text;
  v_updated integer;
  v_total integer;
  v_terminal integer;
  v_succeeded integer;
  v_partial integer;
  v_cancelled integer;
  v_parent_status text;
begin
  if new.job_type <> 'video.generate'
     or not (new.input ? 'approvalId' or new.input ? 'shotIndex') then
    return new;
  end if;

  if coalesce(new.input->>'approvalId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
     or coalesce(new.input->>'shotIndex','') !~ '^(0|[1-9][0-9]*)$'
     or coalesce(new.input->>'approvalRequestHash','') !~ '^[a-f0-9]{64}$'
     or coalesce(new.input->>'requestHash','') !~ '^[a-f0-9]{64}$' then
    raise exception 'VIDEO_APPROVAL_SHOT_JOB_INPUT_INVALID';
  end if;

  v_approval_id := (new.input->>'approvalId')::uuid;
  v_shot_index := (new.input->>'shotIndex')::integer;

  select a.request_hash into v_approval_request_hash
  from executive_visuals.video_generation_approvals a
  where a.id=v_approval_id and a.owner_id=new.owner_id and a.project_id=new.project_id;
  if not found or v_approval_request_hash is distinct from new.input->>'approvalRequestHash' then
    raise exception 'VIDEO_APPROVAL_SHOT_PARENT_SCOPE_MISMATCH';
  end if;

  if new.status='processing' then
    update executive_visuals.video_generation_approval_shots s
      set status='processing',started_at=coalesce(s.started_at,clock_timestamp()),
          error_json=null,updated_at=clock_timestamp()
    where s.approval_id=v_approval_id and s.shot_index=v_shot_index
      and s.owner_id=new.owner_id and s.project_id=new.project_id and s.job_id=new.id
      and s.request_hash=new.input->>'requestHash'
      and s.provider=new.input->>'provider' and s.model=new.input->>'model';
    get diagnostics v_updated=row_count;
    if v_updated<>1 then raise exception 'VIDEO_APPROVAL_SHOT_JOB_LINK_MISMATCH'; end if;
    return new;
  end if;

  if new.status in ('blocked','needs_input') then
    update executive_visuals.video_generation_approval_shots s
      set status=new.status,error_json=new.error,updated_at=clock_timestamp()
    where s.approval_id=v_approval_id and s.shot_index=v_shot_index
      and s.owner_id=new.owner_id and s.project_id=new.project_id and s.job_id=new.id
      and s.request_hash=new.input->>'requestHash'
      and s.provider=new.input->>'provider' and s.model=new.input->>'model';
    get diagnostics v_updated=row_count;
    if v_updated<>1 then raise exception 'VIDEO_APPROVAL_SHOT_JOB_LINK_MISMATCH'; end if;
    return new;
  end if;

  if new.status in ('succeeded','partial','failed','cancelled') then
    update executive_visuals.video_generation_approval_shots s
      set status=new.status,
          storyboard_shot_id=coalesce(nullif(new.input->>'storyboardShotId',''),s.storyboard_shot_id),
          provider_task_id=nullif(new.output->>'providerTaskId',''),
          output_asset_ids=case when jsonb_typeof(new.output->'assetIds')='array' then new.output->'assetIds' else '[]'::jsonb end,
          actual_amount_micros=case when coalesce(new.output->>'actualAmount','') ~ '^[0-9]+(\.[0-9]+)?$'
            then round((new.output->>'actualAmount')::numeric*1000000)::bigint else null end,
          actual_credits=case when coalesce(new.output->>'actualCredits','') ~ '^[0-9]+$'
            then (new.output->>'actualCredits')::bigint else null end,
          currency=nullif(new.output->>'currency',''),
          cost_evidence_reference=nullif(new.output->>'costEvidenceReference',''),
          error_json=new.error,completed_at=clock_timestamp(),updated_at=clock_timestamp()
    where s.approval_id=v_approval_id and s.shot_index=v_shot_index
      and s.owner_id=new.owner_id and s.project_id=new.project_id and s.job_id=new.id
      and s.request_hash=new.input->>'requestHash'
      and s.provider=new.input->>'provider' and s.model=new.input->>'model';
    get diagnostics v_updated=row_count;
    if v_updated<>1 then raise exception 'VIDEO_APPROVAL_SHOT_JOB_LINK_MISMATCH'; end if;

    select count(*)::integer,
      count(*) filter(where s.status in ('succeeded','partial','failed','cancelled'))::integer,
      count(*) filter(where s.status='succeeded')::integer,
      count(*) filter(where s.status='partial')::integer,
      count(*) filter(where s.status='cancelled')::integer
    into v_total,v_terminal,v_succeeded,v_partial,v_cancelled
    from executive_visuals.video_generation_approval_shots s
    where s.approval_id=v_approval_id and s.owner_id=new.owner_id and s.project_id=new.project_id;

    if v_total<1 then raise exception 'VIDEO_APPROVAL_SHOT_LEDGER_EMPTY'; end if;
    if v_terminal=v_total then
      v_parent_status:=case
        when v_succeeded=v_total then 'completed'
        when v_succeeded+v_partial>0 then 'partial'
        when v_cancelled=v_total then 'cancelled'
        else 'failed'
      end;
      update executive_visuals.video_generation_approvals a
        set status=v_parent_status,updated_at=clock_timestamp()
      where a.id=v_approval_id and a.owner_id=new.owner_id and a.project_id=new.project_id;
    end if;
  end if;
  return new;
end
$function$;

revoke all on function executive_visuals.sync_video_approval_shot_job_state_v1() from public;

create or replace function executive_visuals.prevent_video_approval_status_regression_v1()
returns trigger
language plpgsql
security definer
set search_path=''
as $function$
begin
  if old.status in ('completed','partial','failed','cancelled') and new.status='processing' then
    new.status:=old.status;
  end if;
  return new;
end
$function$;
revoke all on function executive_visuals.prevent_video_approval_status_regression_v1() from public;

drop trigger if exists ev_neon_prevent_video_approval_status_regression on executive_visuals.video_generation_approvals;
create trigger ev_neon_prevent_video_approval_status_regression
  before update of status on executive_visuals.video_generation_approvals
  for each row when (old.status is distinct from new.status)
  execute function executive_visuals.prevent_video_approval_status_regression_v1();

drop trigger if exists ev_neon_sync_video_approval_shot_job_state on executive_visuals.jobs;
create trigger ev_neon_sync_video_approval_shot_job_state
  after update of status on executive_visuals.jobs
  for each row when (old.status is distinct from new.status)
  execute function executive_visuals.sync_video_approval_shot_job_state_v1();

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id,'status',s.status,'storyboard_shot_id',s.storyboard_shot_id,
          'provider_task_id',s.provider_task_id,'output_asset_ids',s.output_asset_ids,
          'actual_amount_micros',s.actual_amount_micros,'actual_credits',s.actual_credits,
          'currency',s.currency,'cost_evidence_reference',s.cost_evidence_reference,
          'error_json',s.error_json,'started_at',s.started_at,'completed_at',s.completed_at
        ) order by s.shot_index) filter(where s.approval_id is not null),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

commit;

      then round((j.output->>'actualAmount')::numeric*1000000)::bigint else null end,
    actual_credits=case when coalesce(j.output->>'actualCredits','') ~ '^[0-9]+
returns trigger
language plpgsql
security definer
set search_path=''
as $function$
declare
  v_approval_id uuid;
  v_shot_index integer;
  v_approval_request_hash text;
  v_updated integer;
  v_total integer;
  v_terminal integer;
  v_succeeded integer;
  v_partial integer;
  v_cancelled integer;
  v_parent_status text;
begin
  if new.job_type <> 'video.generate'
     or not (new.input ? 'approvalId' or new.input ? 'shotIndex') then
    return new;
  end if;

  if coalesce(new.input->>'approvalId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
     or coalesce(new.input->>'shotIndex','') !~ '^(0|[1-9][0-9]*)$'
     or coalesce(new.input->>'approvalRequestHash','') !~ '^[a-f0-9]{64}$'
     or coalesce(new.input->>'requestHash','') !~ '^[a-f0-9]{64}$' then
    raise exception 'VIDEO_APPROVAL_SHOT_JOB_INPUT_INVALID';
  end if;

  v_approval_id := (new.input->>'approvalId')::uuid;
  v_shot_index := (new.input->>'shotIndex')::integer;

  select a.request_hash into v_approval_request_hash
  from executive_visuals.video_generation_approvals a
  where a.id=v_approval_id and a.owner_id=new.owner_id and a.project_id=new.project_id;
  if not found or v_approval_request_hash is distinct from new.input->>'approvalRequestHash' then
    raise exception 'VIDEO_APPROVAL_SHOT_PARENT_SCOPE_MISMATCH';
  end if;

  if new.status='processing' then
    update executive_visuals.video_generation_approval_shots s
      set status='processing',started_at=coalesce(s.started_at,clock_timestamp()),
          error_json=null,updated_at=clock_timestamp()
    where s.approval_id=v_approval_id and s.shot_index=v_shot_index
      and s.owner_id=new.owner_id and s.project_id=new.project_id and s.job_id=new.id
      and s.request_hash=new.input->>'requestHash'
      and s.provider=new.input->>'provider' and s.model=new.input->>'model';
    get diagnostics v_updated=row_count;
    if v_updated<>1 then raise exception 'VIDEO_APPROVAL_SHOT_JOB_LINK_MISMATCH'; end if;
    return new;
  end if;

  if new.status in ('blocked','needs_input') then
    update executive_visuals.video_generation_approval_shots s
      set status=new.status,error_json=new.error,updated_at=clock_timestamp()
    where s.approval_id=v_approval_id and s.shot_index=v_shot_index
      and s.owner_id=new.owner_id and s.project_id=new.project_id and s.job_id=new.id
      and s.request_hash=new.input->>'requestHash'
      and s.provider=new.input->>'provider' and s.model=new.input->>'model';
    get diagnostics v_updated=row_count;
    if v_updated<>1 then raise exception 'VIDEO_APPROVAL_SHOT_JOB_LINK_MISMATCH'; end if;
    return new;
  end if;

  if new.status in ('succeeded','partial','failed','cancelled') then
    update executive_visuals.video_generation_approval_shots s
      set status=new.status,
          storyboard_shot_id=coalesce(nullif(new.input->>'storyboardShotId',''),s.storyboard_shot_id),
          provider_task_id=nullif(new.output->>'providerTaskId',''),
          output_asset_ids=case when jsonb_typeof(new.output->'assetIds')='array' then new.output->'assetIds' else '[]'::jsonb end,
          actual_amount_micros=case when coalesce(new.output->>'actualAmount','') ~ '^[0-9]+(\.[0-9]+)?$'
            then round((new.output->>'actualAmount')::numeric*1000000)::bigint else null end,
          actual_credits=case when coalesce(new.output->>'actualCredits','') ~ '^[0-9]+$'
            then (new.output->>'actualCredits')::bigint else null end,
          currency=nullif(new.output->>'currency',''),
          cost_evidence_reference=nullif(new.output->>'costEvidenceReference',''),
          error_json=new.error,completed_at=clock_timestamp(),updated_at=clock_timestamp()
    where s.approval_id=v_approval_id and s.shot_index=v_shot_index
      and s.owner_id=new.owner_id and s.project_id=new.project_id and s.job_id=new.id
      and s.request_hash=new.input->>'requestHash'
      and s.provider=new.input->>'provider' and s.model=new.input->>'model';
    get diagnostics v_updated=row_count;
    if v_updated<>1 then raise exception 'VIDEO_APPROVAL_SHOT_JOB_LINK_MISMATCH'; end if;

    select count(*)::integer,
      count(*) filter(where s.status in ('succeeded','partial','failed','cancelled'))::integer,
      count(*) filter(where s.status='succeeded')::integer,
      count(*) filter(where s.status='partial')::integer,
      count(*) filter(where s.status='cancelled')::integer
    into v_total,v_terminal,v_succeeded,v_partial,v_cancelled
    from executive_visuals.video_generation_approval_shots s
    where s.approval_id=v_approval_id and s.owner_id=new.owner_id and s.project_id=new.project_id;

    if v_total<1 then raise exception 'VIDEO_APPROVAL_SHOT_LEDGER_EMPTY'; end if;
    if v_terminal=v_total then
      v_parent_status:=case
        when v_succeeded=v_total then 'completed'
        when v_succeeded+v_partial>0 then 'partial'
        when v_cancelled=v_total then 'cancelled'
        else 'failed'
      end;
      update executive_visuals.video_generation_approvals a
        set status=v_parent_status,updated_at=clock_timestamp()
      where a.id=v_approval_id and a.owner_id=new.owner_id and a.project_id=new.project_id;
    end if;
  end if;
  return new;
end
$function$;

revoke all on function executive_visuals.sync_video_approval_shot_job_state_v1() from public;

create or replace function executive_visuals.prevent_video_approval_status_regression_v1()
returns trigger
language plpgsql
security definer
set search_path=''
as $function$
begin
  if old.status in ('completed','partial','failed','cancelled') and new.status='processing' then
    new.status:=old.status;
  end if;
  return new;
end
$function$;
revoke all on function executive_visuals.prevent_video_approval_status_regression_v1() from public;

drop trigger if exists ev_neon_prevent_video_approval_status_regression on executive_visuals.video_generation_approvals;
create trigger ev_neon_prevent_video_approval_status_regression
  before update of status on executive_visuals.video_generation_approvals
  for each row when (old.status is distinct from new.status)
  execute function executive_visuals.prevent_video_approval_status_regression_v1();

drop trigger if exists ev_neon_sync_video_approval_shot_job_state on executive_visuals.jobs;
create trigger ev_neon_sync_video_approval_shot_job_state
  after update of status on executive_visuals.jobs
  for each row when (old.status is distinct from new.status)
  execute function executive_visuals.sync_video_approval_shot_job_state_v1();

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id,'status',s.status,'storyboard_shot_id',s.storyboard_shot_id,
          'provider_task_id',s.provider_task_id,'output_asset_ids',s.output_asset_ids,
          'actual_amount_micros',s.actual_amount_micros,'actual_credits',s.actual_credits,
          'currency',s.currency,'cost_evidence_reference',s.cost_evidence_reference,
          'error_json',s.error_json,'started_at',s.started_at,'completed_at',s.completed_at
        ) order by s.shot_index) filter(where s.approval_id is not null),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

commit;

      then (j.output->>'actualCredits')::bigint else null end,
    currency=nullif(j.output->>'currency',''),
    cost_evidence_reference=nullif(j.output->>'costEvidenceReference',''),
    error_json=j.error,
    completed_at=case when j.status in ('succeeded','partial','failed','cancelled')
      then coalesce(j.completed_at,j.updated_at) else null end,
    updated_at=clock_timestamp()
from executive_visuals.jobs j
join executive_visuals.video_generation_approvals a
  on a.id=(j.input->>'approvalId')::uuid
where s.job_id=j.id and s.approval_id=a.id
  and s.owner_id=j.owner_id and s.project_id=j.project_id
  and a.owner_id=j.owner_id and a.project_id=j.project_id
  and j.job_type='video.generate'
  and j.input->>'shotIndex'=s.shot_index::text
  and j.input->>'requestHash'=s.request_hash
  and j.input->>'approvalRequestHash'=a.request_hash;

with shot_rollup as (
  select s.approval_id,s.owner_id,s.project_id,count(*)::integer as total,
    count(*) filter(where s.status in ('succeeded','partial','failed','cancelled'))::integer as terminal,
    count(*) filter(where s.status='succeeded')::integer as succeeded,
    count(*) filter(where s.status='partial')::integer as partial,
    count(*) filter(where s.status='cancelled')::integer as cancelled
  from executive_visuals.video_generation_approval_shots s
  group by s.approval_id,s.owner_id,s.project_id
)
update executive_visuals.video_generation_approvals a
set status=case
  when r.succeeded=r.total then 'completed'
  when r.succeeded+r.partial>0 then 'partial'
  when r.cancelled=r.total then 'cancelled'
  else 'failed'
end,
updated_at=clock_timestamp()
from shot_rollup r
where a.id=r.approval_id and a.owner_id=r.owner_id and a.project_id=r.project_id
  and r.total>0 and r.terminal=r.total;

create or replace function executive_visuals.sync_video_approval_shot_job_state_v1()
returns trigger
language plpgsql
security definer
set search_path=''
as $function$
declare
  v_approval_id uuid;
  v_shot_index integer;
  v_approval_request_hash text;
  v_updated integer;
  v_total integer;
  v_terminal integer;
  v_succeeded integer;
  v_partial integer;
  v_cancelled integer;
  v_parent_status text;
begin
  if new.job_type <> 'video.generate'
     or not (new.input ? 'approvalId' or new.input ? 'shotIndex') then
    return new;
  end if;

  if coalesce(new.input->>'approvalId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
     or coalesce(new.input->>'shotIndex','') !~ '^(0|[1-9][0-9]*)$'
     or coalesce(new.input->>'approvalRequestHash','') !~ '^[a-f0-9]{64}$'
     or coalesce(new.input->>'requestHash','') !~ '^[a-f0-9]{64}$' then
    raise exception 'VIDEO_APPROVAL_SHOT_JOB_INPUT_INVALID';
  end if;

  v_approval_id := (new.input->>'approvalId')::uuid;
  v_shot_index := (new.input->>'shotIndex')::integer;

  select a.request_hash into v_approval_request_hash
  from executive_visuals.video_generation_approvals a
  where a.id=v_approval_id and a.owner_id=new.owner_id and a.project_id=new.project_id;
  if not found or v_approval_request_hash is distinct from new.input->>'approvalRequestHash' then
    raise exception 'VIDEO_APPROVAL_SHOT_PARENT_SCOPE_MISMATCH';
  end if;

  if new.status='processing' then
    update executive_visuals.video_generation_approval_shots s
      set status='processing',started_at=coalesce(s.started_at,clock_timestamp()),
          error_json=null,updated_at=clock_timestamp()
    where s.approval_id=v_approval_id and s.shot_index=v_shot_index
      and s.owner_id=new.owner_id and s.project_id=new.project_id and s.job_id=new.id
      and s.request_hash=new.input->>'requestHash'
      and s.provider=new.input->>'provider' and s.model=new.input->>'model';
    get diagnostics v_updated=row_count;
    if v_updated<>1 then raise exception 'VIDEO_APPROVAL_SHOT_JOB_LINK_MISMATCH'; end if;
    return new;
  end if;

  if new.status in ('blocked','needs_input') then
    update executive_visuals.video_generation_approval_shots s
      set status=new.status,error_json=new.error,updated_at=clock_timestamp()
    where s.approval_id=v_approval_id and s.shot_index=v_shot_index
      and s.owner_id=new.owner_id and s.project_id=new.project_id and s.job_id=new.id
      and s.request_hash=new.input->>'requestHash'
      and s.provider=new.input->>'provider' and s.model=new.input->>'model';
    get diagnostics v_updated=row_count;
    if v_updated<>1 then raise exception 'VIDEO_APPROVAL_SHOT_JOB_LINK_MISMATCH'; end if;
    return new;
  end if;

  if new.status in ('succeeded','partial','failed','cancelled') then
    update executive_visuals.video_generation_approval_shots s
      set status=new.status,
          storyboard_shot_id=coalesce(nullif(new.input->>'storyboardShotId',''),s.storyboard_shot_id),
          provider_task_id=nullif(new.output->>'providerTaskId',''),
          output_asset_ids=case when jsonb_typeof(new.output->'assetIds')='array' then new.output->'assetIds' else '[]'::jsonb end,
          actual_amount_micros=case when coalesce(new.output->>'actualAmount','') ~ '^[0-9]+(\.[0-9]+)?$'
            then round((new.output->>'actualAmount')::numeric*1000000)::bigint else null end,
          actual_credits=case when coalesce(new.output->>'actualCredits','') ~ '^[0-9]+$'
            then (new.output->>'actualCredits')::bigint else null end,
          currency=nullif(new.output->>'currency',''),
          cost_evidence_reference=nullif(new.output->>'costEvidenceReference',''),
          error_json=new.error,completed_at=clock_timestamp(),updated_at=clock_timestamp()
    where s.approval_id=v_approval_id and s.shot_index=v_shot_index
      and s.owner_id=new.owner_id and s.project_id=new.project_id and s.job_id=new.id
      and s.request_hash=new.input->>'requestHash'
      and s.provider=new.input->>'provider' and s.model=new.input->>'model';
    get diagnostics v_updated=row_count;
    if v_updated<>1 then raise exception 'VIDEO_APPROVAL_SHOT_JOB_LINK_MISMATCH'; end if;

    select count(*)::integer,
      count(*) filter(where s.status in ('succeeded','partial','failed','cancelled'))::integer,
      count(*) filter(where s.status='succeeded')::integer,
      count(*) filter(where s.status='partial')::integer,
      count(*) filter(where s.status='cancelled')::integer
    into v_total,v_terminal,v_succeeded,v_partial,v_cancelled
    from executive_visuals.video_generation_approval_shots s
    where s.approval_id=v_approval_id and s.owner_id=new.owner_id and s.project_id=new.project_id;

    if v_total<1 then raise exception 'VIDEO_APPROVAL_SHOT_LEDGER_EMPTY'; end if;
    if v_terminal=v_total then
      v_parent_status:=case
        when v_succeeded=v_total then 'completed'
        when v_succeeded+v_partial>0 then 'partial'
        when v_cancelled=v_total then 'cancelled'
        else 'failed'
      end;
      update executive_visuals.video_generation_approvals a
        set status=v_parent_status,updated_at=clock_timestamp()
      where a.id=v_approval_id and a.owner_id=new.owner_id and a.project_id=new.project_id;
    end if;
  end if;
  return new;
end
$function$;

revoke all on function executive_visuals.sync_video_approval_shot_job_state_v1() from public;

create or replace function executive_visuals.prevent_video_approval_status_regression_v1()
returns trigger
language plpgsql
security definer
set search_path=''
as $function$
begin
  if old.status in ('completed','partial','failed','cancelled') and new.status='processing' then
    new.status:=old.status;
  end if;
  return new;
end
$function$;
revoke all on function executive_visuals.prevent_video_approval_status_regression_v1() from public;

drop trigger if exists ev_neon_prevent_video_approval_status_regression on executive_visuals.video_generation_approvals;
create trigger ev_neon_prevent_video_approval_status_regression
  before update of status on executive_visuals.video_generation_approvals
  for each row when (old.status is distinct from new.status)
  execute function executive_visuals.prevent_video_approval_status_regression_v1();

drop trigger if exists ev_neon_sync_video_approval_shot_job_state on executive_visuals.jobs;
create trigger ev_neon_sync_video_approval_shot_job_state
  after update of status on executive_visuals.jobs
  for each row when (old.status is distinct from new.status)
  execute function executive_visuals.sync_video_approval_shot_job_state_v1();

create or replace function executive_visuals.get_video_generation_approval_for_enqueue_v1(
 p_id uuid,p_owner_id uuid
) returns table(approval jsonb,shots jsonb)
language sql security definer set search_path=''
as $function$
 select pg_catalog.to_jsonb(a),
        coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'approval_id',s.approval_id,'shot_index',s.shot_index,'owner_id',s.owner_id,
          'project_id',s.project_id,'provider',s.provider,'model',s.model,
          'request_hash',s.request_hash,'estimated_cost_micros',s.estimated_cost_micros,
          'reserved_credits',s.reserved_credits,'budget_approval_id',s.budget_approval_id,
          'job_id',s.job_id,'status',s.status,'storyboard_shot_id',s.storyboard_shot_id,
          'provider_task_id',s.provider_task_id,'output_asset_ids',s.output_asset_ids,
          'actual_amount_micros',s.actual_amount_micros,'actual_credits',s.actual_credits,
          'currency',s.currency,'cost_evidence_reference',s.cost_evidence_reference,
          'error_json',s.error_json,'started_at',s.started_at,'completed_at',s.completed_at
        ) order by s.shot_index) filter(where s.approval_id is not null),'[]'::jsonb)
 from executive_visuals.video_generation_approvals a
 left join executive_visuals.video_generation_approval_shots s
   on s.approval_id=a.id and s.owner_id=a.owner_id
 where a.id=p_id and a.owner_id=p_owner_id
 group by a.id
$function$;

commit;
