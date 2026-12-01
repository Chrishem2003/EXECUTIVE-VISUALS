-- Batch 191: owner-scoped durable transformation plan listing and lookup.
-- Source-controlled only. Apply to isolated staging only after explicit approval.
begin;

create or replace function executive_visuals.transformation_plan_json_v1(p executive_visuals.video_transformation_plans)
returns jsonb language sql immutable set search_path=pg_catalog,executive_visuals as $$
 select jsonb_build_object(
  'id',(p).id,'ownerId',(p).owner_id,'projectId',(p).project_id,'sourceAssetId',(p).source_asset_id,
  'operation',(p).operation,'prompt',(p).prompt,'durationSeconds',(p).duration_seconds,
  'referenceAssetIds',(p).reference_asset_ids,'preservation',(p).preservation,'status',(p).status,
  'rightsConfirmed',(p).rights_confirmed,'subjectConsentConfirmed',(p).subject_consent_confirmed,
  'requestHash',(p).request_hash,
  'approval',case when (p).approval_id is null then null else jsonb_build_object(
   'id',(p).approval_id,'estimatedCostMicros',(p).estimated_cost_micros,
   'approvedBudgetMicros',(p).approved_budget_micros,'currency',(p).currency,
   'adapterId',(p).adapter_id,'capability',(p).capability,'approvedAt',(p).approved_at) end,
  'createdAt',(p).created_at,'updatedAt',(p).updated_at)
$$;

create or replace function executive_visuals.get_video_transformation_plan_by_owner_v1(p_plan_id uuid,p_owner_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $$
 select executive_visuals.transformation_plan_json_v1(p)
 from executive_visuals.video_transformation_plans p
 where p.id=p_plan_id and p.owner_id=p_owner_id
$$;

create or replace function executive_visuals.list_video_transformation_plans_v1(p_owner_id uuid,p_project_id uuid,p_limit integer default 100)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,executive_visuals as $$
begin
 if p_owner_id is null or p_project_id is null or p_limit is null or p_limit not between 1 and 100 then
  raise exception 'VIDEO_TRANSFORMATION_LIST_INPUT_INVALID' using errcode='22023';
 end if;
 return coalesce((
  select jsonb_agg(executive_visuals.transformation_plan_json_v1(p) order by p.created_at desc)
  from (
   select * from executive_visuals.video_transformation_plans
   where owner_id=p_owner_id and project_id=p_project_id
   order by created_at desc limit p_limit
  ) p
 ),'[]'::jsonb);
end $$;

revoke all on function executive_visuals.transformation_plan_json_v1(executive_visuals.video_transformation_plans) from public;
revoke all on function executive_visuals.get_video_transformation_plan_by_owner_v1(uuid,uuid) from public;
revoke all on function executive_visuals.list_video_transformation_plans_v1(uuid,uuid,integer) from public;
grant execute on function executive_visuals.get_video_transformation_plan_by_owner_v1(uuid,uuid) to executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.list_video_transformation_plans_v1(uuid,uuid,integer) to executive_visuals_api_login;

commit;
