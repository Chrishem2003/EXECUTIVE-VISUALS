\set ON_ERROR_STOP on
DO $$
DECLARE v_receipt record; v_count integer;
BEGIN
  SELECT * INTO v_receipt FROM executive_visuals.create_workflow_execution_v1(
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    3,repeat('a',64),
    '{"nodes":[{"id":"prompt","kind":"prompt"},{"id":"approval","kind":"approval"}],"edges":[],"runPlan":{"executionOrder":["prompt","approval"]}}'::jsonb,
    '[{"nodeId":"prompt"},{"nodeId":"approval"}]'::jsonb,3
  );
  IF v_receipt.status<>'queued' OR v_receipt.replayed THEN RAISE EXCEPTION 'initial workflow execution receipt invalid'; END IF;
  SELECT count(*) INTO v_count FROM executive_visuals.workflow_node_runs WHERE run_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  IF v_count<>2 THEN RAISE EXCEPTION 'workflow node checkpoints missing'; END IF;
  UPDATE executive_visuals.jobs SET status='processing',lease_owner='workflow-ci',
    lease_token='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    lease_expires_at=clock_timestamp()+interval '5 minutes',lease_heartbeat_at=clock_timestamp()
  WHERE id=v_receipt.job_id AND status='queued';
  IF NOT FOUND THEN RAISE EXCEPTION 'workflow job was not queued'; END IF;
END $$;

SET ROLE executive_visuals_worker_login;
DO $$
DECLARE v_changed boolean; v_job uuid;
BEGIN
  SELECT job_id INTO v_job FROM executive_visuals.workflow_runs WHERE id='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  v_changed:=executive_visuals.set_workflow_run_state_v1(v_job,'workflow-ci','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','dddddddd-dddd-4ddd-8ddd-dddddddddddd','running',NULL);
  IF v_changed IS DISTINCT FROM true THEN RAISE EXCEPTION 'run start rejected for current lease'; END IF;
  v_changed:=executive_visuals.set_workflow_node_state_v1(v_job,'workflow-ci','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','dddddddd-dddd-4ddd-8ddd-dddddddddddd','prompt','pending','running',1,'{"prompt":"hello"}'::jsonb,NULL,NULL);
  IF v_changed IS DISTINCT FROM true THEN RAISE EXCEPTION 'node start rejected for current lease'; END IF;
  v_changed:=executive_visuals.set_workflow_node_state_v1(v_job,'workflow-ci','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','dddddddd-dddd-4ddd-8ddd-dddddddddddd','prompt','running','completed',1,NULL,'{"text":"hello"}'::jsonb,NULL);
  IF v_changed IS DISTINCT FROM true THEN RAISE EXCEPTION 'node completion rejected for current lease'; END IF;
  v_changed:=executive_visuals.set_workflow_node_state_v1(v_job,'workflow-ci','ffffffff-ffff-4fff-8fff-ffffffffffff','dddddddd-dddd-4ddd-8ddd-dddddddddddd','approval','pending','running',1,NULL,NULL,NULL);
  IF v_changed IS DISTINCT FROM false THEN RAISE EXCEPTION 'stale lease token was accepted'; END IF;
  v_changed:=executive_visuals.set_workflow_node_state_v1(v_job,'workflow-ci','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','dddddddd-dddd-4ddd-8ddd-dddddddddddd','approval','pending','awaiting_approval',0,NULL,NULL,NULL);
  IF v_changed IS DISTINCT FROM true THEN RAISE EXCEPTION 'approval checkpoint was not persisted'; END IF;
  v_changed:=executive_visuals.set_workflow_run_state_v1(v_job,'workflow-ci','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','dddddddd-dddd-4ddd-8ddd-dddddddddddd','awaiting_approval',NULL);
  IF v_changed IS DISTINCT FROM true THEN RAISE EXCEPTION 'approval wait transition rejected'; END IF;
END $$;
RESET ROLE;

SET ROLE executive_visuals_api_login;
DO $$
DECLARE v_execution jsonb; v_receipt record;
BEGIN
  SELECT executive_visuals.get_workflow_execution_v1('dddddddd-dddd-4ddd-8ddd-dddddddddddd','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') INTO v_execution;
  IF v_execution->'run'->>'status'<>'awaiting_approval' OR jsonb_array_length(v_execution->'nodes')<>2
    OR v_execution->'nodes'->0->>'status'<>'completed' THEN
    RAISE EXCEPTION 'owner-scoped workflow read did not return persisted checkpoints';
  END IF;
  SELECT * INTO v_receipt FROM executive_visuals.create_workflow_execution_v1(
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    3,repeat('a',64),
    '{"nodes":[{"id":"prompt","kind":"prompt"},{"id":"approval","kind":"approval"}],"edges":[],"runPlan":{"executionOrder":["prompt","approval"]}}'::jsonb,
    '[{"nodeId":"prompt"},{"nodeId":"approval"}]'::jsonb,3
  );
  IF NOT v_receipt.replayed OR v_receipt.status<>'awaiting_approval' THEN RAISE EXCEPTION 'workflow replay was not idempotent'; END IF;
END $$;
RESET ROLE;

DO $$
DECLARE v_job_id uuid;
BEGIN
  SELECT job_id INTO v_job_id FROM executive_visuals.workflow_runs WHERE id='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  IF (SELECT status FROM executive_visuals.jobs WHERE id=v_job_id)<>'blocked'
    OR (SELECT lease_token FROM executive_visuals.jobs WHERE id=v_job_id) IS NOT NULL THEN
    RAISE EXCEPTION 'approval wait did not atomically block and release the queue lease';
  END IF;
  IF has_function_privilege('executive_visuals_api_login','executive_visuals.set_workflow_run_state_v1(uuid,text,uuid,uuid,text,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'API login unexpectedly has worker transition permission';
  END IF;
  IF NOT has_function_privilege('executive_visuals_api_login','executive_visuals.create_workflow_execution_v1(uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'API login lacks workflow creation permission';
  END IF;
  IF NOT has_function_privilege('executive_visuals_worker_login','executive_visuals.set_workflow_node_state_v1(uuid,text,uuid,uuid,text,text,text,integer,jsonb,jsonb,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'worker login lacks workflow checkpoint permission';
  END IF;
END $$;
\echo 'Neon durable workflow execution integration checks passed.'
