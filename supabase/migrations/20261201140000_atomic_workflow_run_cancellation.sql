BEGIN;

-- Cancellation is an owner/editor operation, not a worker transition. It
-- invalidates the active lease and terminalizes run, nodes, and queue job in
-- one transaction so a stale worker cannot publish a late result.
CREATE OR REPLACE FUNCTION executive_visuals.cancel_workflow_run_v1(
  p_run_id uuid,
  p_actor_id uuid,
  p_request_id uuid,
  p_reason jsonb DEFAULT '{}'::jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals
AS $function$
DECLARE
  v_run executive_visuals.workflow_runs%ROWTYPE;
  v_job executive_visuals.jobs%ROWTYPE;
  v_existing_run_id text;
  v_now timestamptz := clock_timestamp();
  v_reason jsonb;
BEGIN
  IF p_run_id IS NULL OR p_actor_id IS NULL OR p_request_id IS NULL
    OR p_reason IS NULL OR jsonb_typeof(p_reason) <> 'object'
    OR pg_column_size(p_reason) > 4096 THEN
    RAISE EXCEPTION 'WORKFLOW_CANCEL_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;

  -- Serialize the same actor/request pair so concurrent retries replay the
  -- original result instead of creating duplicate cancellation events.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_actor_id::text || ':' || p_request_id::text, 0));

  SELECT event_data->>'runId'
  INTO v_existing_run_id
  FROM executive_visuals.job_events
  WHERE event_type = 'workflow.run.cancelled'
    AND event_data->>'actorId' = p_actor_id::text
    AND event_data->>'requestId' = p_request_id::text
  ORDER BY id
  LIMIT 1;

  IF FOUND THEN
    IF v_existing_run_id IS DISTINCT FROM p_run_id::text THEN
      RAISE EXCEPTION 'WORKFLOW_CANCEL_IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505';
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

  IF NOT FOUND OR v_job.owner_id IS DISTINCT FROM v_run.owner_id THEN
    RETURN false;
  END IF;

  IF v_run.status IN ('completed','partial','failed','cancelled')
    OR v_job.status NOT IN ('queued','processing','blocked') THEN
    RETURN false;
  END IF;

  IF v_run.project_id IS NULL THEN
    IF v_run.owner_id IS DISTINCT FROM p_actor_id THEN
      RAISE EXCEPTION 'WORKFLOW_CANCEL_ACCESS_DENIED' USING ERRCODE = '42501';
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
    RAISE EXCEPTION 'WORKFLOW_CANCEL_ACCESS_DENIED' USING ERRCODE = '42501';
  END IF;

  v_reason := jsonb_build_object(
    'code', 'WORKFLOW_CANCELLED',
    'message', coalesce(nullif(btrim(p_reason->>'message'), ''), 'Workflow cancelled by an authorized workspace member.')
  );

  UPDATE executive_visuals.workflow_node_runs
  SET status = 'skipped',
      error = v_reason,
      completed_at = v_now
  WHERE run_id = p_run_id
    AND status IN ('pending','running','blocked','awaiting_approval');

  UPDATE executive_visuals.workflow_runs
  SET status = 'cancelled',
      error = v_reason,
      updated_at = v_now,
      completed_at = v_now
  WHERE id = p_run_id
    AND status NOT IN ('completed','partial','failed','cancelled');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'WORKFLOW_CANCEL_CONCURRENT_STATE' USING ERRCODE = '40001';
  END IF;

  UPDATE executive_visuals.jobs
  SET status = 'cancelled',
      error = v_reason,
      updated_at = v_now,
      completed_at = v_now,
      lease_owner = NULL,
      lease_token = NULL,
      lease_expires_at = NULL,
      lease_heartbeat_at = NULL
  WHERE id = v_job.id
    AND status IN ('queued','processing','blocked');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'WORKFLOW_CANCEL_CONCURRENT_JOB' USING ERRCODE = '40001';
  END IF;

  INSERT INTO executive_visuals.job_events(job_id, owner_id, event_type, event_data)
  VALUES
    (v_job.id, v_job.owner_id, 'workflow.run.cancelled',
      jsonb_build_object('runId',p_run_id,'requestId',p_request_id,'actorId',p_actor_id,'reason',v_reason)),
    (v_job.id, v_job.owner_id, 'job.cancelled',
      jsonb_build_object('runId',p_run_id,'requestId',p_request_id,'actorId',p_actor_id));

  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.cancel_workflow_run_v1(uuid,uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION executive_visuals.cancel_workflow_run_v1(uuid,uuid,uuid,jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
