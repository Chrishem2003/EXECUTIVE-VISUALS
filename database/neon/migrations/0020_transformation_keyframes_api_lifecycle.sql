-- Batch 192: durable timestamped keyframes for the Neon transformation API.
-- Source-controlled only. Apply to isolated staging after explicit approval.
begin;

alter table executive_visuals.video_transformation_plans
 add column if not exists keyframes jsonb not null default '[]'::jsonb;

do $migration$
begin
 if not exists(select 1 from pg_constraint where conname='ev_video_transform_keyframes_check'
  and conrelid='executive_visuals.video_transformation_plans'::regclass) then
  alter table executive_visuals.video_transformation_plans
   add constraint ev_video_transform_keyframes_check check(
    jsonb_typeof(keyframes)='array' and jsonb_array_length(keyframes)<=5
   );
 end if;
end;
$migration$;

create or replace function executive_visuals.create_video_transformation_plan_v2(
 p_id uuid,p_owner_id uuid,p_project_id uuid,p_source_asset_id uuid,p_operation text,p_prompt text,
 p_duration_seconds integer,p_reference_asset_ids jsonb,p_keyframes jsonb,p_preservation jsonb,
 p_rights_confirmed boolean,p_subject_consent_confirmed boolean,p_request_hash text,p_idempotency_key text
) returns table(plan_id uuid,replayed boolean)
language plpgsql security definer set search_path=pg_catalog,executive_visuals as $function$
declare existing executive_visuals.video_transformation_plans%rowtype;
 inserted integer; ref_id uuid; frame jsonb; frame_id uuid; frame_at numeric; previous_at numeric:=-1;
begin
 if p_id is null or p_owner_id is null or p_project_id is null or p_source_asset_id is null
  or p_operation is null or p_operation not in ('vehicle_replace','wardrobe_replace','wardrobe_transform','object_replace','background_replace',
   'person_replace','style_transfer','visual_restyle','object_remove','relight')
  or p_prompt is null or char_length(btrim(p_prompt)) not between 8 and 8000
  or p_duration_seconds is null or p_duration_seconds not between 1 and 30
  or p_reference_asset_ids is null or jsonb_typeof(p_reference_asset_ids) is distinct from 'array'
  or p_keyframes is null or jsonb_typeof(p_keyframes) is distinct from 'array'
  or p_preservation is null or jsonb_typeof(p_preservation) is distinct from 'array'
  or p_subject_consent_confirmed is null or p_rights_confirmed is distinct from true
  or (p_operation='person_replace' and p_subject_consent_confirmed is distinct from true)
  or p_request_hash is null or char_length(p_request_hash)<>64 or p_request_hash !~ '^[a-f0-9]{64}
  or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 180 then
  raise exception 'VIDEO_TRANSFORMATION_PLAN_INPUT_INVALID' using errcode='22023';
 end if;
 if jsonb_array_length(p_reference_asset_ids)>4 or jsonb_array_length(p_keyframes)>5 or jsonb_array_length(p_preservation)>10
  or (jsonb_array_length(p_keyframes)>0 and jsonb_array_length(p_reference_asset_ids)>0) then
  raise exception 'VIDEO_TRANSFORMATION_PLAN_INPUT_INVALID' using errcode='22023';
 end if;
 if exists(select 1 from jsonb_array_elements(p_reference_asset_ids) x where jsonb_typeof(x.value)<>'string') then
  raise exception 'VIDEO_TRANSFORMATION_REFERENCE_INVALID' using errcode='22023';
 end if;
 if exists(select 1 from jsonb_array_elements_text(p_reference_asset_ids) x(value)
  where char_length(x.value)<>36 or x.value !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}') then
  raise exception 'VIDEO_TRANSFORMATION_REFERENCE_INVALID' using errcode='22023';
 end if;
 if exists(select 1 from jsonb_array_elements(p_preservation) x where jsonb_typeof(x.value)<>'string') then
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
  and a.owner_id=p_owner_id and a.project_id=p_project_id and a.state='ready' and a.media_type like 'video/%') then
  raise exception 'VIDEO_TRANSFORMATION_SOURCE_SCOPE_INVALID' using errcode='42501';
 end if;
 for ref_id in select value::uuid from jsonb_array_elements_text(p_reference_asset_ids) loop
  if not exists(select 1 from executive_visuals.workflow_assets a where a.id=ref_id
   and a.owner_id=p_owner_id and a.project_id=p_project_id and a.state='ready' and a.media_type like 'image/%') then
   raise exception 'VIDEO_TRANSFORMATION_REFERENCE_SCOPE_INVALID' using errcode='42501';
  end if;
 end loop;
 for frame in select value from jsonb_array_elements(p_keyframes) loop
  if jsonb_typeof(frame) is distinct from 'object' then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_INVALID' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_object_keys(frame) as key_name(key) where key not in ('assetId','at'))
   or jsonb_typeof(frame->'assetId') is distinct from 'string'
   or char_length(coalesce(frame->>'assetId',''))<>36
   or (frame->>'assetId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
   or jsonb_typeof(frame->'at') is distinct from 'number' then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_INVALID' using errcode='22023';
  end if;
  frame_id:=(frame->>'assetId')::uuid;
  frame_at:=(frame->>'at')::numeric;
  if frame_at<0 or frame_at>1 or frame_at<=previous_at then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_ORDER_INVALID' using errcode='22023';
  end if;
  previous_at:=frame_at;
  if not exists(select 1 from executive_visuals.workflow_assets a where a.id=frame_id
   and a.owner_id=p_owner_id and a.project_id=p_project_id and a.state='ready' and a.media_type like 'image/%') then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_SCOPE_INVALID' using errcode='42501';
  end if;
 end loop;
 if (select count(distinct value->>'assetId') from jsonb_array_elements(p_keyframes))<>jsonb_array_length(p_keyframes) then
  raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_DUPLICATE' using errcode='22023';
 end if;
 insert into executive_visuals.video_transformation_plans(
  id,owner_id,project_id,source_asset_id,operation,prompt,duration_seconds,reference_asset_ids,keyframes,preservation,
  rights_confirmed,subject_consent_confirmed,request_hash,idempotency_key
 ) values(p_id,p_owner_id,p_project_id,p_source_asset_id,p_operation,p_prompt,p_duration_seconds,
  p_reference_asset_ids,p_keyframes,p_preservation,p_rights_confirmed,p_subject_consent_confirmed,p_request_hash,p_idempotency_key)
 on conflict(owner_id,idempotency_key) do nothing;
 get diagnostics inserted=row_count;
 select * into existing from executive_visuals.video_transformation_plans
  where owner_id=p_owner_id and idempotency_key=p_idempotency_key for update;
 if not found or existing.project_id<>p_project_id or existing.source_asset_id<>p_source_asset_id
  or existing.request_hash<>p_request_hash or existing.operation<>p_operation or existing.prompt<>p_prompt
  or existing.duration_seconds<>p_duration_seconds or existing.reference_asset_ids<>p_reference_asset_ids
  or existing.keyframes<>p_keyframes or existing.preservation<>p_preservation
  or existing.rights_confirmed<>p_rights_confirmed or existing.subject_consent_confirmed<>p_subject_consent_confirmed then
  raise exception 'VIDEO_TRANSFORMATION_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;
 return query select existing.id,(inserted=0);
end;
$function$;

create or replace function executive_visuals.approve_video_transformation_plan_v1(
 p_plan_id uuid,p_owner_id uuid,p_estimated_cost_micros bigint,p_approved_budget_micros bigint,
 p_currency text,p_adapter_id text,p_capability text
) returns jsonb language plpgsql security definer set search_path=pg_catalog,executive_visuals as $function$
declare p executive_visuals.video_transformation_plans%rowtype; approval uuid;
begin
 if p_estimated_cost_micros is null or p_estimated_cost_micros<0
  or p_approved_budget_micros is null or p_approved_budget_micros<p_estimated_cost_micros
  or p_currency is null or char_length(p_currency)<>3 or p_currency !~ '^[A-Z]{3}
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
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,'status','approved',
  'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,'requestHash',p.request_hash,
  'approval',jsonb_build_object('id',approval,'estimatedCostMicros',p_estimated_cost_micros,
  'approvedBudgetMicros',p_approved_budget_micros,'currency',p_currency,'adapterId',p_adapter_id,
  'capability',p_capability,'approvedAt',clock_timestamp()));
end
$function$;

create or replace function executive_visuals.get_video_transformation_plan_v1(p_plan_id uuid,p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $function$
 select jsonb_build_object('id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,'status',p.status,
  'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,'requestHash',p.request_hash,
  'approval',case when p.approval_id is null then null else jsonb_build_object('id',p.approval_id,
   'estimatedCostMicros',p.estimated_cost_micros,'approvedBudgetMicros',p.approved_budget_micros,
   'currency',p.currency,'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at) end)
 from executive_visuals.video_transformation_plans p
 where p.id=p_plan_id and p.owner_id=p_owner_id and p.project_id=p_project_id;
$function$;

create or replace function executive_visuals.list_video_transformation_plans_v1(p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $function$
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,
  'status',p.status,'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,
  'requestHash',p.request_hash,'approval',case when p.approval_id is null then null else jsonb_build_object(
   'id',p.approval_id,'estimatedCostMicros',p.estimated_cost_micros,'approvedBudgetMicros',p.approved_budget_micros,
   'currency',p.currency,'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at) end
 ) order by p.created_at desc),'[]'::jsonb)
 from (select * from executive_visuals.video_transformation_plans
  where owner_id=p_owner_id and project_id=p_project_id order by created_at desc limit 100) p;
$function$;

revoke all on function executive_visuals.create_video_transformation_plan_v2(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,jsonb,boolean,boolean,text,text) from public;
revoke all on function executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text) from public;
revoke all on function executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.list_video_transformation_plans_v1(uuid,uuid) from public;
grant execute on function executive_visuals.create_video_transformation_plan_v2(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,jsonb,boolean,boolean,text,text) to executive_visuals_api_login;
grant execute on function executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid) to executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.list_video_transformation_plans_v1(uuid,uuid) to executive_visuals_api_login;

commit;

   or jsonb_typeof(frame->'at') is distinct from 'number' then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_INVALID' using errcode='22023';
  end if;
  frame_id:=(frame->>'assetId')::uuid;
  frame_at:=(frame->>'at')::numeric;
  if frame_at<0 or frame_at>1 or frame_at<=previous_at then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_ORDER_INVALID' using errcode='22023';
  end if;
  previous_at:=frame_at;
  if not exists(select 1 from executive_visuals.workflow_assets a where a.id=frame_id
   and a.owner_id=p_owner_id and a.project_id=p_project_id and a.state='ready' and a.media_type like 'image/%') then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_SCOPE_INVALID' using errcode='42501';
  end if;
 end loop;
 if (select count(distinct value->>'assetId') from jsonb_array_elements(p_keyframes))<>jsonb_array_length(p_keyframes) then
  raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_DUPLICATE' using errcode='22023';
 end if;
 insert into executive_visuals.video_transformation_plans(
  id,owner_id,project_id,source_asset_id,operation,prompt,duration_seconds,reference_asset_ids,keyframes,preservation,
  rights_confirmed,subject_consent_confirmed,request_hash,idempotency_key
 ) values(p_id,p_owner_id,p_project_id,p_source_asset_id,p_operation,p_prompt,p_duration_seconds,
  p_reference_asset_ids,p_keyframes,p_preservation,p_rights_confirmed,p_subject_consent_confirmed,p_request_hash,p_idempotency_key)
 on conflict(owner_id,idempotency_key) do nothing;
 get diagnostics inserted=row_count;
 select * into existing from executive_visuals.video_transformation_plans
  where owner_id=p_owner_id and idempotency_key=p_idempotency_key for update;
 if not found or existing.project_id<>p_project_id or existing.source_asset_id<>p_source_asset_id
  or existing.request_hash<>p_request_hash or existing.operation<>p_operation or existing.prompt<>p_prompt
  or existing.duration_seconds<>p_duration_seconds or existing.reference_asset_ids<>p_reference_asset_ids
  or existing.keyframes<>p_keyframes or existing.preservation<>p_preservation
  or existing.rights_confirmed<>p_rights_confirmed or existing.subject_consent_confirmed<>p_subject_consent_confirmed then
  raise exception 'VIDEO_TRANSFORMATION_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;
 return query select existing.id,(inserted=0);
end;
$function$;

create or replace function executive_visuals.approve_video_transformation_plan_v1(
 p_plan_id uuid,p_owner_id uuid,p_estimated_cost_micros bigint,p_approved_budget_micros bigint,
 p_currency text,p_adapter_id text,p_capability text
) returns jsonb language plpgsql security definer set search_path=pg_catalog,executive_visuals as $function$
declare p executive_visuals.video_transformation_plans%rowtype; approval uuid;
begin
 if p_estimated_cost_micros is null or p_estimated_cost_micros<0
  or p_approved_budget_micros is null or p_approved_budget_micros<p_estimated_cost_micros
  or p_currency is null or char_length(p_currency)<>3 or p_currency !~ '^[A-Z]{3}'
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
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,'status','approved',
  'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,'requestHash',p.request_hash,
  'approval',jsonb_build_object('id',approval,'estimatedCostMicros',p_estimated_cost_micros,
  'approvedBudgetMicros',p_approved_budget_micros,'currency',p_currency,'adapterId',p_adapter_id,
  'capability',p_capability,'approvedAt',clock_timestamp()));
end
$function$;

create or replace function executive_visuals.get_video_transformation_plan_v1(p_plan_id uuid,p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $function$
 select jsonb_build_object('id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,'status',p.status,
  'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,'requestHash',p.request_hash,
  'approval',case when p.approval_id is null then null else jsonb_build_object('id',p.approval_id,
   'estimatedCostMicros',p.estimated_cost_micros,'approvedBudgetMicros',p.approved_budget_micros,
   'currency',p.currency,'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at) end)
 from executive_visuals.video_transformation_plans p
 where p.id=p_plan_id and p.owner_id=p_owner_id and p.project_id=p_project_id;
$function$;

create or replace function executive_visuals.list_video_transformation_plans_v1(p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $function$
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,
  'status',p.status,'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,
  'requestHash',p.request_hash,'approval',case when p.approval_id is null then null else jsonb_build_object(
   'id',p.approval_id,'estimatedCostMicros',p.estimated_cost_micros,'approvedBudgetMicros',p.approved_budget_micros,
   'currency',p.currency,'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at) end
 ) order by p.created_at desc),'[]'::jsonb)
 from (select * from executive_visuals.video_transformation_plans
  where owner_id=p_owner_id and project_id=p_project_id order by created_at desc limit 100) p;
$function$;

revoke all on function executive_visuals.create_video_transformation_plan_v2(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,jsonb,boolean,boolean,text,text) from public;
revoke all on function executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text) from public;
revoke all on function executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.list_video_transformation_plans_v1(uuid,uuid) from public;
grant execute on function executive_visuals.create_video_transformation_plan_v2(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,jsonb,boolean,boolean,text,text) to executive_visuals_api_login;
grant execute on function executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid) to executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.list_video_transformation_plans_v1(uuid,uuid) to executive_visuals_api_login;

commit;

  or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 180 then
  raise exception 'VIDEO_TRANSFORMATION_PLAN_INPUT_INVALID' using errcode='22023';
 end if;
 if jsonb_array_length(p_reference_asset_ids)>4 or jsonb_array_length(p_keyframes)>5 or jsonb_array_length(p_preservation)>10
  or (jsonb_array_length(p_keyframes)>0 and jsonb_array_length(p_reference_asset_ids)>0) then
  raise exception 'VIDEO_TRANSFORMATION_PLAN_INPUT_INVALID' using errcode='22023';
 end if;
 if exists(select 1 from jsonb_array_elements(p_reference_asset_ids) x where jsonb_typeof(x.value)<>'string') then
  raise exception 'VIDEO_TRANSFORMATION_REFERENCE_INVALID' using errcode='22023';
 end if;
 if exists(select 1 from jsonb_array_elements_text(p_reference_asset_ids) x(value)
  where char_length(x.value)<>36 or x.value !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}') then
  raise exception 'VIDEO_TRANSFORMATION_REFERENCE_INVALID' using errcode='22023';
 end if;
 if exists(select 1 from jsonb_array_elements(p_preservation) x where jsonb_typeof(x.value)<>'string') then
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
  and a.owner_id=p_owner_id and a.project_id=p_project_id and a.state='ready' and a.media_type like 'video/%') then
  raise exception 'VIDEO_TRANSFORMATION_SOURCE_SCOPE_INVALID' using errcode='42501';
 end if;
 for ref_id in select value::uuid from jsonb_array_elements_text(p_reference_asset_ids) loop
  if not exists(select 1 from executive_visuals.workflow_assets a where a.id=ref_id
   and a.owner_id=p_owner_id and a.project_id=p_project_id and a.state='ready' and a.media_type like 'image/%') then
   raise exception 'VIDEO_TRANSFORMATION_REFERENCE_SCOPE_INVALID' using errcode='42501';
  end if;
 end loop;
 for frame in select value from jsonb_array_elements(p_keyframes) loop
  if jsonb_typeof(frame) is distinct from 'object' then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_INVALID' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_object_keys(frame) as key_name(key) where key not in ('assetId','at'))
   or jsonb_typeof(frame->'assetId') is distinct from 'string'
   or char_length(coalesce(frame->>'assetId',''))<>36
   or (frame->>'assetId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
   or jsonb_typeof(frame->'at') is distinct from 'number' then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_INVALID' using errcode='22023';
  end if;
  frame_id:=(frame->>'assetId')::uuid;
  frame_at:=(frame->>'at')::numeric;
  if frame_at<0 or frame_at>1 or frame_at<=previous_at then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_ORDER_INVALID' using errcode='22023';
  end if;
  previous_at:=frame_at;
  if not exists(select 1 from executive_visuals.workflow_assets a where a.id=frame_id
   and a.owner_id=p_owner_id and a.project_id=p_project_id and a.state='ready' and a.media_type like 'image/%') then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_SCOPE_INVALID' using errcode='42501';
  end if;
 end loop;
 if (select count(distinct value->>'assetId') from jsonb_array_elements(p_keyframes))<>jsonb_array_length(p_keyframes) then
  raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_DUPLICATE' using errcode='22023';
 end if;
 insert into executive_visuals.video_transformation_plans(
  id,owner_id,project_id,source_asset_id,operation,prompt,duration_seconds,reference_asset_ids,keyframes,preservation,
  rights_confirmed,subject_consent_confirmed,request_hash,idempotency_key
 ) values(p_id,p_owner_id,p_project_id,p_source_asset_id,p_operation,p_prompt,p_duration_seconds,
  p_reference_asset_ids,p_keyframes,p_preservation,p_rights_confirmed,p_subject_consent_confirmed,p_request_hash,p_idempotency_key)
 on conflict(owner_id,idempotency_key) do nothing;
 get diagnostics inserted=row_count;
 select * into existing from executive_visuals.video_transformation_plans
  where owner_id=p_owner_id and idempotency_key=p_idempotency_key for update;
 if not found or existing.project_id<>p_project_id or existing.source_asset_id<>p_source_asset_id
  or existing.request_hash<>p_request_hash or existing.operation<>p_operation or existing.prompt<>p_prompt
  or existing.duration_seconds<>p_duration_seconds or existing.reference_asset_ids<>p_reference_asset_ids
  or existing.keyframes<>p_keyframes or existing.preservation<>p_preservation
  or existing.rights_confirmed<>p_rights_confirmed or existing.subject_consent_confirmed<>p_subject_consent_confirmed then
  raise exception 'VIDEO_TRANSFORMATION_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;
 return query select existing.id,(inserted=0);
end;
$function$;

create or replace function executive_visuals.approve_video_transformation_plan_v1(
 p_plan_id uuid,p_owner_id uuid,p_estimated_cost_micros bigint,p_approved_budget_micros bigint,
 p_currency text,p_adapter_id text,p_capability text
) returns jsonb language plpgsql security definer set search_path=pg_catalog,executive_visuals as $function$
declare p executive_visuals.video_transformation_plans%rowtype; approval uuid;
begin
 if p_estimated_cost_micros is null or p_estimated_cost_micros<0
  or p_approved_budget_micros is null or p_approved_budget_micros<p_estimated_cost_micros
  or p_currency is null or char_length(p_currency)<>3 or p_currency !~ '^[A-Z]{3}'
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
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,'status','approved',
  'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,'requestHash',p.request_hash,
  'approval',jsonb_build_object('id',approval,'estimatedCostMicros',p_estimated_cost_micros,
  'approvedBudgetMicros',p_approved_budget_micros,'currency',p_currency,'adapterId',p_adapter_id,
  'capability',p_capability,'approvedAt',clock_timestamp()));
end
$function$;

create or replace function executive_visuals.get_video_transformation_plan_v1(p_plan_id uuid,p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $function$
 select jsonb_build_object('id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,'status',p.status,
  'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,'requestHash',p.request_hash,
  'approval',case when p.approval_id is null then null else jsonb_build_object('id',p.approval_id,
   'estimatedCostMicros',p.estimated_cost_micros,'approvedBudgetMicros',p.approved_budget_micros,
   'currency',p.currency,'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at) end)
 from executive_visuals.video_transformation_plans p
 where p.id=p_plan_id and p.owner_id=p_owner_id and p.project_id=p_project_id;
$function$;

create or replace function executive_visuals.list_video_transformation_plans_v1(p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $function$
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,
  'status',p.status,'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,
  'requestHash',p.request_hash,'approval',case when p.approval_id is null then null else jsonb_build_object(
   'id',p.approval_id,'estimatedCostMicros',p.estimated_cost_micros,'approvedBudgetMicros',p.approved_budget_micros,
   'currency',p.currency,'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at) end
 ) order by p.created_at desc),'[]'::jsonb)
 from (select * from executive_visuals.video_transformation_plans
  where owner_id=p_owner_id and project_id=p_project_id order by created_at desc limit 100) p;
$function$;

revoke all on function executive_visuals.create_video_transformation_plan_v2(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,jsonb,boolean,boolean,text,text) from public;
revoke all on function executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text) from public;
revoke all on function executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.list_video_transformation_plans_v1(uuid,uuid) from public;
grant execute on function executive_visuals.create_video_transformation_plan_v2(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,jsonb,boolean,boolean,text,text) to executive_visuals_api_login;
grant execute on function executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid) to executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.list_video_transformation_plans_v1(uuid,uuid) to executive_visuals_api_login;

commit;

   or jsonb_typeof(frame->'at') is distinct from 'number' then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_INVALID' using errcode='22023';
  end if;
  frame_id:=(frame->>'assetId')::uuid;
  frame_at:=(frame->>'at')::numeric;
  if frame_at<0 or frame_at>1 or frame_at<=previous_at then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_ORDER_INVALID' using errcode='22023';
  end if;
  previous_at:=frame_at;
  if not exists(select 1 from executive_visuals.workflow_assets a where a.id=frame_id
   and a.owner_id=p_owner_id and a.project_id=p_project_id and a.state='ready' and a.media_type like 'image/%') then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_SCOPE_INVALID' using errcode='42501';
  end if;
 end loop;
 if (select count(distinct value->>'assetId') from jsonb_array_elements(p_keyframes))<>jsonb_array_length(p_keyframes) then
  raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_DUPLICATE' using errcode='22023';
 end if;
 insert into executive_visuals.video_transformation_plans(
  id,owner_id,project_id,source_asset_id,operation,prompt,duration_seconds,reference_asset_ids,keyframes,preservation,
  rights_confirmed,subject_consent_confirmed,request_hash,idempotency_key
 ) values(p_id,p_owner_id,p_project_id,p_source_asset_id,p_operation,p_prompt,p_duration_seconds,
  p_reference_asset_ids,p_keyframes,p_preservation,p_rights_confirmed,p_subject_consent_confirmed,p_request_hash,p_idempotency_key)
 on conflict(owner_id,idempotency_key) do nothing;
 get diagnostics inserted=row_count;
 select * into existing from executive_visuals.video_transformation_plans
  where owner_id=p_owner_id and idempotency_key=p_idempotency_key for update;
 if not found or existing.project_id<>p_project_id or existing.source_asset_id<>p_source_asset_id
  or existing.request_hash<>p_request_hash or existing.operation<>p_operation or existing.prompt<>p_prompt
  or existing.duration_seconds<>p_duration_seconds or existing.reference_asset_ids<>p_reference_asset_ids
  or existing.keyframes<>p_keyframes or existing.preservation<>p_preservation
  or existing.rights_confirmed<>p_rights_confirmed or existing.subject_consent_confirmed<>p_subject_consent_confirmed then
  raise exception 'VIDEO_TRANSFORMATION_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;
 return query select existing.id,(inserted=0);
end;
$function$;

create or replace function executive_visuals.approve_video_transformation_plan_v1(
 p_plan_id uuid,p_owner_id uuid,p_estimated_cost_micros bigint,p_approved_budget_micros bigint,
 p_currency text,p_adapter_id text,p_capability text
) returns jsonb language plpgsql security definer set search_path=pg_catalog,executive_visuals as $function$
declare p executive_visuals.video_transformation_plans%rowtype; approval uuid;
begin
 if p_estimated_cost_micros is null or p_estimated_cost_micros<0
  or p_approved_budget_micros is null or p_approved_budget_micros<p_estimated_cost_micros
  or p_currency is null or char_length(p_currency)<>3 or p_currency !~ '^[A-Z]{3}'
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
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,'status','approved',
  'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,'requestHash',p.request_hash,
  'approval',jsonb_build_object('id',approval,'estimatedCostMicros',p_estimated_cost_micros,
  'approvedBudgetMicros',p_approved_budget_micros,'currency',p_currency,'adapterId',p_adapter_id,
  'capability',p_capability,'approvedAt',clock_timestamp()));
end
$function$;

create or replace function executive_visuals.get_video_transformation_plan_v1(p_plan_id uuid,p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $function$
 select jsonb_build_object('id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,'status',p.status,
  'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,'requestHash',p.request_hash,
  'approval',case when p.approval_id is null then null else jsonb_build_object('id',p.approval_id,
   'estimatedCostMicros',p.estimated_cost_micros,'approvedBudgetMicros',p.approved_budget_micros,
   'currency',p.currency,'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at) end)
 from executive_visuals.video_transformation_plans p
 where p.id=p_plan_id and p.owner_id=p_owner_id and p.project_id=p_project_id;
$function$;

create or replace function executive_visuals.list_video_transformation_plans_v1(p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $function$
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,
  'status',p.status,'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,
  'requestHash',p.request_hash,'approval',case when p.approval_id is null then null else jsonb_build_object(
   'id',p.approval_id,'estimatedCostMicros',p.estimated_cost_micros,'approvedBudgetMicros',p.approved_budget_micros,
   'currency',p.currency,'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at) end
 ) order by p.created_at desc),'[]'::jsonb)
 from (select * from executive_visuals.video_transformation_plans
  where owner_id=p_owner_id and project_id=p_project_id order by created_at desc limit 100) p;
$function$;

revoke all on function executive_visuals.create_video_transformation_plan_v2(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,jsonb,boolean,boolean,text,text) from public;
revoke all on function executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text) from public;
revoke all on function executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.list_video_transformation_plans_v1(uuid,uuid) from public;
grant execute on function executive_visuals.create_video_transformation_plan_v2(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,jsonb,boolean,boolean,text,text) to executive_visuals_api_login;
grant execute on function executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid) to executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.list_video_transformation_plans_v1(uuid,uuid) to executive_visuals_api_login;

commit;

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
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,'status','approved',
  'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,'requestHash',p.request_hash,
  'approval',jsonb_build_object('id',approval,'estimatedCostMicros',p_estimated_cost_micros,
  'approvedBudgetMicros',p_approved_budget_micros,'currency',p_currency,'adapterId',p_adapter_id,
  'capability',p_capability,'approvedAt',clock_timestamp()));
end
$function$;

create or replace function executive_visuals.get_video_transformation_plan_v1(p_plan_id uuid,p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $function$
 select jsonb_build_object('id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,'status',p.status,
  'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,'requestHash',p.request_hash,
  'approval',case when p.approval_id is null then null else jsonb_build_object('id',p.approval_id,
   'estimatedCostMicros',p.estimated_cost_micros,'approvedBudgetMicros',p.approved_budget_micros,
   'currency',p.currency,'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at) end)
 from executive_visuals.video_transformation_plans p
 where p.id=p_plan_id and p.owner_id=p_owner_id and p.project_id=p_project_id;
$function$;

create or replace function executive_visuals.list_video_transformation_plans_v1(p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $function$
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,
  'status',p.status,'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,
  'requestHash',p.request_hash,'approval',case when p.approval_id is null then null else jsonb_build_object(
   'id',p.approval_id,'estimatedCostMicros',p.estimated_cost_micros,'approvedBudgetMicros',p.approved_budget_micros,
   'currency',p.currency,'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at) end
 ) order by p.created_at desc),'[]'::jsonb)
 from (select * from executive_visuals.video_transformation_plans
  where owner_id=p_owner_id and project_id=p_project_id order by created_at desc limit 100) p;
$function$;

revoke all on function executive_visuals.create_video_transformation_plan_v2(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,jsonb,boolean,boolean,text,text) from public;
revoke all on function executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text) from public;
revoke all on function executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.list_video_transformation_plans_v1(uuid,uuid) from public;
grant execute on function executive_visuals.create_video_transformation_plan_v2(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,jsonb,boolean,boolean,text,text) to executive_visuals_api_login;
grant execute on function executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid) to executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.list_video_transformation_plans_v1(uuid,uuid) to executive_visuals_api_login;

commit;

   or jsonb_typeof(frame->'at') is distinct from 'number' then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_INVALID' using errcode='22023';
  end if;
  frame_id:=(frame->>'assetId')::uuid;
  frame_at:=(frame->>'at')::numeric;
  if frame_at<0 or frame_at>1 or frame_at<=previous_at then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_ORDER_INVALID' using errcode='22023';
  end if;
  previous_at:=frame_at;
  if not exists(select 1 from executive_visuals.workflow_assets a where a.id=frame_id
   and a.owner_id=p_owner_id and a.project_id=p_project_id and a.state='ready' and a.media_type like 'image/%') then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_SCOPE_INVALID' using errcode='42501';
  end if;
 end loop;
 if (select count(distinct value->>'assetId') from jsonb_array_elements(p_keyframes))<>jsonb_array_length(p_keyframes) then
  raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_DUPLICATE' using errcode='22023';
 end if;
 insert into executive_visuals.video_transformation_plans(
  id,owner_id,project_id,source_asset_id,operation,prompt,duration_seconds,reference_asset_ids,keyframes,preservation,
  rights_confirmed,subject_consent_confirmed,request_hash,idempotency_key
 ) values(p_id,p_owner_id,p_project_id,p_source_asset_id,p_operation,p_prompt,p_duration_seconds,
  p_reference_asset_ids,p_keyframes,p_preservation,p_rights_confirmed,p_subject_consent_confirmed,p_request_hash,p_idempotency_key)
 on conflict(owner_id,idempotency_key) do nothing;
 get diagnostics inserted=row_count;
 select * into existing from executive_visuals.video_transformation_plans
  where owner_id=p_owner_id and idempotency_key=p_idempotency_key for update;
 if not found or existing.project_id<>p_project_id or existing.source_asset_id<>p_source_asset_id
  or existing.request_hash<>p_request_hash or existing.operation<>p_operation or existing.prompt<>p_prompt
  or existing.duration_seconds<>p_duration_seconds or existing.reference_asset_ids<>p_reference_asset_ids
  or existing.keyframes<>p_keyframes or existing.preservation<>p_preservation
  or existing.rights_confirmed<>p_rights_confirmed or existing.subject_consent_confirmed<>p_subject_consent_confirmed then
  raise exception 'VIDEO_TRANSFORMATION_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;
 return query select existing.id,(inserted=0);
end;
$function$;

create or replace function executive_visuals.approve_video_transformation_plan_v1(
 p_plan_id uuid,p_owner_id uuid,p_estimated_cost_micros bigint,p_approved_budget_micros bigint,
 p_currency text,p_adapter_id text,p_capability text
) returns jsonb language plpgsql security definer set search_path=pg_catalog,executive_visuals as $function$
declare p executive_visuals.video_transformation_plans%rowtype; approval uuid;
begin
 if p_estimated_cost_micros is null or p_estimated_cost_micros<0
  or p_approved_budget_micros is null or p_approved_budget_micros<p_estimated_cost_micros
  or p_currency is null or char_length(p_currency)<>3 or p_currency !~ '^[A-Z]{3}'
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
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,'status','approved',
  'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,'requestHash',p.request_hash,
  'approval',jsonb_build_object('id',approval,'estimatedCostMicros',p_estimated_cost_micros,
  'approvedBudgetMicros',p_approved_budget_micros,'currency',p_currency,'adapterId',p_adapter_id,
  'capability',p_capability,'approvedAt',clock_timestamp()));
end
$function$;

create or replace function executive_visuals.get_video_transformation_plan_v1(p_plan_id uuid,p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $function$
 select jsonb_build_object('id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,'status',p.status,
  'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,'requestHash',p.request_hash,
  'approval',case when p.approval_id is null then null else jsonb_build_object('id',p.approval_id,
   'estimatedCostMicros',p.estimated_cost_micros,'approvedBudgetMicros',p.approved_budget_micros,
   'currency',p.currency,'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at) end)
 from executive_visuals.video_transformation_plans p
 where p.id=p_plan_id and p.owner_id=p_owner_id and p.project_id=p_project_id;
$function$;

create or replace function executive_visuals.list_video_transformation_plans_v1(p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $function$
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,
  'status',p.status,'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,
  'requestHash',p.request_hash,'approval',case when p.approval_id is null then null else jsonb_build_object(
   'id',p.approval_id,'estimatedCostMicros',p.estimated_cost_micros,'approvedBudgetMicros',p.approved_budget_micros,
   'currency',p.currency,'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at) end
 ) order by p.created_at desc),'[]'::jsonb)
 from (select * from executive_visuals.video_transformation_plans
  where owner_id=p_owner_id and project_id=p_project_id order by created_at desc limit 100) p;
$function$;

revoke all on function executive_visuals.create_video_transformation_plan_v2(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,jsonb,boolean,boolean,text,text) from public;
revoke all on function executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text) from public;
revoke all on function executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.list_video_transformation_plans_v1(uuid,uuid) from public;
grant execute on function executive_visuals.create_video_transformation_plan_v2(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,jsonb,boolean,boolean,text,text) to executive_visuals_api_login;
grant execute on function executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid) to executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.list_video_transformation_plans_v1(uuid,uuid) to executive_visuals_api_login;

commit;

  or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 180 then
  raise exception 'VIDEO_TRANSFORMATION_PLAN_INPUT_INVALID' using errcode='22023';
 end if;
 if jsonb_array_length(p_reference_asset_ids)>4 or jsonb_array_length(p_keyframes)>5 or jsonb_array_length(p_preservation)>10
  or (jsonb_array_length(p_keyframes)>0 and jsonb_array_length(p_reference_asset_ids)>0) then
  raise exception 'VIDEO_TRANSFORMATION_PLAN_INPUT_INVALID' using errcode='22023';
 end if;
 if exists(select 1 from jsonb_array_elements(p_reference_asset_ids) x where jsonb_typeof(x.value)<>'string') then
  raise exception 'VIDEO_TRANSFORMATION_REFERENCE_INVALID' using errcode='22023';
 end if;
 if exists(select 1 from jsonb_array_elements_text(p_reference_asset_ids) x(value)
  where char_length(x.value)<>36 or x.value !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}') then
  raise exception 'VIDEO_TRANSFORMATION_REFERENCE_INVALID' using errcode='22023';
 end if;
 if exists(select 1 from jsonb_array_elements(p_preservation) x where jsonb_typeof(x.value)<>'string') then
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
  and a.owner_id=p_owner_id and a.project_id=p_project_id and a.state='ready' and a.media_type like 'video/%') then
  raise exception 'VIDEO_TRANSFORMATION_SOURCE_SCOPE_INVALID' using errcode='42501';
 end if;
 for ref_id in select value::uuid from jsonb_array_elements_text(p_reference_asset_ids) loop
  if not exists(select 1 from executive_visuals.workflow_assets a where a.id=ref_id
   and a.owner_id=p_owner_id and a.project_id=p_project_id and a.state='ready' and a.media_type like 'image/%') then
   raise exception 'VIDEO_TRANSFORMATION_REFERENCE_SCOPE_INVALID' using errcode='42501';
  end if;
 end loop;
 for frame in select value from jsonb_array_elements(p_keyframes) loop
  if jsonb_typeof(frame) is distinct from 'object' then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_INVALID' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_object_keys(frame) as key_name(key) where key not in ('assetId','at'))
   or jsonb_typeof(frame->'assetId') is distinct from 'string'
   or char_length(coalesce(frame->>'assetId',''))<>36
   or (frame->>'assetId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
   or jsonb_typeof(frame->'at') is distinct from 'number' then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_INVALID' using errcode='22023';
  end if;
  frame_id:=(frame->>'assetId')::uuid;
  frame_at:=(frame->>'at')::numeric;
  if frame_at<0 or frame_at>1 or frame_at<=previous_at then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_ORDER_INVALID' using errcode='22023';
  end if;
  previous_at:=frame_at;
  if not exists(select 1 from executive_visuals.workflow_assets a where a.id=frame_id
   and a.owner_id=p_owner_id and a.project_id=p_project_id and a.state='ready' and a.media_type like 'image/%') then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_SCOPE_INVALID' using errcode='42501';
  end if;
 end loop;
 if (select count(distinct value->>'assetId') from jsonb_array_elements(p_keyframes))<>jsonb_array_length(p_keyframes) then
  raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_DUPLICATE' using errcode='22023';
 end if;
 insert into executive_visuals.video_transformation_plans(
  id,owner_id,project_id,source_asset_id,operation,prompt,duration_seconds,reference_asset_ids,keyframes,preservation,
  rights_confirmed,subject_consent_confirmed,request_hash,idempotency_key
 ) values(p_id,p_owner_id,p_project_id,p_source_asset_id,p_operation,p_prompt,p_duration_seconds,
  p_reference_asset_ids,p_keyframes,p_preservation,p_rights_confirmed,p_subject_consent_confirmed,p_request_hash,p_idempotency_key)
 on conflict(owner_id,idempotency_key) do nothing;
 get diagnostics inserted=row_count;
 select * into existing from executive_visuals.video_transformation_plans
  where owner_id=p_owner_id and idempotency_key=p_idempotency_key for update;
 if not found or existing.project_id<>p_project_id or existing.source_asset_id<>p_source_asset_id
  or existing.request_hash<>p_request_hash or existing.operation<>p_operation or existing.prompt<>p_prompt
  or existing.duration_seconds<>p_duration_seconds or existing.reference_asset_ids<>p_reference_asset_ids
  or existing.keyframes<>p_keyframes or existing.preservation<>p_preservation
  or existing.rights_confirmed<>p_rights_confirmed or existing.subject_consent_confirmed<>p_subject_consent_confirmed then
  raise exception 'VIDEO_TRANSFORMATION_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;
 return query select existing.id,(inserted=0);
end;
$function$;

create or replace function executive_visuals.approve_video_transformation_plan_v1(
 p_plan_id uuid,p_owner_id uuid,p_estimated_cost_micros bigint,p_approved_budget_micros bigint,
 p_currency text,p_adapter_id text,p_capability text
) returns jsonb language plpgsql security definer set search_path=pg_catalog,executive_visuals as $function$
declare p executive_visuals.video_transformation_plans%rowtype; approval uuid;
begin
 if p_estimated_cost_micros is null or p_estimated_cost_micros<0
  or p_approved_budget_micros is null or p_approved_budget_micros<p_estimated_cost_micros
  or p_currency is null or char_length(p_currency)<>3 or p_currency !~ '^[A-Z]{3}'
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
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,'status','approved',
  'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,'requestHash',p.request_hash,
  'approval',jsonb_build_object('id',approval,'estimatedCostMicros',p_estimated_cost_micros,
  'approvedBudgetMicros',p_approved_budget_micros,'currency',p_currency,'adapterId',p_adapter_id,
  'capability',p_capability,'approvedAt',clock_timestamp()));
end
$function$;

create or replace function executive_visuals.get_video_transformation_plan_v1(p_plan_id uuid,p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $function$
 select jsonb_build_object('id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,'status',p.status,
  'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,'requestHash',p.request_hash,
  'approval',case when p.approval_id is null then null else jsonb_build_object('id',p.approval_id,
   'estimatedCostMicros',p.estimated_cost_micros,'approvedBudgetMicros',p.approved_budget_micros,
   'currency',p.currency,'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at) end)
 from executive_visuals.video_transformation_plans p
 where p.id=p_plan_id and p.owner_id=p_owner_id and p.project_id=p_project_id;
$function$;

create or replace function executive_visuals.list_video_transformation_plans_v1(p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $function$
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,
  'status',p.status,'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,
  'requestHash',p.request_hash,'approval',case when p.approval_id is null then null else jsonb_build_object(
   'id',p.approval_id,'estimatedCostMicros',p.estimated_cost_micros,'approvedBudgetMicros',p.approved_budget_micros,
   'currency',p.currency,'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at) end
 ) order by p.created_at desc),'[]'::jsonb)
 from (select * from executive_visuals.video_transformation_plans
  where owner_id=p_owner_id and project_id=p_project_id order by created_at desc limit 100) p;
$function$;

revoke all on function executive_visuals.create_video_transformation_plan_v2(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,jsonb,boolean,boolean,text,text) from public;
revoke all on function executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text) from public;
revoke all on function executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.list_video_transformation_plans_v1(uuid,uuid) from public;
grant execute on function executive_visuals.create_video_transformation_plan_v2(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,jsonb,boolean,boolean,text,text) to executive_visuals_api_login;
grant execute on function executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid) to executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.list_video_transformation_plans_v1(uuid,uuid) to executive_visuals_api_login;

commit;

   or jsonb_typeof(frame->'at') is distinct from 'number' then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_INVALID' using errcode='22023';
  end if;
  frame_id:=(frame->>'assetId')::uuid;
  frame_at:=(frame->>'at')::numeric;
  if frame_at<0 or frame_at>1 or frame_at<=previous_at then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_ORDER_INVALID' using errcode='22023';
  end if;
  previous_at:=frame_at;
  if not exists(select 1 from executive_visuals.workflow_assets a where a.id=frame_id
   and a.owner_id=p_owner_id and a.project_id=p_project_id and a.state='ready' and a.media_type like 'image/%') then
   raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_SCOPE_INVALID' using errcode='42501';
  end if;
 end loop;
 if (select count(distinct value->>'assetId') from jsonb_array_elements(p_keyframes))<>jsonb_array_length(p_keyframes) then
  raise exception 'VIDEO_TRANSFORMATION_KEYFRAME_DUPLICATE' using errcode='22023';
 end if;
 insert into executive_visuals.video_transformation_plans(
  id,owner_id,project_id,source_asset_id,operation,prompt,duration_seconds,reference_asset_ids,keyframes,preservation,
  rights_confirmed,subject_consent_confirmed,request_hash,idempotency_key
 ) values(p_id,p_owner_id,p_project_id,p_source_asset_id,p_operation,p_prompt,p_duration_seconds,
  p_reference_asset_ids,p_keyframes,p_preservation,p_rights_confirmed,p_subject_consent_confirmed,p_request_hash,p_idempotency_key)
 on conflict(owner_id,idempotency_key) do nothing;
 get diagnostics inserted=row_count;
 select * into existing from executive_visuals.video_transformation_plans
  where owner_id=p_owner_id and idempotency_key=p_idempotency_key for update;
 if not found or existing.project_id<>p_project_id or existing.source_asset_id<>p_source_asset_id
  or existing.request_hash<>p_request_hash or existing.operation<>p_operation or existing.prompt<>p_prompt
  or existing.duration_seconds<>p_duration_seconds or existing.reference_asset_ids<>p_reference_asset_ids
  or existing.keyframes<>p_keyframes or existing.preservation<>p_preservation
  or existing.rights_confirmed<>p_rights_confirmed or existing.subject_consent_confirmed<>p_subject_consent_confirmed then
  raise exception 'VIDEO_TRANSFORMATION_IDEMPOTENCY_CONFLICT' using errcode='23505';
 end if;
 return query select existing.id,(inserted=0);
end;
$function$;

create or replace function executive_visuals.approve_video_transformation_plan_v1(
 p_plan_id uuid,p_owner_id uuid,p_estimated_cost_micros bigint,p_approved_budget_micros bigint,
 p_currency text,p_adapter_id text,p_capability text
) returns jsonb language plpgsql security definer set search_path=pg_catalog,executive_visuals as $function$
declare p executive_visuals.video_transformation_plans%rowtype; approval uuid;
begin
 if p_estimated_cost_micros is null or p_estimated_cost_micros<0
  or p_approved_budget_micros is null or p_approved_budget_micros<p_estimated_cost_micros
  or p_currency is null or char_length(p_currency)<>3 or p_currency !~ '^[A-Z]{3}'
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
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,'status','approved',
  'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,'requestHash',p.request_hash,
  'approval',jsonb_build_object('id',approval,'estimatedCostMicros',p_estimated_cost_micros,
  'approvedBudgetMicros',p_approved_budget_micros,'currency',p_currency,'adapterId',p_adapter_id,
  'capability',p_capability,'approvedAt',clock_timestamp()));
end
$function$;

create or replace function executive_visuals.get_video_transformation_plan_v1(p_plan_id uuid,p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $function$
 select jsonb_build_object('id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,'status',p.status,
  'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,'requestHash',p.request_hash,
  'approval',case when p.approval_id is null then null else jsonb_build_object('id',p.approval_id,
   'estimatedCostMicros',p.estimated_cost_micros,'approvedBudgetMicros',p.approved_budget_micros,
   'currency',p.currency,'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at) end)
 from executive_visuals.video_transformation_plans p
 where p.id=p_plan_id and p.owner_id=p_owner_id and p.project_id=p_project_id;
$function$;

create or replace function executive_visuals.list_video_transformation_plans_v1(p_owner_id uuid,p_project_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,executive_visuals as $function$
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',p.id,'ownerId',p.owner_id,'projectId',p.project_id,'sourceAssetId',p.source_asset_id,
  'operation',p.operation,'prompt',p.prompt,'durationSeconds',p.duration_seconds,
  'referenceAssetIds',p.reference_asset_ids,'keyframes',p.keyframes,'preservation',p.preservation,
  'status',p.status,'rightsConfirmed',p.rights_confirmed,'subjectConsentConfirmed',p.subject_consent_confirmed,
  'requestHash',p.request_hash,'approval',case when p.approval_id is null then null else jsonb_build_object(
   'id',p.approval_id,'estimatedCostMicros',p.estimated_cost_micros,'approvedBudgetMicros',p.approved_budget_micros,
   'currency',p.currency,'adapterId',p.adapter_id,'capability',p.capability,'approvedAt',p.approved_at) end
 ) order by p.created_at desc),'[]'::jsonb)
 from (select * from executive_visuals.video_transformation_plans
  where owner_id=p_owner_id and project_id=p_project_id order by created_at desc limit 100) p;
$function$;

revoke all on function executive_visuals.create_video_transformation_plan_v2(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,jsonb,boolean,boolean,text,text) from public;
revoke all on function executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text) from public;
revoke all on function executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid) from public;
revoke all on function executive_visuals.list_video_transformation_plans_v1(uuid,uuid) from public;
grant execute on function executive_visuals.create_video_transformation_plan_v2(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,jsonb,boolean,boolean,text,text) to executive_visuals_api_login;
grant execute on function executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text) to executive_visuals_api_login;
grant execute on function executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid) to executive_visuals_api_login,executive_visuals_worker_login;
grant execute on function executive_visuals.list_video_transformation_plans_v1(uuid,uuid) to executive_visuals_api_login;

commit;
