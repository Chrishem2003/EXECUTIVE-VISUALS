-- Durable, idempotent workflow cancellation for the isolated Neon execution store.
-- Source-controlled migration only. Do not apply to the connected staging branch
-- until issue #953's owner-approved cutover and recovery hold is lifted.
BEGIN;

ALTER TABLE executive_visuals.workflow_runs
  ADD COLUMN cancel_key text,
  ADD COLUMN cancel_requested_by uuid,
  ADD COLUMN cancel_reason text,
  ADD CONSTRAINT ev_workflow_runs_cancel_key_check
    CHECK (cancel_key IS NULL OR char_length(btrim(cancel_key)) BETWEEN 8 AND 180),
  ADD CONSTRAINT ev_workflow_runs_cancel_reason_check
    CHECK (cancel_reason IS NULL OR char_length(cancel_reason) <= 500),
  ADD CONSTRAINT ev_workflow_runs_cancel_identity_check
    CHECK ((cancel_key IS NULL AND cancel_requested_by IS NULL AND cancel_reason IS NULL)
      OR (cancel_key IS NOT NULL AND cancel_requested_by IS NOT NULL));

CREATE INDEX ev_workflow_runs_cancel_requested
  ON executive_visuals.workflow_runs(updated_at DESC)
  WHERE cancel_key IS NOT NULL;

-- Project-scoped reads let authorized collaborators inspect runs without pretending
-- that the requesting actor is the original run owner. The application checks
-- Supabase project membership before calling these API-only functions.
CREATE OR REPLACE FUNCTION executive_visuals.get_workflow_execution_identity_v1(p_run_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
  SELECT jsonb_build_object('ownerId', owner_id, 'projectId', project_id, 'status', status)
  FROM executive_visuals.workflow_runs
  WHERE id = p_run_id AND project_id IS NOT NULL
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.list_workflow_executions_for_project_v1(
  p_workflow_id uuid,
  p_project_id uuid
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', run.id, 'workflowId', run.workflow_id, 'ownerId', run.owner_id,
      'projectId', run.project_id, 'revision', run.revision,
      'snapshotHash', run.snapshot_hash, 'status', run.status, 'jobId', run.job_id,
      'error', run.error, 'createdAt', run.created_at, 'updatedAt', run.updated_at,
      'completedAt', run.completed_at, 'snapshot', run.snapshot
    ) ORDER BY run.created_at DESC
  ), '[]'::jsonb)
  FROM (
    SELECT id, workflow_id, owner_id, project_id, revision, snapshot_hash, status,
      job_id, error, created_at, updated_at, completed_at, snapshot
    FROM executive_visuals.workflow_runs
    WHERE workflow_id = p_workflow_id AND project_id = p_project_id
    ORDER BY created_at DESC
    LIMIT 50
  ) AS run
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.cancel_workflow_execution_v1(
  p_run_id uuid,
  p_owner_id uuid,
  p_project_id uuid,
  p_actor_id uuid,
  p_cancel_key text,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
DECLARE
  v_job_id uuid;
  v_job executive_visuals.jobs%ROWTYPE;
  v_run executive_visuals.workflow_runs%ROWTYPE;
  v_now timestamptz := clock_timestamp();
  v_error jsonb;
  v_running_error jsonb;
  v_status text;
BEGIN
  IF p_run_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL OR p_actor_id IS NULL
    OR p_cancel_key IS NULL OR char_length(btrim(p_cancel_key)) NOT BETWEEN 8 AND 180
    OR (p_reason IS NOT NULL AND p_reason NOT IN ('user_requested','operator_requested','cost_limit','project_archived')) THEN
    RAISE EXCEPTION 'WORKFLOW_CANCELLATION_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;

  -- Lock order is job then run, matching worker lease/state transactions.
  SELECT job_id INTO v_job_id
  FROM executive_visuals.workflow_runs
  WHERE id = p_run_id AND owner_id = p_owner_id AND project_id = p_project_id;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT * INTO v_job
  FROM executive_visuals.jobs
  WHERE id = v_job_id AND owner_id = p_owner_id
  FOR UPDATE;
  IF NOT FOUND OR v_job.job_type <> 'workflow.execute' THEN RETURN NULL; END IF;

  SELECT * INTO v_run
  FROM executive_visuals.workflow_runs
  WHERE id = p_run_id AND job_id = v_job_id AND owner_id = p_owner_id AND project_id = p_project_id
  FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF v_run.cancel_key IS NOT NULL THEN
    IF v_run.cancel_key <> p_cancel_key THEN
      RAISE EXCEPTION 'WORKFLOW_CANCEL_IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505';
    END IF;
    v_status := CASE
      WHEN v_run.status = 'cancelled' OR v_job.status = 'cancelled' THEN 'cancelled'
      WHEN v_job.status = 'processing' AND v_job.cancel_requested_at IS NOT NULL THEN 'cancellation_requested'
      ELSE 'terminal'
    END;
    RETURN jsonb_build_object(
      'status', v_status, 'jobId', v_job.id, 'runStatus', v_run.status,
      'jobStatus', v_job.status, 'cancelRequested', v_job.cancel_requested_at IS NOT NULL,
      'replayed', true
    );
  END IF;

  IF v_run.status IN ('completed','partial','failed','cancelled')
    OR v_job.status IN ('succeeded','partial','failed','cancelled') THEN
    RETURN jsonb_build_object(
      'status', 'terminal', 'jobId', v_job.id, 'runStatus', v_run.status,
      'jobStatus', v_job.status, 'cancelRequested', v_job.cancel_requested_at IS NOT NULL,
      'replayed', true
    );
  END IF;

  v_error := jsonb_build_object(
    'code', 'WORKFLOW_CANCELLED',
    'message', 'Workflow execution cancellation was requested.',
    'actorId', p_actor_id
  );
  IF p_reason IS NOT NULL THEN
    v_error := v_error || jsonb_build_object('reason', p_reason);
  END IF;

  IF v_job.status = 'processing' THEN
    UPDATE executive_visuals.jobs
    SET cancel_requested_at = coalesce(cancel_requested_at, v_now),
        updated_at = v_now
    WHERE id = v_job.id AND status = 'processing';

    UPDATE executive_visuals.workflow_runs
    SET cancel_key = p_cancel_key, cancel_requested_by = p_actor_id,
        cancel_reason = p_reason, updated_at = v_now
    WHERE id = p_run_id AND job_id = v_job.id;

    INSERT INTO executive_visuals.job_events(job_id, owner_id, event_type, event_data)
    VALUES (v_job.id, p_owner_id, 'workflow.cancellation.requested',
      jsonb_build_object('runId', p_run_id, 'actorId', p_actor_id, 'cancelKey', p_cancel_key));

    RETURN jsonb_build_object(
      'status', 'cancellation_requested', 'jobId', v_job.id,
      'runStatus', v_run.status, 'jobStatus', 'processing',
      'cancelRequested', true, 'replayed', false
    );
  END IF;

  IF v_job.status NOT IN ('queued','blocked','needs_input','reviewing') THEN
    RAISE EXCEPTION 'WORKFLOW_CANCELLATION_STATE_CONFLICT' USING ERRCODE = '22023';
  END IF;

  v_running_error := jsonb_build_object(
    'code', 'WORKFLOW_CANCELLED_AFTER_LEASE_EXPIRY',
    'message', 'A node was still marked running after its queue lease ended; reconcile any provider side effects.'
  );

  UPDATE executive_visuals.jobs
  SET status = 'cancelled', cancel_requested_at = coalesce(cancel_requested_at, v_now),
      error = v_error, completed_at = v_now, updated_at = v_now, available_at = NULL,
      lease_owner = NULL, lease_token = NULL, lease_expires_at = NULL, lease_heartbeat_at = NULL
  WHERE id = v_job.id;

  UPDATE executive_visuals.workflow_runs
  SET status = 'cancelled', cancel_key = p_cancel_key, cancel_requested_by = p_actor_id,
      cancel_reason = p_reason, error = v_error, completed_at = v_now, updated_at = v_now
  WHERE id = p_run_id AND job_id = v_job.id;

  UPDATE executive_visuals.workflow_node_runs
  SET status = 'skipped', error = v_error, completed_at = v_now
  WHERE run_id = p_run_id AND status IN ('pending','awaiting_approval');

  UPDATE executive_visuals.workflow_node_runs
  SET status = 'failed', error = v_running_error, completed_at = v_now
  WHERE run_id = p_run_id AND status = 'running';

  INSERT INTO executive_visuals.job_events(job_id, owner_id, event_type, event_data)
  VALUES (v_job.id, p_owner_id, 'workflow.cancellation.completed',
    jsonb_build_object('runId', p_run_id, 'actorId', p_actor_id, 'cancelKey', p_cancel_key));

  RETURN jsonb_build_object(
    'status', 'cancelled', 'jobId', v_job.id,
    'runStatus', 'cancelled', 'jobStatus', 'cancelled',
    'cancelRequested', true, 'replayed', false
  );
END;
$function$;

-- Cancellation requests that outlive their worker lease must not be requeued.
-- Finalize both the queue row and workflow checkpoints under the same transaction.
CREATE OR REPLACE FUNCTION executive_visuals.recover_expired_jobs(p_limit integer DEFAULT 100)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
DECLARE
  expired executive_visuals.jobs%ROWTYPE;
  retryable boolean;
  delay_seconds integer;
  recovered integer := 0;
  details jsonb;
  running_error jsonb;
  v_now timestamptz;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'limit invalid';
  END IF;

  FOR expired IN
    SELECT * FROM executive_visuals.jobs
    WHERE status = 'processing'
      AND (lease_expires_at IS NULL OR lease_expires_at <= clock_timestamp())
    ORDER BY lease_expires_at NULLS FIRST, created_at
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  LOOP
    v_now := clock_timestamp();
    IF expired.cancel_requested_at IS NOT NULL THEN
      details := jsonb_build_object(
        'code', 'JOB_CANCELLED_AFTER_LEASE_EXPIRY',
        'message', 'Cancellation was requested before the worker lease expired; the job was finalized as cancelled.'
      );
      UPDATE executive_visuals.jobs
      SET status = 'cancelled', error = details, updated_at = v_now, completed_at = v_now,
          lease_owner = NULL, lease_token = NULL, lease_expires_at = NULL, lease_heartbeat_at = NULL
      WHERE id = expired.id;

      IF expired.job_type = 'workflow.execute' THEN
        running_error := jsonb_build_object(
          'code', 'WORKFLOW_CANCELLED_AFTER_LEASE_EXPIRY',
          'message', 'A node was still marked running when cancellation recovery finalized the expired job; reconcile provider side effects.'
        );
        UPDATE executive_visuals.workflow_runs
        SET status = 'cancelled', error = details, updated_at = v_now, completed_at = v_now
        WHERE job_id = expired.id AND status NOT IN ('completed','partial','failed','cancelled');

        UPDATE executive_visuals.workflow_node_runs
        SET status = 'skipped', error = details, completed_at = v_now
        WHERE run_id IN (SELECT id FROM executive_visuals.workflow_runs WHERE job_id = expired.id)
          AND status IN ('pending','awaiting_approval');

        UPDATE executive_visuals.workflow_node_runs
        SET status = 'failed', error = running_error, completed_at = v_now
        WHERE run_id IN (SELECT id FROM executive_visuals.workflow_runs WHERE job_id = expired.id)
          AND status = 'running';
      END IF;

      INSERT INTO executive_visuals.job_events(job_id, owner_id, event_type, event_data)
      VALUES (expired.id, expired.owner_id, 'job.cancelled_after_lease_expiry', details);
    ELSE
      retryable := expired.attempt_count < expired.max_attempts;
      delay_seconds := CASE WHEN retryable THEN least(60, 1 * (2 ^ greatest(0, expired.attempt_count - 1))) ELSE 0 END;
      details := jsonb_build_object(
        'code', 'WORKER_LEASE_EXPIRED',
        'message', 'The worker lease expired before the job completed.',
        'retryable', retryable,
        'retryDelaySeconds', delay_seconds
      );
      UPDATE executive_visuals.jobs
      SET status = CASE WHEN retryable THEN 'queued' ELSE 'failed' END,
          error = details, updated_at = v_now,
          completed_at = CASE WHEN retryable THEN NULL ELSE v_now END,
          available_at = CASE WHEN retryable THEN v_now + make_interval(secs => delay_seconds) ELSE NULL END,
          lease_owner = NULL, lease_token = NULL, lease_expires_at = NULL, lease_heartbeat_at = NULL
      WHERE id = expired.id;

      INSERT INTO executive_visuals.job_events(job_id, owner_id, event_type, event_data)
      VALUES (expired.id, expired.owner_id,
        CASE WHEN retryable THEN 'job.lease_expired_retry' ELSE 'job.lease_expired_failed' END,
        details);
    END IF;
    recovered := recovered + 1;
  END LOOP;
  RETURN recovered;
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.get_workflow_execution_identity_v1(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.get_workflow_execution_identity_v1(uuid) FROM executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.get_workflow_execution_identity_v1(uuid) TO executive_visuals_api_login;
REVOKE ALL ON FUNCTION executive_visuals.list_workflow_executions_for_project_v1(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.list_workflow_executions_for_project_v1(uuid,uuid) FROM executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.list_workflow_executions_for_project_v1(uuid,uuid) TO executive_visuals_api_login;

REVOKE ALL ON FUNCTION executive_visuals.cancel_workflow_execution_v1(uuid,uuid,uuid,uuid,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.cancel_workflow_execution_v1(uuid,uuid,uuid,uuid,text,text) FROM executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.recover_expired_jobs(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.recover_expired_jobs(integer) FROM executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.cancel_workflow_execution_v1(uuid,uuid,uuid,uuid,text,text) TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.recover_expired_jobs(integer) TO executive_visuals_worker_login;

COMMENT ON FUNCTION executive_visuals.get_workflow_execution_identity_v1(uuid) IS
  'Returns only the owner and project identity for an execution; the application must authorize project membership before reading its snapshot.';
COMMENT ON FUNCTION executive_visuals.list_workflow_executions_for_project_v1(uuid,uuid) IS
  'Lists at most 50 workflow executions for a project after the application authorizes the requesting actor.';
COMMENT ON FUNCTION executive_visuals.cancel_workflow_execution_v1(uuid,uuid,uuid,uuid,text,text) IS
  'Owner/project-scoped idempotent cancellation request; active jobs receive cancel_requested_at, idle jobs are finalized atomically.';
COMMENT ON FUNCTION executive_visuals.recover_expired_jobs(integer) IS
  'Recovers expired worker leases; cancellation-requested jobs are finalized cancelled rather than requeued.';


COMMENT ON COLUMN executive_visuals.workflow_runs.cancel_key IS 'Stable idempotency key for the first cancellation request on this run.';
COMMENT ON COLUMN executive_visuals.workflow_runs.cancel_requested_by IS 'Project-authorized actor who requested cancellation.';
COMMENT ON COLUMN executive_visuals.workflow_runs.cancel_reason IS 'Controlled cancellation reason code; no free-form user text or secrets.';

COMMIT;

COMMENT ON COLUMN executive_visuals.workflow_runs.cancel_key IS 'Stable idempotency key for the first cancellation request on this run.';
COMMENT ON COLUMN executive_visuals.workflow_runs.cancel_requested_by IS 'Project-authorized actor who requested cancellation.';
COMMENT ON COLUMN executive_visuals.workflow_runs.cancel_reason IS 'Optional bounded operator reason; never stores credentials or provider payloads.';
