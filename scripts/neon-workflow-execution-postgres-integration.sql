\set ON_ERROR_STOP on
DO $$
DECLARE
  v_owner uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_other_owner uuid := 'abababab-abab-4bab-8bab-abababababab';
  v_workflow uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  v_project uuid := 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  v_run uuid := 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  v_other_run uuid := 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  v_bad_run uuid := 'abababab-abab-4bab-8bab-abababababac';
  v_job uuid;
  v_other_job uuid;
  v_approval_job uuid;
  v_scope jsonb;
  v_project_execution jsonb;
  v_project_runs jsonb;
  v_token uuid := 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  v_receipt record;
  v_changed boolean;
  v_execution jsonb;
  v_count integer;
BEGIN
  SELECT * INTO v_receipt FROM executive_visuals.create_workflow_execution_v1(
    v_run,v_workflow,v_owner,v_project,3,repeat('a',64),
    '{"nodes":[{"id":"excluded","kind":"prompt"},{"id":"prompt","kind":"prompt"},{"id":"approval","kind":"approval"}],"edges":[],"runPlan":{"includedNodeIds":["prompt","approval"],"executionOrder":["prompt","approval"]}}'::jsonb,
    '[{"nodeId":"prompt"},{"nodeId":"approval"}]'::jsonb,3
  );
  IF v_receipt.run_id<>v_run OR v_receipt.status<>'queued' OR v_receipt.replayed THEN
    RAISE EXCEPTION 'initial workflow execution receipt invalid';
  END IF;
  v_job:=v_receipt.job_id;

  -- A second project member creates an execution for the same workflow/project.
  -- Project history must include both owners without granting either direct table access.
  SELECT * INTO v_receipt FROM executive_visuals.create_workflow_execution_v1(
    v_other_run,v_workflow,v_other_owner,v_project,3,repeat('b',64),
    '{"nodes":[{"id":"excluded","kind":"prompt"},{"id":"prompt","kind":"prompt"},{"id":"approval","kind":"approval"}],"edges":[],"runPlan":{"includedNodeIds":["prompt","approval"],"executionOrder":["prompt","approval"]}}'::jsonb,
    '[{"nodeId":"prompt"},{"nodeId":"approval"}]'::jsonb,3
  );
  IF v_receipt.run_id<>v_other_run OR v_receipt.status<>'queued' OR v_receipt.replayed THEN
    RAISE EXCEPTION 'second project-member execution receipt invalid';
  END IF;
  v_other_job:=v_receipt.job_id;

  SELECT * INTO v_receipt FROM executive_visuals.create_workflow_execution_v1(
    v_run,v_workflow,v_owner,v_project,3,repeat('a',64),
    '{"nodes":[{"id":"excluded","kind":"prompt"},{"id":"prompt","kind":"prompt"},{"id":"approval","kind":"approval"}],"edges":[],"runPlan":{"includedNodeIds":["prompt","approval"],"executionOrder":["prompt","approval"]}}'::jsonb,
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

  SELECT executive_visuals.get_workflow_execution_scope_v1(v_run) INTO v_scope;
  IF v_scope->>'ownerId'<>v_owner::text OR v_scope->>'projectId'<>v_project::text THEN
    RAISE EXCEPTION 'project execution scope lookup returned an invalid owner/project receipt';
  END IF;
  SELECT executive_visuals.get_workflow_execution_for_project_v1(v_run,v_project) INTO v_project_execution;
  IF v_project_execution->'run'->>'ownerId'<>v_owner::text
    OR jsonb_array_length(v_project_execution->'nodes')<>2 THEN
    RAISE EXCEPTION 'project-scoped execution read did not return the expected durable run';
  END IF;
  IF executive_visuals.get_workflow_execution_for_project_v1(v_run,v_workflow) IS NOT NULL THEN
    RAISE EXCEPTION 'project-scoped execution read crossed the project boundary';
  END IF;
  SELECT executive_visuals.list_workflow_executions_for_project_v1(v_workflow,v_project) INTO v_project_runs;
  IF jsonb_array_length(v_project_runs)<>2
    OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_project_runs) item WHERE item->>'ownerId'=v_owner::text)
    OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_project_runs) item WHERE item->>'ownerId'=v_other_owner::text) THEN
    RAISE EXCEPTION 'project-scoped workflow history did not include both project-member owners';
  END IF;
  IF jsonb_array_length(executive_visuals.list_workflow_executions_for_project_v1(v_workflow,v_owner))<>0 THEN
    RAISE EXCEPTION 'project workflow history crossed the project boundary';
  END IF;

  IF (SELECT status FROM executive_visuals.jobs WHERE id=v_job)<>'blocked'
    OR (SELECT lease_token FROM executive_visuals.jobs WHERE id=v_job) IS NOT NULL THEN
    RAISE EXCEPTION 'approval wait did not atomically block and release the queue lease';
  END IF;

  -- Partial runs persist indexes in includedNodeIds order. The approval node
  -- is graph index 2 but checkpoint index 1 because "excluded" is not run.
  PERFORM set_config('role','executive_visuals_api_login',true);
  SELECT * INTO v_receipt FROM executive_visuals.resume_workflow_after_approval_v1(
    v_run,v_owner,'approval',v_owner,'approval-request-0001',
    jsonb_build_object('approved',true,'approvedBy',v_owner::text,'approvedAt',clock_timestamp()::text),3
  );
  IF v_receipt.job_id IS NULL OR v_receipt.status<>'queued' OR v_receipt.replayed THEN
    RAISE EXCEPTION 'partial-run approval did not resume using included-node checkpoint order';
  END IF;
  v_approval_job:=v_receipt.job_id;
  SELECT * INTO v_receipt FROM executive_visuals.resume_workflow_after_approval_v1(
    v_run,v_owner,'approval',v_owner,'approval-request-0001',
    jsonb_build_object('approved',true,'approvedBy',v_owner::text,'approvedAt',clock_timestamp()::text),3
  );
  IF v_receipt.job_id<>v_approval_job OR NOT v_receipt.replayed THEN
    RAISE EXCEPTION 'same-approver approval replay did not return the original resume receipt';
  END IF;
  BEGIN
    PERFORM * FROM executive_visuals.resume_workflow_after_approval_v1(
      v_run,v_owner,'approval',v_other_owner,'approval-request-0001',
      jsonb_build_object('approved',true,'approvedBy',v_other_owner::text,'approvedAt',clock_timestamp()::text),3
    );
    RAISE EXCEPTION 'approval replay accepted a different approver';
  EXCEPTION WHEN SQLSTATE '40001' THEN
    NULL;
  END;
  PERFORM set_config('role','none',true);

  -- The database RPC independently rejects a non-approval graph node.
  SELECT * INTO v_receipt FROM executive_visuals.create_workflow_execution_v1(
    v_bad_run,v_workflow,v_owner,v_project,3,repeat('c',64),
    '{"nodes":[{"id":"media","kind":"image.generate"}],"edges":[],"runPlan":{"includedNodeIds":["media"],"executionOrder":["media"]}}'::jsonb,
    '[{"nodeId":"media"}]'::jsonb,3
  );
  UPDATE executive_visuals.workflow_runs SET status='awaiting_approval' WHERE id=v_bad_run;
  UPDATE executive_visuals.workflow_node_runs SET status='awaiting_approval' WHERE run_id=v_bad_run AND node_id='media';
  PERFORM set_config('role','executive_visuals_api_login',true);
  BEGIN
    PERFORM * FROM executive_visuals.resume_workflow_after_approval_v1(
      v_bad_run,v_owner,'media',v_owner,'invalid-approval-0001',
      jsonb_build_object('approved',true,'approvedBy',v_owner::text,'approvedAt',clock_timestamp()::text),3
    );
    RAISE EXCEPTION 'database approval RPC accepted a non-approval graph node';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    IF SQLERRM<>'WORKFLOW_APPROVAL_NODE_KIND_INVALID' THEN RAISE; END IF;
  END;
  PERFORM set_config('role','none',true);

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
  IF NOT has_function_privilege('executive_visuals_api_login',
      'executive_visuals.get_workflow_execution_scope_v1(uuid)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_api_login',
      'executive_visuals.get_workflow_execution_for_project_v1(uuid,uuid)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_api_login',
      'executive_visuals.list_workflow_executions_for_project_v1(uuid,uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'API login lacks project-scoped workflow read RPC permissions';
  END IF;
  IF has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.get_workflow_execution_scope_v1(uuid)','EXECUTE')
    OR has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.get_workflow_execution_for_project_v1(uuid,uuid)','EXECUTE')
    OR has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.list_workflow_executions_for_project_v1(uuid,uuid)','EXECUTE')
    OR has_table_privilege('executive_visuals_api_login','executive_visuals.workflow_runs','SELECT')
    OR has_table_privilege('executive_visuals_api_login','executive_visuals.workflow_node_runs','SELECT') THEN
    RAISE EXCEPTION 'project workflow reads bypassed the restricted API RPC boundary';
  END IF;
END $$;
\echo 'Neon durable workflow execution integration checks passed.'
