DO $test$
DECLARE
  v_owner uuid := 'f33e4567-e89b-42d3-a456-426614174000';
  v_project uuid := 'a43e4567-e89b-42d3-a456-426614174000';
  v_source uuid := 'b43e4567-e89b-42d3-a456-426614174000';
  v_job uuid := 'c33e4567-e89b-42d3-a456-426614174000';
  v_job_replay uuid := 'd33e4567-e89b-42d3-a456-426614174000';
  v_job_stale uuid := 'e33e4567-e89b-42d3-a456-426614174000';
  v_job_cancel uuid := 'f33e4567-e89b-42d3-a456-426614174001';
  v_asset uuid := '123e4567-e89b-42d3-a456-426614174001';
  v_candidate uuid := '223e4567-e89b-42d3-a456-426614174001';
  v_attempt_one uuid := '323e4567-e89b-42d3-a456-426614174001';
  v_attempt_two uuid := '423e4567-e89b-42d3-a456-426614174001';
  v_attempt_three uuid := '523e4567-e89b-42d3-a456-426614174001';
  v_worker_one text := 'media-worker-one';
  v_worker_two text := 'media-worker-two';
  v_token_one uuid;
  v_token_two uuid;
  v_first record;
  v_second record;
  v_replay record;
  v_final record;
  v_claim record;
  v_cleanup record;
  v_count integer;
BEGIN
  INSERT INTO executive_visuals.workflow_assets(
    id,owner_id,project_id,object_path,media_type,byte_size,sha256,original_name,metadata,state
  ) VALUES(v_source,v_owner,v_project,v_owner::text||'/'||v_project::text||'/'||v_source::text||'/source.mp4',
    'video/mp4',12,repeat('a',64),'source.mp4','{"kind":"source"}'::jsonb,'ready');

  SELECT * INTO v_first FROM executive_visuals.enqueue_workflow_asset_media_job_v1(
    v_job,v_owner,v_project,v_source,'media.proxy','{"height":720}'::jsonb,'proxy-source-v1');
  IF v_first.job_id<>v_job OR v_first.replayed THEN RAISE EXCEPTION 'media job enqueue failed'; END IF;
  SELECT * INTO v_replay FROM executive_visuals.enqueue_workflow_asset_media_job_v1(
    v_job_replay,v_owner,v_project,v_source,'media.proxy','{"height":720}'::jsonb,'proxy-source-v1');
  IF v_replay.job_id<>v_job OR NOT v_replay.replayed THEN RAISE EXCEPTION 'media job idempotent replay failed'; END IF;

  SELECT * INTO v_claim FROM executive_visuals.claim_workflow_asset_media_job_v1(v_worker_one,120);
  IF v_claim.id<>v_job OR v_claim.lease_owner<>v_worker_one OR v_claim.attempt<>1 THEN RAISE EXCEPTION 'media worker claim failed'; END IF;
  v_token_one:=v_claim.lease_token;
  IF NOT executive_visuals.assert_workflow_asset_media_job_lease_v1(v_job,v_worker_one,v_token_one) THEN RAISE EXCEPTION 'media lease assertion failed'; END IF;
  IF NOT executive_visuals.renew_workflow_asset_media_job_lease_v1(v_job,v_worker_one,v_token_one,120) THEN RAISE EXCEPTION 'media lease renewal failed'; END IF;

  SELECT * INTO v_first FROM executive_visuals.reserve_workflow_asset_media_publication_v1(
    v_job,v_worker_one,v_token_one,'output-v1',v_asset,
    v_owner::text||'/'||v_project::text||'/'||v_asset::text||'/attempt-'||v_attempt_one::text||'.mp4',
    v_owner,v_project,v_source,'video/mp4',12,repeat('b',64),'proxy.mp4','{"operation":"proxy"}'::jsonb);
  IF v_first.asset_id<>v_asset OR v_first.state<>'reserved' THEN RAISE EXCEPTION 'first media publication reservation failed'; END IF;

  SELECT * INTO v_second FROM executive_visuals.reserve_workflow_asset_media_publication_v1(
    v_job,v_worker_one,v_token_one,'output-v1',v_candidate,
    v_owner::text||'/'||v_project::text||'/'||v_candidate::text||'/attempt-'||v_attempt_two::text||'.mp4',
    v_owner,v_project,v_source,'video/mp4',12,repeat('b',64),'proxy.mp4','{"operation":"proxy"}'::jsonb);
  IF v_second.asset_id<>v_asset OR v_second.state<>'reserved'
    OR v_second.object_path<>v_owner::text||'/'||v_project::text||'/'||v_asset::text||'/attempt-'||v_attempt_two::text||'.mp4' THEN
    RAISE EXCEPTION 'media publication retry did not preserve the stable asset identity';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM executive_visuals.workflow_asset_object_cleanup
    WHERE object_path=v_first.object_path AND reason_code='STALE_MEDIA_PUBLICATION_ATTEMPT') THEN
    RAISE EXCEPTION 'stale media publication attempt was not queued for cleanup';
  END IF;

  SELECT * INTO v_final FROM executive_visuals.finalize_workflow_asset_media_publication_v1(
    v_job,v_worker_one,v_token_one,'output-v1',v_asset,v_second.object_path,repeat('b',64));
  IF v_final.id<>v_asset OR v_final.derivative_of<>v_source OR v_final.state<>'ready' THEN
    RAISE EXCEPTION 'derivative publication did not persist source lineage';
  END IF;
  SELECT * INTO v_replay FROM executive_visuals.reserve_workflow_asset_media_publication_v1(
    v_job,v_worker_one,v_token_one,'output-v1',v_candidate,
    v_owner::text||'/'||v_project::text||'/'||v_candidate::text||'/attempt-'||v_attempt_three::text||'.mp4',
    v_owner,v_project,v_source,'video/mp4',12,repeat('b',64),'proxy.mp4','{"operation":"proxy"}'::jsonb);
  IF v_replay.asset_id<>v_asset OR v_replay.state<>'published' OR v_replay.object_path<>v_second.object_path THEN
    RAISE EXCEPTION 'published media output replay was not idempotent';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM executive_visuals.finalize_workflow_asset_media_publication_v1(
    v_job,v_worker_one,v_token_one,'output-v1',v_asset,v_second.object_path,repeat('b',64))) THEN
    RAISE EXCEPTION 'published derivative replay failed';
  END IF;
  IF NOT executive_visuals.finish_workflow_asset_media_job_v1(v_job,v_worker_one,v_token_one,'succeeded','{"assetId":"'||v_asset::text||'"}'::jsonb,NULL,NULL) THEN
    RAISE EXCEPTION 'media job completion failed';
  END IF;

  SELECT * INTO v_cleanup FROM executive_visuals.claim_workflow_asset_object_cleanup_v1('cleanup-media-worker',120,10);
  IF v_cleanup.object_path<>v_first.object_path THEN RAISE EXCEPTION 'orphan derivative cleanup was not claimable'; END IF;
  IF NOT executive_visuals.complete_workflow_asset_object_cleanup_v1(v_cleanup.id,'cleanup-media-worker',v_cleanup.lease_token) THEN
    RAISE EXCEPTION 'orphan derivative cleanup completion failed';
  END IF;

  SELECT * INTO v_first FROM executive_visuals.enqueue_workflow_asset_media_job_v1(
    v_job_stale,v_owner,v_project,v_source,'media.thumbnail','{}'::jsonb,'thumbnail-source-v1');
  SELECT * INTO v_claim FROM executive_visuals.claim_workflow_asset_media_job_v1(v_worker_one,120);
  IF v_claim.id<>v_job_stale THEN RAISE EXCEPTION 'second media job claim failed'; END IF;
  v_token_one:=v_claim.lease_token;
  UPDATE executive_visuals.workflow_asset_media_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=v_job_stale;
  PERFORM executive_visuals.recover_expired_workflow_asset_media_jobs_v1(10);
  SELECT * INTO v_claim FROM executive_visuals.claim_workflow_asset_media_job_v1(v_worker_two,120);
  IF v_claim.id<>v_job_stale THEN RAISE EXCEPTION 'expired media job was not reclaimed'; END IF;
  v_token_two:=v_claim.lease_token;
  IF executive_visuals.assert_workflow_asset_media_job_lease_v1(v_job_stale,v_worker_one,v_token_one) THEN
    RAISE EXCEPTION 'stale media lease remained valid after reclaim';
  END IF;
  IF executive_visuals.finish_workflow_asset_media_job_v1(v_job_stale,v_worker_one,v_token_one,'succeeded','{}'::jsonb,NULL,NULL) THEN
    RAISE EXCEPTION 'stale media worker was allowed to finish the job';
  END IF;
  IF NOT executive_visuals.finish_workflow_asset_media_job_v1(v_job_stale,v_worker_two,v_token_two,'succeeded','{}'::jsonb,NULL,NULL) THEN
    RAISE EXCEPTION 'current media worker could not finish the reclaimed job';
  END IF;

  SELECT * INTO v_first FROM executive_visuals.enqueue_workflow_asset_media_job_v1(
    v_job_cancel,v_owner,v_project,v_source,'media.probe','{}'::jsonb,'probe-source-v1');
  IF NOT executive_visuals.request_workflow_asset_media_job_cancel_v1(v_job_cancel,v_owner,v_project) THEN
    RAISE EXCEPTION 'pending media job cancellation was not accepted';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM executive_visuals.workflow_asset_media_jobs WHERE id=v_job_cancel AND state='cancelled') THEN
    RAISE EXCEPTION 'pending media job did not enter cancelled state';
  END IF;

  SELECT count(*) INTO v_count FROM executive_visuals.list_workflow_asset_media_jobs_v1(v_owner,v_project,100);
  IF v_count<>3 THEN RAISE EXCEPTION 'tenant-scoped media job listing returned an unexpected count'; END IF;

  IF NOT has_function_privilege('executive_visuals_api_login','executive_visuals.enqueue_workflow_asset_media_job_v1(uuid,uuid,uuid,uuid,text,jsonb,text)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_api_login','executive_visuals.list_workflow_asset_media_jobs_v1(uuid,uuid,integer)','EXECUTE')
    OR has_function_privilege('executive_visuals_api_login','executive_visuals.claim_workflow_asset_media_job_v1(text,integer)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_worker_login','executive_visuals.claim_workflow_asset_media_job_v1(text,integer)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_worker_login','executive_visuals.reserve_workflow_asset_media_publication_v1(uuid,text,uuid,text,uuid,text,uuid,uuid,uuid,text,bigint,text,text,jsonb)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_worker_login','executive_visuals.finalize_workflow_asset_media_publication_v1(uuid,text,uuid,text,uuid,text,text)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_worker_login','executive_visuals.enqueue_workflow_asset_object_cleanup_v1(uuid,uuid,text,text)','EXECUTE')
    OR has_table_privilege('executive_visuals_api_login','executive_visuals.workflow_asset_media_jobs','SELECT')
    OR has_table_privilege('executive_visuals_worker_login','executive_visuals.workflow_asset_media_jobs','SELECT')
    OR has_table_privilege('executive_visuals_worker_login','executive_visuals.workflow_asset_media_publications','UPDATE')
    OR has_table_privilege('executive_visuals_worker_login','executive_visuals.workflow_asset_object_cleanup','SELECT') THEN
    RAISE EXCEPTION 'media queue or publication privileges are not least-privilege';
  END IF;
END
$test$;
