-- Batch 169: tenant-scoped server RPCs for queue reads.
-- No browser/table grants are introduced. Every operation is scoped by the
-- authenticated owner ID (API) or a live worker lease (worker).
begin;

create or replace function executive_visuals.get_owned_job_v1(
  p_job_id uuid,
  p_owner_id uuid
) returns table(
  id uuid, owner_id uuid, project_id uuid, job_type text, status text,
  progress numeric, attempt_count integer, max_attempts integer, input jsonb,
  output jsonb, error jsonb, created_at timestamptz, updated_at timestamptz,
  completed_at timestamptz
)
language sql
security definer
set search_path = ''
as $function$
  select j.id,j.owner_id,j.project_id,j.job_type,j.status,j.progress,
         j.attempt_count,j.max_attempts,j.input,j.output,j.error,
         j.created_at,j.updated_at,j.completed_at
    from executive_visuals.jobs j
   where p_job_id is not null and p_owner_id is not null
     and j.id=p_job_id and j.owner_id=p_owner_id
   limit 1
$function$;

create or replace function executive_visuals.list_owned_job_events_v1(
  p_job_id uuid,
  p_owner_id uuid,
  p_limit integer default 100
) returns table(id bigint,event_type text,event_data jsonb,created_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_job_id is null or p_owner_id is null or p_limit is null or p_limit not between 1 and 200 then
    raise exception 'QUEUE_EVENT_SCOPE_INVALID' using errcode='22023';
  end if;
  return query
    select e.id,e.event_type,e.event_data,e.created_at
      from executive_visuals.job_events e
      join executive_visuals.jobs j on j.id=e.job_id
     where e.job_id=p_job_id and e.owner_id=p_owner_id and j.owner_id=p_owner_id
     order by e.id asc
     limit p_limit;
end
$function$;

create or replace function executive_visuals.get_job_cancellation_requested_v1(
  p_job_id uuid,
  p_worker_id text,
  p_lease_token uuid
) returns boolean
language sql
security definer
set search_path = ''
as $function$
  select exists(
    select 1 from executive_visuals.jobs j
     where j.id=p_job_id and j.status='processing'
       and j.lease_owner=p_worker_id and j.lease_token=p_lease_token
       and j.lease_expires_at>clock_timestamp()
       and j.cancel_requested_at is not null
  )
$function$;

revoke all on function executive_visuals.get_owned_job_v1(uuid,uuid) from public;
revoke all on function executive_visuals.list_owned_job_events_v1(uuid,uuid,integer) from public;
revoke all on function executive_visuals.get_job_cancellation_requested_v1(uuid,text,uuid) from public;
revoke all on function executive_visuals.enqueue_job_v1(uuid,uuid,text,jsonb,text,integer) from public;

grant usage on schema executive_visuals to executive_visuals_api_login, executive_visuals_worker_login;

grant execute on function executive_visuals.get_owned_job_v1(uuid,uuid)
  to executive_visuals_api_login;
grant execute on function executive_visuals.list_owned_job_events_v1(uuid,uuid,integer)
  to executive_visuals_api_login;
grant execute on function executive_visuals.enqueue_job_v1(uuid,uuid,text,jsonb,text,integer)
  to executive_visuals_api_login;
grant execute on function executive_visuals.get_job_cancellation_requested_v1(uuid,text,uuid)
  to executive_visuals_worker_login;

commit;
