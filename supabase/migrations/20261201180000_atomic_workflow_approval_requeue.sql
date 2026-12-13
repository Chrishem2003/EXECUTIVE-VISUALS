BEGIN;

-- A human approval is a durable authorization checkpoint. Approval completes
-- the waiting node and atomically returns the workflow's queue job to queued,
-- invalidating any worker that still holds the previous lease.
CREATE OR REPLACE FUNCTION executive_visuals.approve_workflow_node_v1(
  p_run_id uuid,
  p_node_id text,
  p_actor_id uuid,
  p_request_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals
AS $function$
DECLARE
  v_run executive_visuals.workflow_runs%ROWTYPE;
  v_job executive_visuals.jobs%ROWTYPE;
  v_node executive_visuals.workflow_node_runs%ROWTYPE;
  v_existing_run_id text;
  v_existing_node_id text;
  v_now timestamptz := clock_timestamp();
  v_receipt jsonb;
BEGIN
  IF p_run_id IS NULL OR p_actor_id IS NULL OR p_request_id IS NULL
    OR p_node_id IS NULL OR char_length(btrim(p_node_id)) NOT BETWEEN 1 AND 256 THEN
    RAISE EXCEPTION 'WORKFLOW_APPROVAL_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;

  -- Serialize retries for one actor/request pair before checking the event log.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_actor_id::text || ':' || p_request_id::text, 0));

  SELECT event_data->>'runId', event_data->>'nodeId'
  INTO v_existing_run_id, v_existing_node_id
  FROM executive_visuals.job_events
  WHERE event_type = 'workflow.run.approved'
    AND event_data->>'actorId' = p_actor_id::text
    AND event_data->>'requestId' = p_request_id::text
  ORDER BY id
  LIMIT 1;

  IF FOUND THEN
    IF v_existing_run_id IS DISTINCT FROM p_run_id::text
      OR v_existing_node_id IS DISTINCT FROM p_node_id THEN
      RAISE EXCEPTION 'WORKFLOW_APPROVAL_IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505';
    END IF;
    RETURN true;
  END IF;

  SELECT * INTO v_run
  FROM executive_visuals.workflow_runs
  WHERE id = p_run_id
  FOR UPDATE;

  IF NOT FOUND THEN RETURN false; END IF;

  SELECT * INTO v_job
  FROM executive_visuals.jobs
  WHERE id = v_run.job_id
    AND job_type = 'workflow.execute'
  FOR UPDATE;

  IF NOT FOUND OR v_job.owner_id IS DISTINCT FROM v_run.owner_id
    OR v_job.project_id IS DISTINCT FROM v_run.project_id THEN
    RETURN false;
  END IF;

  SELECT * INTO v_node
  FROM executive_visuals.workflow_node_runs
  WHERE run_id = p_run_id AND node_id = p_node_id
  FOR UPDATE;

  IF NOT FOUND THEN RETURN false; END IF;

  IF v_run.status <> 'awaiting_approval'
    OR v_node.status <> 'awaiting_approval'
    OR v_job.status NOT IN ('processing','blocked') THEN
    RETURN false;
  END IF;

  IF v_run.project_id IS NULL THEN
    IF v_run.owner_id IS DISTINCT FROM p_actor_id THEN
      RAISE EXCEPTION 'WORKFLOW_APPROVAL_ACCESS_DENIED' USING ERRCODE = '42501';
    END IF;
  ELSIF NOT EXISTS (
    SELECT 1
    FROM executive_visuals.projects p
    WHERE p.id = v_run.project_id
      AND p.archived_at IS NULL
      AND (
        p.owner_id = p_actor_id
        OR EXISTS (
          SELECT 1
          FROM executive_visuals.project_members pm
          WHERE pm.project_id = p.id
            AND pm.member_id = p_actor_id
            AND pm.role = 'editor'
        )
      )
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_APPROVAL_ACCESS_DENIED' USING ERRCODE = '42501';
  END IF;

  v_receipt := jsonb_build_object(
    'approved', true,
    'actorId', p_actor_id,
    'requestId', p_request_id,
    'approvedAt', v_now
  );

  UPDATE executive_visuals.workflow_node_runs
  SET status = 'completed',
      output = v_receipt,
      error = NULL,
      completed_at = v_now
  WHERE run_id = p_run_id
    AND node_id = p_node_id
    AND status = 'awaiting_approval';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'WORKFLOW_APPROVAL_NODE_RACE' USING ERRCODE = '40001';
  END IF;

  UPDATE executive_visuals.workflow_runs
  SET status = 'queued',
      error = NULL,
      updated_at = v_now,
      completed_at = NULL
  WHERE id = p_run_id
    AND status = 'awaiting_approval';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'WORKFLOW_APPROVAL_RUN_RACE' USING ERRCODE = '40001';
  END IF;

  UPDATE executive_visuals.jobs
  SET status = 'queued',
      error = NULL,
      updated_at = v_now,
      completed_at = NULL,
      lease_owner = NULL,
      lease_token = NULL,
      lease_expires_at = NULL,
      lease_heartbeat_at = NULL
  WHERE id = v_job.id
    AND status IN ('processing','blocked');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'WORKFLOW_APPROVAL_JOB_RACE' USING ERRCODE = '40001';
  END IF;

  INSERT INTO executive_visuals.job_events(job_id, owner_id, event_type, event_data)
  VALUES
    (v_job.id, v_job.owner_id, 'workflow.run.approved',
      jsonb_build_object('runId',p_run_id,'nodeId',p_node_id,'actorId',p_actor_id,'requestId',p_request_id,'receipt',v_receipt)),
    (v_job.id, v_job.owner_id, 'job.requeued',
      jsonb_build_object('runId',p_run_id,'reason','human_approval','actorId',p_actor_id,'requestId',p_request_id));

  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.approve_workflow_node_v1(uuid,text,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION executive_visuals.approve_workflow_node_v1(uuid,text,uuid,uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
