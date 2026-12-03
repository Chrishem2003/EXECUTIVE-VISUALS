DO $test$
DECLARE
  v_owner uuid := '123e4567-e89b-42d3-a456-426614174000';
  v_project uuid := '223e4567-e89b-42d3-a456-426614174000';
  v_other_project uuid := 'a23e4567-e89b-42d3-a456-426614174000';
  v_ready_one uuid := '323e4567-e89b-42d3-a456-426614174000';
  v_ready_two uuid := '423e4567-e89b-42d3-a456-426614174000';
  v_other uuid := '523e4567-e89b-42d3-a456-426614174000';
  v_quarantined uuid := '623e4567-e89b-42d3-a456-426614174000';
  v_deleted uuid := '723e4567-e89b-42d3-a456-426614174000';
  v_count integer;
BEGIN
  INSERT INTO executive_visuals.workflow_assets(id,owner_id,project_id,object_path,media_type,byte_size,sha256,original_name,metadata,state)
  VALUES
   (v_ready_one,v_owner,v_project,v_owner::text||'/'||v_project::text||'/'||v_ready_one::text||'/one.png','image/png',12,repeat('a',64),'one.png','{"kind":"image"}'::jsonb,'ready'),
   (v_ready_two,v_owner,v_project,v_owner::text||'/'||v_project::text||'/'||v_ready_two::text||'/two.mp4','video/mp4',24,repeat('b',64),'two.mp4','{"kind":"video"}'::jsonb,'ready'),
   (v_other,v_owner,v_other_project,v_owner::text||'/'||v_other_project::text||'/'||v_other::text||'/other.png','image/png',12,repeat('c',64),'other.png','{}'::jsonb,'ready'),
   (v_quarantined,v_owner,v_project,v_owner::text||'/'||v_project::text||'/'||v_quarantined::text||'/quarantined.png','image/png',12,repeat('d',64),'quarantined.png','{}'::jsonb,'quarantined'),
   (v_deleted,v_owner,v_project,v_owner::text||'/'||v_project::text||'/'||v_deleted::text||'/deleted.png','image/png',12,repeat('e',64),'deleted.png','{}'::jsonb,'deleted');
  UPDATE executive_visuals.workflow_assets SET deleted_at=clock_timestamp() WHERE id=v_deleted;

  SELECT count(*) INTO v_count FROM executive_visuals.list_workflow_assets_v1(v_owner,v_project,100);
  IF v_count<>2 THEN RAISE EXCEPTION 'asset library list did not filter by owner, project and ready state'; END IF;
  IF NOT EXISTS (SELECT 1 FROM executive_visuals.list_workflow_assets_v1(v_owner,v_project,100) WHERE asset_id=v_ready_one)
    OR NOT EXISTS (SELECT 1 FROM executive_visuals.list_workflow_assets_v1(v_owner,v_project,100) WHERE asset_id=v_ready_two)
    OR EXISTS (SELECT 1 FROM executive_visuals.list_workflow_assets_v1(v_owner,v_project,100) WHERE asset_id IN (v_other,v_quarantined,v_deleted)) THEN
    RAISE EXCEPTION 'asset library exposed a cross-project, quarantined or deleted asset';
  END IF;
  SELECT count(*) INTO v_count FROM executive_visuals.list_workflow_assets_v1(v_owner,v_project,1);
  IF v_count<>1 THEN RAISE EXCEPTION 'asset library list limit was not applied'; END IF;

  IF NOT has_function_privilege('executive_visuals_api_login',
      'executive_visuals.list_workflow_assets_v1(uuid,uuid,integer)','EXECUTE')
    OR has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.list_workflow_assets_v1(uuid,uuid,integer)','EXECUTE')
    OR has_table_privilege('executive_visuals_api_login','executive_visuals.workflow_assets','SELECT') THEN
    RAISE EXCEPTION 'asset library RPC or table privileges are not least-privilege';
  END IF;
END
$test$;
