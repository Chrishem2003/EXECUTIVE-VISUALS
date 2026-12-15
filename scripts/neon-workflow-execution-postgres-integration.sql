\set ON_ERROR_STOP on
DO $$
DECLARE
  v_owner uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_workflow uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  v_project uuid := 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  v_run uuid := 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  v_job uuid;
  v_token uuid := 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  v_receipt record;
  v_changed boolean;
  v_execution jsonb;
  v_count integer;
BEGIN
  SELECT * INTO v_receipt FROM executive_visuals.create_workflow_execution_v1(
    v_run,v_workflow,v_owner,v_project,3,repeat('a',64),
    '{"nodes":[{"id":"prompt","kind":"prompt"},{"id":"approval","kind":"approval"}],"edges":[],"runPlan":{"executionOrder":["prompt","approval"]}}'::jsonb,
    '[{"nodeId":"prompt"},{"nodeId":"approval"}]'::jsonb,3
  );
  IF v_receipt.run_id<>v_run OR v_receipt.status<>'queued' OR v_receipt.replayed THEN
    RAISE EXCEPTION 'initial workflow execution receipt invalid';
  END IF;
  v_job:=v_receipt.job_id;

  SELECT * INTO v_receipt FROM executive_visuals.create_workflow_execution_v1(
    v_run,v_workflow,v_owner,v_project,3,repeat('a',64),
    '{"nodes":[{"id":"prompt","kind":"prompt"},{"id":"approval","kind":"approval"}],"edges":[],"runPlan":{"executionOrder":["prompt","approval"]}}'::jsonb,
    '[{"nodeId":"prompt"},{"nodeId":"approval"}]'::jsonb,3
  );
  IF v_receipt.job_id<>v_job OR NOT v_receipt.replayed THEN RAISE EXCEPTION 'workflow execution replay was not idempotent'; END IF;

  SELECT count(*) INTO v_count FROM executive_visuals.workflow_node_runs WHERE run_id=v_run;
  IF v_count<>2 THEN RAISE EXCEPTION 'workflow node checkpoints duplicated or missing'; END IF;

  UPDATE executive_visuals.jobs SET status='processing',lease_owner='workflow-ci',
    lease_token=v_token,lease_expires_at=clock_timestamp()+interval '5 minutes',
    lease_heartbeat_at=clock_timestamp()
  WHERE id=v_job AND status='queued';

  PERFORM set_config('role','executive_visuals_worker_login',true);
  v_changed:=executive_visuals.set_workflow_run_state_v1(v_job,'workflow-ci',v_token,v_run,'running',NULL);
  IF v_changed IS DISTINCT FROM true THEN RAISE EXCEPTION 'run start rejected for current lease'; END IF;
  v_changed:=executive_visuals.set_workflow_node_state_v1(v_job,'workflow-ci',v_token,v_run,'prompt','pending','running',1,'{"prompt":"hello"}'::jsonb,NULL,NULL);
  IF v_changed IS DISTINCT FROM true THEN RAISE EXCEPTION 'node start rejected for current lease'; END IF;
  v_changed:=executive_visuals.set_workflow_node_state_v1(v_job,'workflow-ci',v_token,v_run,'prompt','running','completed',1,NULL,'{"text":"hello"}'::jsonb,NULL);
  IF v_changed IS DISTINCT FROM true THEN RAISE EXCEPTION 'node completion rejected for current lease'; END IF;
  v_changed:=executive_visuals.set_workflow_node_state_v1(v_job,'workflow-ci','ffffffff-ffff-4fff-8fff-ffffffffffff',v_run,'approval','pending','running',1,NULL,NULL,NULL);
  IF v_changed IS DISTINCT FROM false THEN RAISE EXCEPTION 'stale lease token was accepted'; END IF;
  v_changed:=executive_visuals.set_workflow_node_state_v1(v_job,'workflow-ci',v_token,v_run,'approval','pending','awaiting_approval',0,NULL,NULL,NULL);
  IF v_changed IS DISTINCT FROM true THEN RAISE EXCEPTION 'approval checkpoint was not persisted'; END IF;
  v_changed:=executive_visuals.set_workflow_run_state_v1(v_job,'workflow-ci',v_token,v_run,'awaiting_approval',NULL);
  IF v_changed IS DISTINCT FROM true THEN RAISE EXCEPTION 'approval wait transition rejected'; END IF;
  PERFORM set_config('role','none',true);

  SELECT executive_visuals.get_workflow_execution_v1(v_run,v_owner) INTO v_execution;
  IF v_execution->'run'->>'status'<>'awaiting_approval'
    OR jsonb_array_length(v_execution->'nodes')<>2
    OR v_execution->'nodes'->0->>'status'<>'completed' THEN
    RAISE EXCEPTION 'owner-scoped workflow execution read did not return persisted snapshot and checkpoints';
  END IF;

  IF (SELECT status FROM executive_visuals.jobs WHERE id=v_job)<>'blocked'
    OR (SELECT lease_token FROM executive_visuals.jobs WHERE id=v_job) IS NOT NULL THEN
    RAISE EXCEPTION 'approval wait did not atomically block and release the queue lease';
  END IF;

  -- The API can create/read, but cannot mutate worker state.
  IF has_function_privilege('executive_visuals_api_login',
      'executive_visuals.set_workflow_run_state_v1(uuid,text,uuid,uuid,text,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'API login unexpectedly has worker transition permission';
  END IF;
  -- The API must use the atomic create+financial-reservation wrapper.
  -- Queue-only workflow creation is intentionally revoked after migration 0018.
  IF has_function_privilege('executive_visuals_api_login',
      'executive_visuals.create_workflow_execution_v1(uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'API login unexpectedly has legacy queue-only workflow creation permission';
  END IF;
  IF NOT has_function_privilege('executive_visuals_api_login',
      'executive_visuals.create_workflow_execution_financial_v1(uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb,jsonb,jsonb,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'API login lacks atomic workflow creation and financial admission permission';
  END IF;
  IF NOT has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.set_workflow_node_state_v1(uuid,text,uuid,uuid,text,text,text,integer,jsonb,jsonb,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'worker login lacks workflow checkpoint permission';
  END IF;
END $$;
\echo 'Neon durable workflow execution integration checks passed.'
