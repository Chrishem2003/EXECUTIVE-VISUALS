DO $test$
DECLARE
  v_owner uuid := '123e4567-e89b-42d3-a456-426614174000';
  v_project uuid := '223e4567-e89b-42d3-a456-426614174000';
  v_asset uuid := '323e4567-e89b-42d3-a456-426614174000';
  v_cancelled_asset uuid := '423e4567-e89b-42d3-a456-426614174000';
  v_expired_asset uuid := '523e4567-e89b-42d3-a456-426614174000';
  v_path text;
  v_receipt record;
  v_count integer;
  v_sha text := repeat('a',64);
  v_function regprocedure;
BEGIN
  v_path := v_owner::text || '/' || v_project::text || '/' || v_asset::text || '/source.mp4';

  SELECT * INTO v_receipt FROM executive_visuals.reserve_workflow_asset_upload_v1(
    v_asset,v_owner,v_project,v_path,'video/mp4',1024,'source.mp4','{"source":"ci"}'::jsonb,300
  );
  IF v_receipt.asset_id<>v_asset OR v_receipt.object_path<>v_path OR v_receipt.replayed THEN
    RAISE EXCEPTION 'first upload reservation receipt is invalid';
  END IF;

  SELECT * INTO v_receipt FROM executive_visuals.reserve_workflow_asset_upload_v1(
    v_asset,v_owner,v_project,v_path,'video/mp4',1024,'source.mp4','{"source":"ci"}'::jsonb,300
  );
  IF NOT v_receipt.replayed THEN RAISE EXCEPTION 'identical upload reservation must replay idempotently'; END IF;

  SELECT * INTO v_receipt FROM executive_visuals.complete_workflow_asset_upload_v1(
    v_asset,v_owner,v_project,v_path,'video/mp4',1024,v_sha,'source.mp4'
  );
  IF v_receipt.asset_id<>v_asset OR v_receipt.replayed THEN RAISE EXCEPTION 'first upload completion receipt is invalid'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM executive_visuals.workflow_assets
    WHERE id=v_asset AND owner_id=v_owner AND project_id=v_project
      AND object_path=v_path AND sha256=v_sha AND state='ready'
  ) THEN RAISE EXCEPTION 'completed upload did not atomically register a ready asset'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM executive_visuals.workflow_asset_upload_intents
    WHERE asset_id=v_asset AND state='completed' AND expected_sha256=v_sha AND completed_at IS NOT NULL
  ) THEN RAISE EXCEPTION 'completed upload intent was not finalized'; END IF;

  SELECT * INTO v_receipt FROM executive_visuals.complete_workflow_asset_upload_v1(
    v_asset,v_owner,v_project,v_path,'video/mp4',1024,v_sha,'source.mp4'
  );
  IF NOT v_receipt.replayed THEN RAISE EXCEPTION 'identical completion must replay idempotently'; END IF;

  BEGIN
    PERFORM * FROM executive_visuals.complete_workflow_asset_upload_v1(
      v_asset,v_owner,v_project,v_path,'video/mp4',1024,repeat('b',64),'source.mp4'
    );
    RAISE EXCEPTION 'changed digest replay unexpectedly succeeded';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  BEGIN
    PERFORM * FROM executive_visuals.complete_workflow_asset_upload_v1(
      v_asset,v_owner,v_project,v_path,'video/mp4',1025,v_sha,'source.mp4'
    );
    RAISE EXCEPTION 'changed reservation size unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  v_path := v_owner::text || '/' || v_project::text || '/' || v_cancelled_asset::text || '/cancelled.mp4';
  SELECT * INTO v_receipt FROM executive_visuals.reserve_workflow_asset_upload_v1(
    v_cancelled_asset,v_owner,v_project,v_path,'video/mp4',12,'cancelled.mp4','{}'::jsonb,300
  );
  SELECT * INTO v_receipt FROM executive_visuals.cancel_workflow_asset_upload_v1(v_cancelled_asset,v_owner,v_project);
  IF NOT v_receipt.cancelled OR v_receipt.state<>'cancelled' OR v_receipt.object_path<>v_path THEN
    RAISE EXCEPTION 'pending upload cancellation did not preserve its cleanup path';
  END IF;
  SELECT * INTO v_receipt FROM executive_visuals.cancel_workflow_asset_upload_v1(v_cancelled_asset,v_owner,v_project);
  IF v_receipt.cancelled OR v_receipt.state<>'cancelled' THEN RAISE EXCEPTION 'cancellation replay changed terminal state'; END IF;

  BEGIN
    PERFORM * FROM executive_visuals.complete_workflow_asset_upload_v1(
      v_cancelled_asset,v_owner,v_project,v_path,'video/mp4',12,v_sha,'cancelled.mp4'
    );
    RAISE EXCEPTION 'cancelled upload unexpectedly completed';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
  END;

  v_path := v_owner::text || '/' || v_project::text || '/' || v_expired_asset::text || '/expired.mp4';
  PERFORM * FROM executive_visuals.reserve_workflow_asset_upload_v1(
    v_expired_asset,v_owner,v_project,v_path,'video/mp4',12,'expired.mp4','{}'::jsonb,300
  );
  UPDATE executive_visuals.workflow_asset_upload_intents
    SET expires_at=clock_timestamp()-interval '1 second'
    WHERE asset_id=v_expired_asset;
  BEGIN
    PERFORM * FROM executive_visuals.complete_workflow_asset_upload_v1(
      v_expired_asset,v_owner,v_project,v_path,'video/mp4',12,v_sha,'expired.mp4'
    );
    RAISE EXCEPTION 'expired upload unexpectedly completed';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
  END;

  SELECT count(*) INTO v_count FROM executive_visuals.cancel_workflow_asset_upload_v1(
    v_cancelled_asset,'623e4567-e89b-42d3-a456-426614174000',v_project
  );
  IF v_count<>0 THEN RAISE EXCEPTION 'cross-tenant cancellation returned a record'; END IF;

  IF has_table_privilege('executive_visuals_api_login','executive_visuals.workflow_asset_upload_intents','SELECT')
    OR has_table_privilege('executive_visuals_api_login','executive_visuals.workflow_asset_upload_intents','INSERT')
    OR has_table_privilege('executive_visuals_api_login','executive_visuals.workflow_asset_upload_intents','UPDATE') THEN
    RAISE EXCEPTION 'API login role has direct upload-intent table access';
  END IF;

  FOREACH v_function IN ARRAY ARRAY[
    'executive_visuals.reserve_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,jsonb,integer)'::regprocedure,
    'executive_visuals.complete_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,text)'::regprocedure,
    'executive_visuals.cancel_workflow_asset_upload_v1(uuid,uuid,uuid)'::regprocedure
  ] LOOP
    IF NOT has_function_privilege('executive_visuals_api_login',v_function,'EXECUTE') THEN
      RAISE EXCEPTION 'API login role is missing upload-intent RPC execution privilege: %',v_function;
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_proc p
      CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
      WHERE p.oid=v_function AND acl.grantee=0 AND acl.privilege_type='EXECUTE'
    ) THEN
      RAISE EXCEPTION 'PUBLIC unexpectedly has execute privilege on upload-intent RPC: %',v_function;
    END IF;
  END LOOP;
END
$test$;
