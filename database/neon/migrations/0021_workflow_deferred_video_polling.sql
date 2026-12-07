-- Allow a leased workflow worker to return a still-running run to the queue
-- while retaining its durable node submission checkpoint for the next attempt.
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
    OR p_status IS NULL OR p_status NOT IN ('queued','running','awaiting_approval','completed','partial','failed','blocked','cancelled')
    OR (p_error IS NOT NULL AND jsonb_typeof(p_error)<>'object') THEN
    RAISE EXCEPTION 'WORKFLOW_STATE_INPUT_INVALID' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_job FROM executive_visuals.jobs
  WHERE id=p_job_id AND status='processing' AND lease_owner=p_worker_id
    AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp()
  FOR UPDATE;
  IF NOT FOUND OR v_job.job_type<>'workflow.execute'
    OR v_job.input->>'runId' IS DISTINCT FROM p_run_id::text THEN RETURN false; END IF;
  IF v_job.cancel_requested_at IS NOT NULL AND p_status NOT IN ('cancelled','running','queued','blocked') THEN RETURN false; END IF;
  IF p_status IN ('completed','partial','failed','cancelled')
    AND EXISTS (SELECT 1 FROM executive_visuals.workflow_financial_quotes q
      WHERE q.run_id=p_run_id AND q.state='reserved') THEN
    RAISE EXCEPTION 'WORKFLOW_FINANCIAL_FINALIZATION_REQUIRED' USING ERRCODE='23514';
  END IF;
  SELECT * INTO v_run FROM executive_visuals.workflow_runs
  WHERE id=p_run_id AND job_id=p_job_id AND owner_id=v_job.owner_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT (
    (v_run.status='queued' AND p_status IN ('running','blocked','failed','cancelled'))
    OR (v_run.status='running' AND p_status IN ('queued','awaiting_approval','completed','partial','failed','blocked','cancelled'))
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

REVOKE ALL ON FUNCTION executive_visuals.set_workflow_run_state_v1(uuid,text,uuid,uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION executive_visuals.set_workflow_run_state_v1(uuid,text,uuid,uuid,text,jsonb) TO executive_visuals_worker_login;
