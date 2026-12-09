BEGIN;

-- Durable workflow state is writable only by the server-side worker holding
-- the current job lease token. Each transition and its audit event commit atomically.

CREATE OR REPLACE FUNCTION executive_visuals.set_workflow_run_state_v1(
  p_job_id uuid,
  p_worker_id text,
  p_lease_token uuid,
  p_run_id uuid,
  p_status text,
  p_error jsonb DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals
AS $function$
DECLARE
  v_job executive_visuals.jobs%ROWTYPE;
  v_run executive_visuals.workflow_runs%ROWTYPE;
  v_completed_at timestamptz;
BEGIN
  IF p_job_id IS NULL OR p_lease_token IS NULL OR p_run_id IS NULL
    OR p_worker_id IS NULL OR char_length(btrim(p_worker_id)) NOT BETWEEN 1 AND 128
    OR p_status IS NULL OR p_status NOT IN ('running','awaiting_approval','completed','partial','failed','blocked','cancelled')
    OR (p_error IS NOT NULL AND jsonb_typeof(p_error) <> 'object') THEN
    RAISE EXCEPTION 'WORKFLOW_STATE_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_job
  FROM executive_visuals.jobs
  WHERE id = p_job_id
    AND status = 'processing'
    AND lease_owner = p_worker_id
    AND lease_token = p_lease_token
    AND lease_expires_at > clock_timestamp()
  FOR UPDATE;

  IF NOT FOUND OR v_job.job_type <> 'workflow.execute'
    OR v_job.input->>'runId' IS DISTINCT FROM p_run_id::text THEN
    RETURN false;
  END IF;

  SELECT * INTO v_run
  FROM executive_visuals.workflow_runs
  WHERE id = p_run_id
    AND job_id = p_job_id
    AND owner_id = v_job.owner_id
  FOR UPDATE;

  IF NOT FOUND THEN RETURN false; END IF;

  IF NOT (
    (v_run.status = 'queued' AND p_status IN ('running','blocked','failed','cancelled'))
    OR (v_run.status = 'running' AND p_status IN ('awaiting_approval','completed','partial','failed','blocked','cancelled'))
    OR (v_run.status = 'blocked' AND p_status IN ('running','awaiting_approval','failed','cancelled'))
    OR (v_run.status = 'awaiting_approval' AND p_status IN ('running','blocked','failed','cancelled'))
    OR (v_run.status = 'partial' AND p_status IN ('running','failed','cancelled'))
    OR (v_run.status = 'failed' AND p_status IN ('running','cancelled'))
    OR v_run.status = p_status
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_STATE_TRANSITION_INVALID' USING ERRCODE = '22023';
  END IF;

  v_completed_at := CASE WHEN p_status IN ('completed','partial','failed','cancelled') THEN clock_timestamp() ELSE NULL END;

  UPDATE executive_visuals.workflow_runs
  SET status = p_status,
      error = p_error,
      updated_at = clock_timestamp(),
      completed_at = v_completed_at
  WHERE id = p_run_id AND job_id = p_job_id AND owner_id = v_job.owner_id;

  INSERT INTO executive_visuals.job_events(job_id, owner_id, event_type, event_data)
  VALUES (
    p_job_id, v_job.owner_id, 'workflow.run.status',
    jsonb_build_object('runId',p_run_id,'fromStatus',v_run.status,'toStatus',p_status)
      || CASE WHEN p_error IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('error',p_error) END
  );

  -- Finalize the queue job in the same transaction as the workflow run. This
  -- prevents a terminal run from remaining leased/processing indefinitely.
  IF p_status IN ('completed','partial','failed','cancelled') THEN
    UPDATE executive_visuals.jobs
    SET status = CASE p_status
          WHEN 'completed' THEN 'succeeded'
          WHEN 'partial' THEN 'partial'
          WHEN 'failed' THEN 'failed'
          ELSE 'cancelled'
        END,
        progress = CASE WHEN p_status = 'completed' THEN 100 ELSE progress END,
        output = jsonb_build_object('runId',p_run_id,'status',p_status),
        error = p_error,
        updated_at = clock_timestamp(),
        completed_at = clock_timestamp(),
        lease_owner = NULL,
        lease_expires_at = NULL,
        lease_heartbeat_at = NULL,
        lease_token = NULL
    WHERE id = p_job_id
      AND status = 'processing'
      AND lease_owner = p_worker_id
      AND lease_token = p_lease_token
      AND lease_expires_at > clock_timestamp();

    IF NOT FOUND THEN
      RAISE EXCEPTION 'WORKFLOW_STATE_LEASE_LOST_DURING_FINALIZE' USING ERRCODE = '40001';
    END IF;

    INSERT INTO executive_visuals.job_events(job_id, owner_id, event_type, event_data)
    VALUES (
      p_job_id, v_job.owner_id, 'job.finished',
      jsonb_build_object('status',p_status,'workflowRunId',p_run_id)
    );
  END IF;

  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.set_workflow_node_state_v1(
  p_job_id uuid,
  p_worker_id text,
  p_lease_token uuid,
  p_run_id uuid,
  p_node_id text,
  p_expected_status text,
  p_status text,
  p_attempt integer,
  p_input jsonb DEFAULT NULL,
  p_output jsonb DEFAULT NULL,
  p_error jsonb DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals
AS $function$
DECLARE
  v_job executive_visuals.jobs%ROWTYPE;
  v_run executive_visuals.workflow_runs%ROWTYPE;
  v_node executive_visuals.workflow_node_runs%ROWTYPE;
  v_completed_at timestamptz;
BEGIN
  IF p_job_id IS NULL OR p_lease_token IS NULL OR p_run_id IS NULL
    OR p_worker_id IS NULL OR char_length(btrim(p_worker_id)) NOT BETWEEN 1 AND 128
    OR p_node_id IS NULL OR char_length(btrim(p_node_id)) NOT BETWEEN 1 AND 256
    OR p_expected_status IS NULL OR p_expected_status NOT IN ('pending','running','completed','failed','blocked','awaiting_approval','skipped')
    OR p_status IS NULL OR p_status NOT IN ('pending','running','completed','failed','blocked','awaiting_approval','skipped')
    OR p_attempt IS NULL OR p_attempt NOT BETWEEN 0 AND 1000
    OR (p_input IS NOT NULL AND jsonb_typeof(p_input) <> 'object')
    OR (p_output IS NOT NULL AND jsonb_typeof(p_output) <> 'object')
    OR (p_error IS NOT NULL AND jsonb_typeof(p_error) <> 'object') THEN
    RAISE EXCEPTION 'WORKFLOW_NODE_STATE_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_job
  FROM executive_visuals.jobs
  WHERE id = p_job_id
    AND status = 'processing'
    AND lease_owner = p_worker_id
    AND lease_token = p_lease_token
    AND lease_expires_at > clock_timestamp()
  FOR UPDATE;

  IF NOT FOUND OR v_job.job_type <> 'workflow.execute'
    OR v_job.input->>'runId' IS DISTINCT FROM p_run_id::text THEN
    RETURN false;
  END IF;

  SELECT * INTO v_run
  FROM executive_visuals.workflow_runs
  WHERE id = p_run_id AND job_id = p_job_id AND owner_id = v_job.owner_id
  FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  -- A terminal run must never accept late node writes from an old executor.
  IF v_run.status NOT IN ('queued','running','blocked','awaiting_approval') THEN
    RETURN false;
  END IF;

  SELECT * INTO v_node
  FROM executive_visuals.workflow_node_runs
  WHERE run_id = p_run_id AND node_id = p_node_id
  FOR UPDATE;
  IF NOT FOUND OR v_node.status <> p_expected_status OR p_attempt < v_node.attempt THEN
    RETURN false;
  END IF;

  IF NOT (
    (p_expected_status = 'pending' AND p_status IN ('running','skipped','blocked','failed','awaiting_approval'))
    OR (p_expected_status = 'running' AND p_status IN ('completed','failed','blocked','awaiting_approval','skipped','running'))
    OR (p_expected_status = 'blocked' AND p_status IN ('running','failed','skipped'))
    OR (p_expected_status = 'awaiting_approval' AND p_status IN ('running','blocked','skipped'))
    OR (p_expected_status = 'failed' AND p_status IN ('running','failed'))
    OR p_expected_status = p_status
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_NODE_STATE_TRANSITION_INVALID' USING ERRCODE = '22023';
  END IF;

  v_completed_at := CASE WHEN p_status IN ('completed','failed','blocked','skipped') THEN clock_timestamp() ELSE NULL END;

  UPDATE executive_visuals.workflow_node_runs
  SET status = p_status,
      attempt = p_attempt,
      input = coalesce(p_input,input),
      output = p_output,
      error = p_error,
      started_at = CASE WHEN p_status = 'running' THEN coalesce(started_at,clock_timestamp()) ELSE started_at END,
      completed_at = v_completed_at
  WHERE run_id = p_run_id AND node_id = p_node_id AND status = p_expected_status;

  IF NOT FOUND THEN RETURN false; END IF;

  INSERT INTO executive_visuals.job_events(job_id, owner_id, event_type, event_data)
  VALUES (
    p_job_id, v_job.owner_id, 'workflow.node.status',
    jsonb_build_object(
      'runId',p_run_id,'nodeId',p_node_id,
      'fromStatus',p_expected_status,'toStatus',p_status,'attempt',p_attempt
    )
  );

  RETURN true;
END;
$function$;


-- Extend only a still-live workflow lease held by the exact worker and
-- per-attempt token. Heartbeats do not append noisy job events.
CREATE OR REPLACE FUNCTION executive_visuals.heartbeat_workflow_lease_v1(
  p_job_id uuid,
  p_worker_id text,
  p_lease_token uuid,
  p_run_id uuid,
  p_lease_seconds integer DEFAULT 120
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals
AS $function$
BEGIN
  IF p_job_id IS NULL OR p_lease_token IS NULL OR p_run_id IS NULL
    OR p_worker_id IS NULL OR char_length(btrim(p_worker_id)) NOT BETWEEN 1 AND 128
    OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 15 AND 600 THEN
    RAISE EXCEPTION 'WORKFLOW_STATE_LEASE_HEARTBEAT_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;

  UPDATE executive_visuals.jobs
  SET lease_expires_at = clock_timestamp() + make_interval(secs => p_lease_seconds),
      lease_heartbeat_at = clock_timestamp(),
      updated_at = clock_timestamp()
  WHERE id = p_job_id
    AND job_type = 'workflow.execute'
    AND status = 'processing'
    AND lease_owner = p_worker_id
    AND lease_token = p_lease_token
    AND lease_expires_at > clock_timestamp()
    AND input->>'runId' = p_run_id::text;

  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.set_workflow_run_state_v1(uuid,text,uuid,uuid,text,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION executive_visuals.set_workflow_node_state_v1(uuid,text,uuid,uuid,text,text,text,integer,jsonb,jsonb,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION executive_visuals.heartbeat_workflow_lease_v1(uuid,text,uuid,uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION executive_visuals.set_workflow_run_state_v1(uuid,text,uuid,uuid,text,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION executive_visuals.set_workflow_node_state_v1(uuid,text,uuid,uuid,text,text,text,integer,jsonb,jsonb,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION executive_visuals.heartbeat_workflow_lease_v1(uuid,text,uuid,uuid,integer) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
