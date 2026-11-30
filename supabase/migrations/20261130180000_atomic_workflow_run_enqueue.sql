BEGIN;

CREATE OR REPLACE FUNCTION executive_visuals.create_workflow_run_v1(
  p_run_id uuid,
  p_job_id uuid,
  p_workflow_id uuid,
  p_owner_id uuid,
  p_project_id uuid,
  p_workflow_revision integer,
  p_snapshot_hash text,
  p_snapshot jsonb,
  p_nodes jsonb
)
RETURNS TABLE(run_id uuid, job_id uuid, status text, replayed boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals
AS $function$
DECLARE
  v_workflow executive_visuals.workflows%ROWTYPE;
  v_existing executive_visuals.workflow_runs%ROWTYPE;
  v_existing_job executive_visuals.jobs%ROWTYPE;
  v_node_count integer;
  v_distinct_node_count integer;
BEGIN
  IF p_run_id IS NULL OR p_job_id IS NULL OR p_workflow_id IS NULL OR p_owner_id IS NULL
    OR p_workflow_revision IS NULL OR p_workflow_revision < 1
    OR p_snapshot IS NULL OR jsonb_typeof(p_snapshot) <> 'object'
    OR p_snapshot_hash IS NULL OR p_snapshot_hash !~ '^[a-f0-9]{64}

  SELECT * INTO v_existing
  FROM executive_visuals.workflow_runs
  WHERE id = p_run_id;

  IF FOUND THEN
    SELECT * INTO v_existing_job
    FROM executive_visuals.jobs
    WHERE id = p_job_id;

    IF v_existing.job_id IS DISTINCT FROM p_job_id
      OR v_existing.workflow_id IS DISTINCT FROM p_workflow_id
      OR v_existing.owner_id IS DISTINCT FROM p_owner_id
      OR v_existing.project_id IS DISTINCT FROM p_project_id
      OR v_existing.workflow_revision IS DISTINCT FROM p_workflow_revision
      OR v_existing.snapshot_hash IS DISTINCT FROM p_snapshot_hash
      OR NOT FOUND
      OR v_existing_job.owner_id IS DISTINCT FROM p_owner_id
      OR v_existing_job.workflow_id IS DISTINCT FROM p_workflow_id THEN
      RAISE EXCEPTION 'WORKFLOW_RUN_IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505';
    END IF;

    SELECT count(*) INTO v_node_count
    FROM executive_visuals.workflow_node_runs
    WHERE workflow_node_runs.run_id = p_run_id;

    IF v_node_count <> jsonb_array_length(p_nodes)
      OR EXISTS (
        SELECT 1
        FROM jsonb_array_elements(p_nodes) AS n(value)
        WHERE NOT EXISTS (
          SELECT 1
          FROM executive_visuals.workflow_node_runs r
          WHERE r.run_id = p_run_id
            AND r.node_id = n.value->>'nodeId'
            AND r.status = n.value->>'status'
            AND r.output IS NOT DISTINCT FROM NULLIF(n.value->'output','null'::jsonb)
        )
      ) THEN
      RAISE EXCEPTION 'WORKFLOW_RUN_NODE_REPLAY_CONFLICT' USING ERRCODE = '23505';
    END IF;

    RETURN QUERY SELECT p_run_id, p_job_id, v_existing.status, true;
    RETURN;
  END IF;

  SELECT * INTO v_existing_job
  FROM executive_visuals.jobs
  WHERE id = p_job_id
     OR (owner_id = p_owner_id AND idempotency_key = 'workflow-run:' || p_run_id::text);

  IF FOUND THEN
    RAISE EXCEPTION 'WORKFLOW_RUN_JOB_IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505';
  END IF;

  SELECT * INTO v_workflow
  FROM executive_visuals.workflows
  WHERE id = p_workflow_id
  FOR SHARE;

  IF NOT FOUND
    OR v_workflow.project_id IS DISTINCT FROM p_project_id
    OR v_workflow.revision IS DISTINCT FROM p_workflow_revision THEN
    RAISE EXCEPTION 'WORKFLOW_RUN_SOURCE_REVISION_CONFLICT' USING ERRCODE = '40001';
  END IF;

  IF p_project_id IS NULL THEN
    IF v_workflow.owner_id IS DISTINCT FROM p_owner_id THEN
      RAISE EXCEPTION 'WORKFLOW_RUN_ACCESS_DENIED' USING ERRCODE = '42501';
    END IF;
  ELSIF NOT EXISTS (
    SELECT 1
    FROM executive_visuals.projects p
    WHERE p.id = p_project_id
      AND p.archived_at IS NULL
      AND (
        p.owner_id = p_owner_id
        OR EXISTS (
          SELECT 1
          FROM executive_visuals.project_members pm
          WHERE pm.project_id = p.id
            AND pm.member_id = p_owner_id
            AND pm.role = 'editor'
        )
      )
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_RUN_ACCESS_DENIED' USING ERRCODE = '42501';
  END IF;

  SELECT count(*), count(DISTINCT node->>'nodeId')
  INTO v_node_count, v_distinct_node_count
  FROM jsonb_array_elements(p_nodes) AS n(value);

  IF v_node_count < 1 OR v_node_count <> v_distinct_node_count
    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements(p_nodes) AS n(value)
      WHERE jsonb_typeof(n.value) <> 'object'
        OR coalesce(n.value->>'nodeId','') = ''
        OR coalesce(n.value->>'status','') NOT IN ('pending','skipped')
        OR (n.value->'output' IS NOT NULL AND n.value->'output' <> 'null'::jsonb AND jsonb_typeof(n.value->'output') <> 'object')
        OR (n.value->>'status' = 'pending' AND n.value->'output' IS NOT NULL AND n.value->'output' <> 'null'::jsonb)
        OR (n.value->>'status' = 'skipped' AND (n.value->'output' IS NULL OR n.value->'output' = 'null'::jsonb OR jsonb_typeof(n.value->'output') <> 'object'))
    ) THEN
    RAISE EXCEPTION 'WORKFLOW_RUN_NODES_INVALID' USING ERRCODE = '22023';
  END IF;

  INSERT INTO executive_visuals.jobs (
    id, owner_id, project_id, workflow_id, job_type, status, progress,
    input, idempotency_key, available_at, max_attempts
  ) VALUES (
    p_job_id, p_owner_id, p_project_id, p_workflow_id, 'workflow.execute', 'queued', 0,
    jsonb_build_object('runId', p_run_id), 'workflow-run:' || p_run_id::text, now(), 2
  );

  INSERT INTO executive_visuals.workflow_runs (
    id, workflow_id, owner_id, project_id, workflow_revision,
    snapshot_hash, snapshot, status, job_id
  ) VALUES (
    p_run_id, p_workflow_id, p_owner_id, p_project_id, p_workflow_revision,
    p_snapshot_hash, p_snapshot, 'queued', p_job_id
  );

  INSERT INTO executive_visuals.workflow_node_runs (
    id, run_id, node_id, status, attempt, output
  )
  SELECT
    gen_random_uuid(),
    p_run_id,
    node->>'nodeId',
    node->>'status',
    0,
    CASE WHEN node->'output' IS NULL OR node->'output' = 'null'::jsonb THEN NULL ELSE node->'output' END
  FROM jsonb_array_elements(p_nodes) AS node;

  INSERT INTO executive_visuals.job_events(job_id, owner_id, event_type, event_data)
  VALUES (
    p_job_id,
    p_owner_id,
    'job.queued',
    jsonb_build_object('jobType', 'workflow.execute', 'runId', p_run_id)
  );

  RETURN QUERY SELECT p_run_id, p_job_id, 'queued'::text, false;
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.create_workflow_run_v1(uuid,uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION executive_visuals.create_workflow_run_v1(uuid,uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb) TO service_role;

COMMIT;

    OR p_nodes IS NULL OR jsonb_typeof(p_nodes) <> 'array' THEN
    RAISE EXCEPTION 'WORKFLOW_RUN_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;

  IF jsonb_array_length(p_nodes) < 1 OR jsonb_array_length(p_nodes) > 5000 THEN
    RAISE EXCEPTION 'WORKFLOW_RUN_NODES_INVALID' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_existing
  FROM executive_visuals.workflow_runs
  WHERE id = p_run_id;

  IF FOUND THEN
    SELECT * INTO v_existing_job
    FROM executive_visuals.jobs
    WHERE id = p_job_id;

    IF v_existing.job_id IS DISTINCT FROM p_job_id
      OR v_existing.workflow_id IS DISTINCT FROM p_workflow_id
      OR v_existing.owner_id IS DISTINCT FROM p_owner_id
      OR v_existing.project_id IS DISTINCT FROM p_project_id
      OR v_existing.workflow_revision IS DISTINCT FROM p_workflow_revision
      OR v_existing.snapshot_hash IS DISTINCT FROM p_snapshot_hash
      OR NOT FOUND
      OR v_existing_job.owner_id IS DISTINCT FROM p_owner_id
      OR v_existing_job.workflow_id IS DISTINCT FROM p_workflow_id THEN
      RAISE EXCEPTION 'WORKFLOW_RUN_IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505';
    END IF;

    SELECT count(*) INTO v_node_count
    FROM executive_visuals.workflow_node_runs
    WHERE workflow_node_runs.run_id = p_run_id;

    IF v_node_count <> jsonb_array_length(p_nodes) THEN
      RAISE EXCEPTION 'WORKFLOW_RUN_NODE_REPLAY_CONFLICT' USING ERRCODE = '23505';
    END IF;

    RETURN QUERY SELECT p_run_id, p_job_id, v_existing.status, true;
    RETURN;
  END IF;

  SELECT * INTO v_existing_job
  FROM executive_visuals.jobs
  WHERE id = p_job_id
     OR (owner_id = p_owner_id AND idempotency_key = 'workflow-run:' || p_run_id::text);

  IF FOUND THEN
    RAISE EXCEPTION 'WORKFLOW_RUN_JOB_IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505';
  END IF;

  SELECT * INTO v_workflow
  FROM executive_visuals.workflows
  WHERE id = p_workflow_id
  FOR SHARE;

  IF NOT FOUND
    OR v_workflow.project_id IS DISTINCT FROM p_project_id
    OR v_workflow.revision IS DISTINCT FROM p_workflow_revision THEN
    RAISE EXCEPTION 'WORKFLOW_RUN_SOURCE_REVISION_CONFLICT' USING ERRCODE = '40001';
  END IF;

  IF p_project_id IS NULL THEN
    IF v_workflow.owner_id IS DISTINCT FROM p_owner_id THEN
      RAISE EXCEPTION 'WORKFLOW_RUN_ACCESS_DENIED' USING ERRCODE = '42501';
    END IF;
  ELSIF NOT EXISTS (
    SELECT 1
    FROM executive_visuals.projects p
    WHERE p.id = p_project_id
      AND p.archived_at IS NULL
      AND (
        p.owner_id = p_owner_id
        OR EXISTS (
          SELECT 1
          FROM executive_visuals.project_members pm
          WHERE pm.project_id = p.id
            AND pm.member_id = p_owner_id
            AND pm.role = 'editor'
        )
      )
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_RUN_ACCESS_DENIED' USING ERRCODE = '42501';
  END IF;

  SELECT count(*), count(DISTINCT node->>'nodeId')
  INTO v_node_count, v_distinct_node_count
  FROM jsonb_array_elements(p_nodes) AS node;

  IF v_node_count < 1 OR v_node_count <> v_distinct_node_count
    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements(p_nodes) AS node
      WHERE jsonb_typeof(node) <> 'object'
        OR coalesce(node->>'nodeId','') = ''
        OR coalesce(node->>'status','') NOT IN ('pending','skipped')
        OR (node->'output' IS NOT NULL AND node->'output' <> 'null'::jsonb AND jsonb_typeof(node->'output') <> 'object')
        OR (node->>'status' = 'pending' AND node->'output' IS NOT NULL AND node->'output' <> 'null'::jsonb)
        OR (node->>'status' = 'skipped' AND (node->'output' IS NULL OR node->'output' = 'null'::jsonb OR jsonb_typeof(node->'output') <> 'object'))
    ) THEN
    RAISE EXCEPTION 'WORKFLOW_RUN_NODES_INVALID' USING ERRCODE = '22023';
  END IF;

  INSERT INTO executive_visuals.jobs (
    id, owner_id, project_id, workflow_id, job_type, status, progress,
    input, idempotency_key, available_at, max_attempts
  ) VALUES (
    p_job_id, p_owner_id, p_project_id, p_workflow_id, 'workflow.execute', 'queued', 0,
    jsonb_build_object('runId', p_run_id), 'workflow-run:' || p_run_id::text, now(), 2
  );

  INSERT INTO executive_visuals.workflow_runs (
    id, workflow_id, owner_id, project_id, workflow_revision,
    snapshot_hash, snapshot, status, job_id
  ) VALUES (
    p_run_id, p_workflow_id, p_owner_id, p_project_id, p_workflow_revision,
    p_snapshot_hash, p_snapshot, 'queued', p_job_id
  );

  INSERT INTO executive_visuals.workflow_node_runs (
    id, run_id, node_id, status, attempt, output
  )
  SELECT
    gen_random_uuid(),
    p_run_id,
    node->>'nodeId',
    node->>'status',
    0,
    CASE WHEN node->'output' IS NULL OR node->'output' = 'null'::jsonb THEN NULL ELSE node->'output' END
  FROM jsonb_array_elements(p_nodes) AS node;

  INSERT INTO executive_visuals.job_events(job_id, owner_id, event_type, event_data)
  VALUES (
    p_job_id,
    p_owner_id,
    'job.queued',
    jsonb_build_object('jobType', 'workflow.execute', 'runId', p_run_id)
  );

  RETURN QUERY SELECT p_run_id, p_job_id, 'queued'::text, false;
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.create_workflow_run_v1(uuid,uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION executive_visuals.create_workflow_run_v1(uuid,uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb) TO service_role;

COMMIT;
