-- Batch 200: persist Runway's own task estimate and fence over-budget submissions.
-- Source-controlled only. Apply to isolated staging after explicit approval.
begin;

alter table executive_visuals.video_transformation_tasks
 add column if not exists provider_estimated_cost_micros bigint
 check(provider_estimated_cost_micros is null or provider_estimated_cost_micros>=0);

create or replace function executive_visuals.record_video_transformation_provider_estimate_v1(
 p_task_id uuid,p_job_id uuid,p_worker_id text,p_lease_token uuid,p_estimated_cost_micros bigint
) returns boolean
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $$
declare j executive_visuals.jobs%rowtype; t executive_visuals.video_transformation_tasks%rowtype;
begin
 if p_task_id is null or p_job_id is null or p_lease_token is null
  or p_worker_id is null or char_length(btrim(p_worker_id)) not between 1 and 128
  or p_estimated_cost_micros is null or p_estimated_cost_micros<0 then
  raise exception 'VIDEO_TRANSFORMATION_PROVIDER_ESTIMATE_INVALID' using errcode='22023';
 end if;
 select * into j from executive_visuals.jobs where id=p_job_id and status='processing'
  and lease_owner=p_worker_id and lease_token=p_lease_token and lease_expires_at>clock_timestamp() for update;
 if not found or j.job_type<>'video.transform' then return false; end if;
 select * into t from executive_visuals.video_transformation_tasks where id=p_task_id and job_id=p_job_id
  and owner_id=j.owner_id and project_id=j.project_id for update;
 if not found or t.state<>'submitted' or t.provider_task_id is null then return false; end if;
 if t.provider_estimated_cost_micros is not null then
  if t.provider_estimated_cost_micros<>p_estimated_cost_micros then
   raise exception 'VIDEO_TRANSFORMATION_PROVIDER_ESTIMATE_CONFLICT' using errcode='23505';
  end if;
  return true;
 end if;
 update executive_visuals.video_transformation_tasks
  set provider_estimated_cost_micros=p_estimated_cost_micros,updated_at=clock_timestamp()
  where id=p_task_id;
 return true;
end $$;

revoke all on function executive_visuals.record_video_transformation_provider_estimate_v1(uuid,uuid,text,uuid,bigint) from public;
grant execute on function executive_visuals.record_video_transformation_provider_estimate_v1(uuid,uuid,text,uuid,bigint)
 to executive_visuals_worker_login;

commit;
