BEGIN;

-- API-owned, idempotent workflow cancellation. A processing job receives a
-- cancellation request and remains lease-fenced until its worker acknowledges
-- it; queued and approval-paused jobs can be finalized atomically here.
CREATE TABLE executive_visuals.workflow_cancellation_requests (
  run_id uuid NOT NULL REFERENCES executive_visuals.workflow_runs(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL,
  project_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 8 AND 180),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (run_id,idempotency_key)
);
CREATE INDEX ev_workflow_cancellation_owner_created
  ON executive_visuals.workflow_cancellation_requests(owner_id,created_at DESC);

CREATE OR REPLACE FUNCTION executive_visuals.cancel_workflow_execution_v1(
  p_run_id uuid,
  p_owner_id uuid,
  p_project_id uuid,
  p_actor_id uuid,
  p_idempotency_key text
)
RETURNS TABLE(
  run_id uuid,
  job_id uuid,
  status text,
  cancellation_requested boolean,
  replayed boolean,
  reason text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
DECLARE
  v_run executive_visuals.workflow_runs%ROWTYPE;
  v_job executive_visuals.jobs%ROWTYPE;
  v_existing executive_visuals.workflow_cancellation_requests%ROWTYPE;
  v_inserted integer;
  v_replayed boolean := false;
  v_error jsonb;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF p_run_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL OR p_actor_id IS NULL
    OR p_idempotency_key IS NULL OR char_length(p_idempotency_key) NOT BETWEEN 8 AND 180
    OR p_idempotency_key !~ '^[A-Za-z0-9._:-]+$' THEN
    RAISE EXCEPTION 'WORKFLOW_CANCELLATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;

  -- Match the worker transition RPC lock order (job, then run, then nodes)
  -- to avoid a cancellation/worker deadlock at a state-transition boundary.
  SELECT * INTO v_run
  FROM executive_visuals.workflow_runs
  WHERE id=p_run_id AND owner_id=p_owner_id AND project_id=p_project_id;
  IF NOT FOUND THEN
    RETURN QUERY SELECT p_run_id,NULL::uuid,'not_found'::text,false,false,'not_found'::text;
    RETURN;
  END IF;

  SELECT * INTO v_job
  FROM executive_visuals.jobs
  WHERE id=v_run.job_id AND owner_id=p_owner_id AND project_id=p_project_id
    AND job_type='workflow.execute'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'WORKFLOW_CANCELLATION_JOB_MISMATCH' USING ERRCODE='23514';
  END IF;

  SELECT * INTO v_run
  FROM executive_visuals.workflow_runs
  WHERE id=p_run_id AND owner_id=p_owner_id AND project_id=p_project_id AND job_id=v_job.id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'WORKFLOW_CANCELLATION_RUN_MISMATCH' USING ERRCODE='23514';
  END IF;

  INSERT INTO executive_visuals.workflow_cancellation_requests(
    run_id,owner_id,project_id,actor_id,idempotency_key
  ) VALUES (p_run_id,p_owner_id,p_project_id,p_actor_id,p_idempotency_key)
  ON CONFLICT(run_id,idempotency_key) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  v_replayed := (v_inserted=0);

  IF v_replayed THEN
    SELECT * INTO v_existing
    FROM executive_visuals.workflow_cancellation_requests
    WHERE run_id=p_run_id AND idempotency_key=p_idempotency_key;
    IF NOT FOUND OR v_existing.owner_id<>p_owner_id OR v_existing.project_id<>p_project_id
      OR v_existing.actor_id<>p_actor_id THEN
      RAISE EXCEPTION 'WORKFLOW_CANCELLATION_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
    END IF;
  END IF;

  IF v_run.status='cancelled' AND v_job.status='cancelled' THEN
    RETURN QUERY SELECT p_run_id,v_job.id,'cancelled'::text,false,v_replayed,'already_cancelled'::text;
    RETURN;
  END IF;

  IF v_run.status IN ('completed','partial','failed','blocked')
    OR v_job.status IN ('succeeded','partial','failed') THEN
    RETURN QUERY SELECT p_run_id,v_job.id,v_run.status,false,v_replayed,'terminal_run'::text;
    RETURN;
  END IF;

  v_error := jsonb_build_object(
    'code','WORKFLOW_CANCELLED',
    'message','Workflow execution was cancelled by an authorized project member.',
    'actorId',p_actor_id
  );

  IF v_job.status='processing' AND v_run.status IN ('queued','running') THEN
    UPDATE executive_visuals.jobs
    SET cancel_requested_at=coalesce(cancel_requested_at,v_now),updated_at=v_now
    WHERE id=v_job.id AND status='processing';
    UPDATE executive_visuals.workflow_runs
    SET error=jsonb_build_object(
      'code','WORKFLOW_CANCELLATION_REQUESTED',
      'message','Cancellation was requested; the active worker must acknowledge its lease-fenced stop.',
      'actorId',p_actor_id
    ),updated_at=v_now
    WHERE id=p_run_id AND status IN ('queued','running');
    UPDATE executive_visuals.workflow_node_runs
    SET status='skipped',error=v_error,completed_at=v_now
    WHERE run_id=p_run_id AND status IN ('pending','awaiting_approval');
    IF NOT v_replayed AND v_job.cancel_requested_at IS NULL THEN
      INSERT INTO executive_visuals.job_events(job_id,owner_id,event_type,event_data)
      VALUES(v_job.id,p_owner_id,'workflow.cancellation.requested',
        jsonb_build_object('runId',p_run_id,'actorId',p_actor_id));
    END IF;
    RETURN QUERY SELECT p_run_id,v_job.id,'cancellation_requested'::text,true,v_replayed,'cancellation_requested'::text;
    RETURN;
  END IF;

  IF (v_job.status='queued' AND v_run.status='queued')
    OR (v_job.status='blocked' AND v_run.status='awaiting_approval') THEN
    UPDATE executive_visuals.jobs
    SET status='cancelled',cancel_requested_at=coalesce(cancel_requested_at,v_now),
      error=v_error,completed_at=v_now,updated_at=v_now,available_at=NULL,
      lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,lease_heartbeat_at=NULL
    WHERE id=v_job.id AND status=v_job.status;
    IF NOT FOUND THEN RAISE EXCEPTION 'WORKFLOW_CANCELLATION_RACE' USING ERRCODE='40001'; END IF;

    UPDATE executive_visuals.workflow_runs
    SET status='cancelled',error=v_error,updated_at=v_now,completed_at=v_now
    WHERE id=p_run_id AND status=v_run.status;
    IF NOT FOUND THEN RAISE EXCEPTION 'WORKFLOW_CANCELLATION_RUN_RACE' USING ERRCODE='40001'; END IF;

    UPDATE executive_visuals.workflow_node_runs
    SET status='skipped',error=v_error,completed_at=v_now
    WHERE run_id=p_run_id AND status IN ('pending','awaiting_approval');

    INSERT INTO executive_visuals.job_events(job_id,owner_id,event_type,event_data)
    VALUES(v_job.id,p_owner_id,'workflow.cancelled',
      jsonb_build_object('runId',p_run_id,'actorId',p_actor_id,'previousStatus',v_run.status));
    INSERT INTO executive_visuals.job_events(job_id,owner_id,event_type,event_data)
    VALUES(v_job.id,p_owner_id,'job.finished',jsonb_build_object('status','cancelled','workflowRunId',p_run_id));
    RETURN QUERY SELECT p_run_id,v_job.id,'cancelled'::text,false,v_replayed,'cancelled_before_execution'::text;
    RETURN;
  END IF;

  RETURN QUERY SELECT p_run_id,v_job.id,v_run.status,false,v_replayed,'state_conflict'::text;
END;
$function$;

REVOKE ALL ON TABLE executive_visuals.workflow_cancellation_requests FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.cancel_workflow_execution_v1(uuid,uuid,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION executive_visuals.cancel_workflow_execution_v1(uuid,uuid,uuid,uuid,text) TO executive_visuals_api_login;

COMMIT;
