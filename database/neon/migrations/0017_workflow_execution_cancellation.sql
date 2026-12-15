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
  SELECT wr.* INTO v_run
  FROM executive_visuals.workflow_runs AS wr
  WHERE wr.id=p_run_id AND wr.owner_id=p_owner_id AND wr.project_id=p_project_id;
  IF NOT FOUND THEN
    RETURN QUERY SELECT p_run_id,NULL::uuid,'not_found'::text,false,false,'not_found'::text;
    RETURN;
  END IF;

  SELECT j.* INTO v_job
  FROM executive_visuals.jobs AS j
  WHERE j.id=v_run.job_id AND j.owner_id=p_owner_id AND j.project_id=p_project_id
    AND j.job_type='workflow.execute'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'WORKFLOW_CANCELLATION_JOB_MISMATCH' USING ERRCODE='23514';
  END IF;

  SELECT wr.* INTO v_run
  FROM executive_visuals.workflow_runs AS wr
  WHERE wr.id=p_run_id AND wr.owner_id=p_owner_id AND wr.project_id=p_project_id AND wr.job_id=v_job.id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'WORKFLOW_CANCELLATION_RUN_MISMATCH' USING ERRCODE='23514';
  END IF;

  INSERT INTO executive_visuals.workflow_cancellation_requests(
    run_id,owner_id,project_id,actor_id,idempotency_key
  ) VALUES (p_run_id,p_owner_id,p_project_id,p_actor_id,p_idempotency_key)
  ON CONFLICT ON CONSTRAINT workflow_cancellation_requests_pkey DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  v_replayed := (v_inserted=0);

  IF v_replayed THEN
    SELECT wcr.* INTO v_existing
    FROM executive_visuals.workflow_cancellation_requests AS wcr
    WHERE wcr.run_id=p_run_id AND wcr.idempotency_key=p_idempotency_key;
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
    UPDATE executive_visuals.jobs AS j
    SET cancel_requested_at=coalesce(j.cancel_requested_at,v_now),updated_at=v_now
    WHERE j.id=v_job.id AND j.status='processing';
    UPDATE executive_visuals.workflow_runs AS wr
    SET error=jsonb_build_object(
      'code','WORKFLOW_CANCELLATION_REQUESTED',
      'message','Cancellation was requested; the active worker must acknowledge its lease-fenced stop.',
      'actorId',p_actor_id
    ),updated_at=v_now
    WHERE wr.id=p_run_id AND wr.status IN ('queued','running');
    UPDATE executive_visuals.workflow_node_runs AS wnr
    SET status='skipped',error=v_error,completed_at=v_now
    WHERE wnr.run_id=p_run_id AND wnr.status IN ('pending','awaiting_approval');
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
    UPDATE executive_visuals.jobs AS j
    SET status='cancelled',cancel_requested_at=coalesce(j.cancel_requested_at,v_now),
      error=v_error,completed_at=v_now,updated_at=v_now,available_at=NULL,
      lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,lease_heartbeat_at=NULL
    WHERE j.id=v_job.id AND j.status=v_job.status;
    IF NOT FOUND THEN RAISE EXCEPTION 'WORKFLOW_CANCELLATION_RACE' USING ERRCODE='40001'; END IF;

    UPDATE executive_visuals.workflow_runs AS wr
    SET status='cancelled',error=v_error,updated_at=v_now,completed_at=v_now
    WHERE wr.id=p_run_id AND wr.status=v_run.status;
    IF NOT FOUND THEN RAISE EXCEPTION 'WORKFLOW_CANCELLATION_RUN_RACE' USING ERRCODE='40001'; END IF;

    UPDATE executive_visuals.workflow_node_runs AS wnr
    SET status='skipped',error=v_error,completed_at=v_now
    WHERE wnr.run_id=p_run_id AND wnr.status IN ('pending','awaiting_approval');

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

-- Close worker/API races after a cancellation request. These replacement RPCs keep
-- the original job -> run -> node lock order and existing role grants.
CREATE OR REPLACE FUNCTION executive_visuals.set_workflow_run_state_v1(
  p_job_id uuid,p_worker_id text,p_lease_token uuid,p_run_id uuid,p_status text,p_error jsonb DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
DECLARE v_job executive_visuals.jobs%ROWTYPE; v_run executive_visuals.workflow_runs%ROWTYPE;
  v_job_status text; v_finished timestamptz;
BEGIN
  IF p_job_id IS NULL OR p_lease_token IS NULL OR p_run_id IS NULL
    OR p_worker_id IS NULL OR char_length(btrim(p_worker_id)) NOT BETWEEN 1 AND 128
    OR p_status IS NULL OR p_status NOT IN ('running','awaiting_approval','completed','partial','failed','blocked','cancelled')
    OR (p_error IS NOT NULL AND jsonb_typeof(p_error)<>'object') THEN
    RAISE EXCEPTION 'WORKFLOW_STATE_INPUT_INVALID' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_job FROM executive_visuals.jobs
  WHERE id=p_job_id AND status='processing' AND lease_owner=p_worker_id
    AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp()
  FOR UPDATE;
  IF NOT FOUND OR v_job.job_type<>'workflow.execute'
    OR v_job.input->>'runId' IS DISTINCT FROM p_run_id::text THEN RETURN false; END IF;
  -- Once cancellation is requested, only the lease holder may finalize it.
  IF v_job.cancel_requested_at IS NOT NULL AND p_status<>'cancelled' THEN RETURN false; END IF;
  SELECT * INTO v_run FROM executive_visuals.workflow_runs
  WHERE id=p_run_id AND job_id=p_job_id AND owner_id=v_job.owner_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT (
    (v_run.status='queued' AND p_status IN ('running','blocked','failed','cancelled'))
    OR (v_run.status='running' AND p_status IN ('awaiting_approval','completed','partial','failed','blocked','cancelled'))
    OR (v_run.status='blocked' AND p_status IN ('running','awaiting_approval','failed','cancelled'))
    OR (v_run.status='awaiting_approval' AND p_status IN ('running','blocked','failed','cancelled'))
    OR (v_run.status='partial' AND p_status IN ('running','failed','cancelled'))
    OR (v_run.status='failed' AND p_status IN ('running','cancelled'))
    OR v_run.status=p_status
  ) THEN RAISE EXCEPTION 'WORKFLOW_STATE_TRANSITION_INVALID' USING ERRCODE='22023'; END IF;

  UPDATE executive_visuals.workflow_runs SET status=p_status,error=p_error,updated_at=clock_timestamp(),
    completed_at=CASE WHEN p_status IN ('completed','partial','failed','blocked','cancelled') THEN clock_timestamp() ELSE NULL END
  WHERE id=p_run_id AND job_id=p_job_id;
  INSERT INTO executive_visuals.job_events(job_id,owner_id,event_type,event_data)
  VALUES(p_job_id,v_job.owner_id,'workflow.run.status',
    jsonb_build_object('runId',p_run_id,'fromStatus',v_run.status,'toStatus',p_status)
    || CASE WHEN p_error IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('error',p_error) END);

  IF p_status IN ('completed','partial','failed','blocked','cancelled','awaiting_approval') THEN
    v_job_status:=CASE p_status WHEN 'completed' THEN 'succeeded' WHEN 'partial' THEN 'partial'
      WHEN 'failed' THEN 'failed' WHEN 'blocked' THEN 'blocked' WHEN 'awaiting_approval' THEN 'blocked' ELSE 'cancelled' END;
    v_finished:=clock_timestamp();
    UPDATE executive_visuals.jobs SET status=v_job_status,
      progress=CASE WHEN p_status='completed' THEN 100 ELSE progress END,
      output=jsonb_build_object('runId',p_run_id,'status',p_status),error=p_error,
      updated_at=v_finished,completed_at=v_finished,lease_owner=NULL,lease_token=NULL,
      lease_expires_at=NULL,lease_heartbeat_at=NULL
    WHERE id=p_job_id AND status='processing' AND lease_owner=p_worker_id
      AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp();
    IF NOT FOUND THEN RAISE EXCEPTION 'WORKFLOW_STATE_LEASE_LOST_DURING_FINALIZE' USING ERRCODE='40001'; END IF;
    INSERT INTO executive_visuals.job_events(job_id,owner_id,event_type,event_data)
    VALUES(p_job_id,v_job.owner_id,'job.finished',jsonb_build_object('status',v_job_status,'workflowRunId',p_run_id));
  END IF;
  RETURN true;
END;
$function$;


CREATE OR REPLACE FUNCTION executive_visuals.set_workflow_node_state_v1(
  p_job_id uuid,p_worker_id text,p_lease_token uuid,p_run_id uuid,p_node_id text,
  p_expected_status text,p_status text,p_attempt integer,
  p_input jsonb DEFAULT NULL,p_output jsonb DEFAULT NULL,p_error jsonb DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
DECLARE v_job executive_visuals.jobs%ROWTYPE; v_run executive_visuals.workflow_runs%ROWTYPE;
  v_node executive_visuals.workflow_node_runs%ROWTYPE;
BEGIN
  IF p_job_id IS NULL OR p_lease_token IS NULL OR p_run_id IS NULL
    OR p_worker_id IS NULL OR char_length(btrim(p_worker_id)) NOT BETWEEN 1 AND 128
    OR p_node_id IS NULL OR char_length(btrim(p_node_id)) NOT BETWEEN 1 AND 256
    OR p_expected_status IS NULL OR p_expected_status NOT IN ('pending','running','completed','failed','blocked','awaiting_approval','skipped')
    OR p_status IS NULL OR p_status NOT IN ('pending','running','completed','failed','blocked','awaiting_approval','skipped')
    OR p_attempt IS NULL OR p_attempt NOT BETWEEN 0 AND 1000
    OR (p_input IS NOT NULL AND jsonb_typeof(p_input)<>'object')
    OR (p_output IS NOT NULL AND jsonb_typeof(p_output)<>'object')
    OR (p_error IS NOT NULL AND jsonb_typeof(p_error)<>'object') THEN
    RAISE EXCEPTION 'WORKFLOW_NODE_STATE_INPUT_INVALID' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_job FROM executive_visuals.jobs
  WHERE id=p_job_id AND status='processing' AND lease_owner=p_worker_id
    AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp()
  FOR UPDATE;
  IF NOT FOUND OR v_job.job_type<>'workflow.execute'
    OR v_job.input->>'runId' IS DISTINCT FROM p_run_id::text THEN RETURN false; END IF;
  -- After cancellation, permit only the active node's completed/skipped checkpoint.
  -- Pending nodes cannot start and failed/approval transitions cannot outrun cancellation.
  IF v_job.cancel_requested_at IS NOT NULL
    AND NOT (p_expected_status='running' AND p_status IN ('completed','skipped')) THEN RETURN false; END IF;
  SELECT * INTO v_run FROM executive_visuals.workflow_runs
  WHERE id=p_run_id AND job_id=p_job_id AND owner_id=v_job.owner_id
    AND status IN ('queued','running','blocked','awaiting_approval') FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO v_node FROM executive_visuals.workflow_node_runs
  WHERE run_id=p_run_id AND node_id=p_node_id FOR UPDATE;
  IF NOT FOUND OR v_node.status<>p_expected_status OR p_attempt<v_node.attempt THEN RETURN false; END IF;
  IF NOT (
    (p_expected_status='pending' AND p_status IN ('running','skipped','blocked','failed','awaiting_approval'))
    OR (p_expected_status='running' AND p_status IN ('completed','failed','blocked','awaiting_approval','skipped','running'))
    OR (p_expected_status='blocked' AND p_status IN ('running','failed','skipped'))
    OR (p_expected_status='awaiting_approval' AND p_status IN ('running','blocked','skipped'))
    OR (p_expected_status='failed' AND p_status IN ('running','failed'))
    OR p_expected_status=p_status
  ) THEN RAISE EXCEPTION 'WORKFLOW_NODE_STATE_TRANSITION_INVALID' USING ERRCODE='22023'; END IF;
  UPDATE executive_visuals.workflow_node_runs SET status=p_status,attempt=p_attempt,
    input=coalesce(p_input,input),output=p_output,error=p_error,
    started_at=CASE WHEN p_status='running' THEN coalesce(started_at,clock_timestamp()) ELSE started_at END,
    completed_at=CASE WHEN p_status IN ('completed','failed','blocked','skipped') THEN clock_timestamp() ELSE NULL END
  WHERE run_id=p_run_id AND node_id=p_node_id AND status=p_expected_status;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO executive_visuals.job_events(job_id,owner_id,event_type,event_data)
  VALUES(p_job_id,v_job.owner_id,'workflow.node.status',
    jsonb_build_object('runId',p_run_id,'nodeId',p_node_id,'fromStatus',p_expected_status,'toStatus',p_status,'attempt',p_attempt));
  RETURN true;
END;
$function$;


REVOKE ALL ON TABLE executive_visuals.workflow_cancellation_requests FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.cancel_workflow_execution_v1(uuid,uuid,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION executive_visuals.cancel_workflow_execution_v1(uuid,uuid,uuid,uuid,text) TO executive_visuals_api_login;

COMMIT;
