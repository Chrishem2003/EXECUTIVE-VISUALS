DO $test$
DECLARE
  v_owner uuid := '123e4567-e89b-42d3-a456-426614174000';
  v_project uuid := '223e4567-e89b-42d3-a456-426614174000';
  v_cancelled uuid := '623e4567-e89b-42d3-a456-426614174000';
  v_expired uuid := '723e4567-e89b-42d3-a456-426614174000';
  v_exhausted uuid := 'a23e4567-e89b-42d3-a456-426614174000';
  v_protected uuid := 'b23e4567-e89b-42d3-a456-426614174000';
  v_worker uuid := '823e4567-e89b-42d3-a456-426614174000';
  v_worker2 uuid := '923e4567-e89b-42d3-a456-426614174000';
  v_path text;
  v_receipt record;
  v_count integer;
  v_old_token uuid;
  v_new_token uuid;
  v_result boolean;
BEGIN
  v_path := v_owner::text || '/' || v_project::text || '/' || v_cancelled::text || '/cancelled.mp4';
  PERFORM * FROM executive_visuals.reserve_workflow_asset_upload_v1(
    v_cancelled,v_owner,v_project,v_path,'video/mp4',12,'cancelled.mp4','{}'::jsonb,300
  );
  PERFORM * FROM executive_visuals.cancel_workflow_asset_upload_v1(v_cancelled,v_owner,v_project);

  SELECT * INTO v_receipt FROM executive_visuals.claim_workflow_asset_upload_cleanup_v1(v_worker,90,10)
    WHERE asset_id=v_cancelled;
  IF NOT FOUND OR v_receipt.upload_state<>'cancelled' OR v_receipt.attempt<>1 THEN
    RAISE EXCEPTION 'cancelled upload was not claimed with its first cleanup lease';
  END IF;
  v_old_token := v_receipt.lease_token;

  UPDATE executive_visuals.workflow_asset_upload_intents
    SET cleanup_lease_expires_at=clock_timestamp()-interval '1 second'
    WHERE asset_id=v_cancelled;
  SELECT * INTO v_receipt FROM executive_visuals.claim_workflow_asset_upload_cleanup_v1(v_worker2,90,10)
    WHERE asset_id=v_cancelled;
  IF NOT FOUND OR v_receipt.attempt<>2 OR v_receipt.lease_token=v_old_token THEN
    RAISE EXCEPTION 'expired cleanup lease was not fenced and reclaimed';
  END IF;
  v_new_token := v_receipt.lease_token;

  SELECT executive_visuals.complete_workflow_asset_upload_cleanup_v1(v_cancelled,v_worker,v_old_token) INTO v_result;
  IF v_result THEN RAISE EXCEPTION 'stale cleanup lease unexpectedly completed'; END IF;

  SELECT executive_visuals.retry_workflow_asset_upload_cleanup_v1(v_cancelled,v_worker2,v_new_token,'storage_timeout') INTO v_result;
  IF NOT v_result THEN RAISE EXCEPTION 'current cleanup lease could not schedule retry'; END IF;

  SELECT * INTO v_receipt FROM executive_visuals.claim_workflow_asset_upload_cleanup_v1(v_worker,90,10)
    WHERE asset_id=v_cancelled;
  IF NOT FOUND OR v_receipt.attempt<>3 THEN RAISE EXCEPTION 'retryable cleanup was not reclaimed'; END IF;
  SELECT executive_visuals.complete_workflow_asset_upload_cleanup_v1(v_cancelled,v_worker,v_receipt.lease_token) INTO v_result;
  IF NOT v_result THEN RAISE EXCEPTION 'current cleanup lease could not complete'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM executive_visuals.workflow_asset_upload_intents
    WHERE asset_id=v_cancelled AND cleanup_state='completed' AND cleanup_completed_at IS NOT NULL
      AND cleanup_lease_token IS NULL AND cleanup_lease_owner IS NULL
  ) THEN RAISE EXCEPTION 'cleanup completion did not clear the lease and persist completion'; END IF;

  v_path := v_owner::text || '/' || v_project::text || '/' || v_expired::text || '/expired.mp4';
  PERFORM * FROM executive_visuals.reserve_workflow_asset_upload_v1(
    v_expired,v_owner,v_project,v_path,'video/mp4',12,'expired.mp4','{}'::jsonb,300
  );
  UPDATE executive_visuals.workflow_asset_upload_intents SET expires_at=clock_timestamp()-interval '1 second'
    WHERE asset_id=v_expired;
  SELECT * INTO v_receipt FROM executive_visuals.claim_workflow_asset_upload_cleanup_v1(v_worker,90,10)
    WHERE asset_id=v_expired;
  IF NOT FOUND OR v_receipt.upload_state<>'expired' THEN
    RAISE EXCEPTION 'expired pending upload was not transitioned and claimed';
  END IF;
  SELECT executive_visuals.complete_workflow_asset_upload_cleanup_v1(v_expired,v_worker,v_receipt.lease_token) INTO v_result;
  IF NOT v_result THEN RAISE EXCEPTION 'expired upload cleanup could not complete'; END IF;

  v_path := v_owner::text || '/' || v_project::text || '/' || v_protected::text || '/protected.mp4';
  PERFORM * FROM executive_visuals.reserve_workflow_asset_upload_v1(
    v_protected,v_owner,v_project,v_path,'video/mp4',12,'protected.mp4','{}'::jsonb,300
  );
  PERFORM * FROM executive_visuals.cancel_workflow_asset_upload_v1(v_protected,v_owner,v_project);
  INSERT INTO executive_visuals.workflow_assets(id,owner_id,project_id,object_path,media_type,byte_size,sha256,original_name,metadata,state)
  VALUES(v_protected,v_owner,v_project,v_path,'video/mp4',12,repeat('c',64),'protected.mp4','{}'::jsonb,'ready');
  SELECT count(*) INTO v_count FROM executive_visuals.claim_workflow_asset_upload_cleanup_v1(v_worker,90,10)
    WHERE asset_id=v_protected;
  IF v_count<>0 THEN RAISE EXCEPTION 'registered asset was unexpectedly claimed for cleanup'; END IF;

  v_path := v_owner::text || '/' || v_project::text || '/' || v_exhausted::text || '/exhausted.mp4';
  PERFORM * FROM executive_visuals.reserve_workflow_asset_upload_v1(
    v_exhausted,v_owner,v_project,v_path,'video/mp4',12,'exhausted.mp4','{}'::jsonb,300
  );
  PERFORM * FROM executive_visuals.cancel_workflow_asset_upload_v1(v_exhausted,v_owner,v_project);
  UPDATE executive_visuals.workflow_asset_upload_intents SET cleanup_attempts=99 WHERE asset_id=v_exhausted;
  SELECT * INTO v_receipt FROM executive_visuals.claim_workflow_asset_upload_cleanup_v1(v_worker,90,10)
    WHERE asset_id=v_exhausted;
  IF NOT FOUND OR v_receipt.attempt<>100 THEN RAISE EXCEPTION 'final bounded cleanup attempt was not claimable'; END IF;
  SELECT executive_visuals.retry_workflow_asset_upload_cleanup_v1(v_exhausted,v_worker,v_receipt.lease_token,'storage_timeout') INTO v_result;
  IF NOT v_result OR NOT EXISTS (
    SELECT 1 FROM executive_visuals.workflow_asset_upload_intents
    WHERE asset_id=v_exhausted AND cleanup_state='exhausted' AND cleanup_lease_token IS NULL
  ) THEN RAISE EXCEPTION 'cleanup retry limit did not move the intent to exhausted'; END IF;
  SELECT count(*) INTO v_count FROM executive_visuals.claim_workflow_asset_upload_cleanup_v1(v_worker,90,10)
    WHERE asset_id=v_exhausted;
  IF v_count<>0 THEN RAISE EXCEPTION 'exhausted cleanup intent was unexpectedly reclaimed'; END IF;

  IF has_function_privilege('executive_visuals_api_login',
      'executive_visuals.claim_workflow_asset_upload_cleanup_v1(uuid,integer,integer)','EXECUTE')
    OR has_function_privilege('executive_visuals_api_login',
      'executive_visuals.complete_workflow_asset_upload_cleanup_v1(uuid,uuid,uuid)','EXECUTE')
    OR has_function_privilege('executive_visuals_api_login',
      'executive_visuals.retry_workflow_asset_upload_cleanup_v1(uuid,uuid,uuid,text)','EXECUTE') THEN
    RAISE EXCEPTION 'API login unexpectedly has cleanup worker RPC privileges';
  END IF;
  IF NOT has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.claim_workflow_asset_upload_cleanup_v1(uuid,integer,integer)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.complete_workflow_asset_upload_cleanup_v1(uuid,uuid,uuid)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.retry_workflow_asset_upload_cleanup_v1(uuid,uuid,uuid,text)','EXECUTE') THEN
    RAISE EXCEPTION 'worker login is missing cleanup RPC privileges';
  END IF;
  IF has_table_privilege('executive_visuals_worker_login',
      'executive_visuals.workflow_asset_upload_intents','SELECT')
    OR has_table_privilege('executive_visuals_worker_login',
      'executive_visuals.workflow_asset_upload_intents','DELETE') THEN
    RAISE EXCEPTION 'worker login unexpectedly has direct upload-intent table privileges';
  END IF;
END
$test$;
