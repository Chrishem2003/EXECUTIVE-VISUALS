-- Batch 216: execute workflow asset tenant isolation under the actual least-privilege API role.
-- Disposable PostgreSQL CI only. All fixture rows are rolled back.
begin;
set local role executive_visuals_api_login;
do $function$
declare
  asset_id uuid := 'f2160001-2160-4000-8000-000000000001';
  owner_a uuid := 'f2160002-2160-4000-8000-000000000002';
  owner_b uuid := 'f2160003-2160-4000-8000-000000000003';
  project_a uuid := 'f2160004-2160-4000-8000-000000000004';
  project_b uuid := 'f2160005-2160-4000-8000-000000000005';
  object_path text;
  receipt record;
  visible_asset jsonb;
begin
  object_path := owner_a::text || '/' || project_a::text || '/' || asset_id::text || '/source.png';

  if has_table_privilege(current_user,'executive_visuals.workflow_assets','SELECT')
    or has_table_privilege(current_user,'executive_visuals.workflow_assets','INSERT')
    or has_table_privilege(current_user,'executive_visuals.workflow_assets','UPDATE')
    or has_table_privilege(current_user,'executive_visuals.workflow_assets','DELETE') then
    raise exception 'API role has direct workflow asset table access';
  end if;
  if has_function_privilege(current_user,
    'executive_visuals.quarantine_workflow_asset_v1(uuid,uuid,uuid,text)','EXECUTE') then
    raise exception 'API role can quarantine workflow assets';
  end if;

  select * into receipt from executive_visuals.register_workflow_asset_v1(
    asset_id,owner_a,project_a,object_path,'image/png',4,
    repeat('a',64),'source.png','{"acceptance":"batch-216"}'::jsonb
  );
  if receipt.asset_id<>asset_id or receipt.replayed then
    raise exception 'API tenant could not register its own workflow asset';
  end if;

  select executive_visuals.get_workflow_asset_v1(asset_id,owner_a,project_a) into visible_asset;
  if visible_asset is null or visible_asset->>'ownerId'<>owner_a::text
    or visible_asset->>'projectId'<>project_a::text then
    raise exception 'API tenant cannot read its own workflow asset';
  end if;

  select executive_visuals.get_workflow_asset_v1(asset_id,owner_b,project_b) into visible_asset;
  if visible_asset is not null then
    raise exception 'Cross-tenant workflow asset read was not denied';
  end if;

  begin
    perform * from executive_visuals.register_workflow_asset_v1(
      asset_id,owner_b,project_b,
      owner_b::text||'/'||project_b::text||'/'||asset_id::text||'/stolen.png',
      'image/png',4,repeat('a',64),'stolen.png','{}'::jsonb
    );
    raise exception 'Cross-tenant workflow asset identity replay was accepted';
  exception when unique_violation then
    null;
  end;
end;
$function$;
reset role;

do $function$
begin
  if not has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.get_workflow_asset_v1(uuid,uuid,uuid)','EXECUTE')
    or not has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.quarantine_workflow_asset_v1(uuid,uuid,uuid,text)','EXECUTE') then
    raise exception 'Worker workflow asset grants are incomplete';
  end if;
  if has_function_privilege('executive_visuals_api_login',
    'executive_visuals.quarantine_workflow_asset_v1(uuid,uuid,uuid,text)','EXECUTE') then
    raise exception 'API role received worker-only quarantine permission';
  end if;
end;
$function$;
rollback;
