-- Batch 378: fenced PostgreSQL worker leases and bounded recovery.
-- Additive and replay-safe. This migration is not applied to hosted databases by CI.
BEGIN;

ALTER TABLE executive_visuals_core.jobs
  ADD COLUMN IF NOT EXISTS lease_token TEXT,
  ADD COLUMN IF NOT EXISTS cancel_requested_at TEXT;

CREATE INDEX IF NOT EXISTS jobs_worker_claim_idx
  ON executive_visuals_core.jobs(status, available_at, created_at, id)
  WHERE status IN ('queued','running');
CREATE INDEX IF NOT EXISTS jobs_worker_expired_lease_idx
  ON executive_visuals_core.jobs(lease_expires_at, id)
  WHERE status='running';

CREATE OR REPLACE FUNCTION executive_visuals_core.claim_next_job_v1(
  p_worker_id TEXT,
  p_lease_token TEXT,
  p_lease_seconds INTEGER,
  p_job_types TEXT[] DEFAULT NULL
)
RETURNS SETOF executive_visuals_core.jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals_core
AS $function$
DECLARE
  v_now TEXT := to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
  IF p_worker_id IS NULL OR length(btrim(p_worker_id)) NOT BETWEEN 1 AND 128 THEN
    RAISE EXCEPTION 'WORKER_ID_INVALID' USING ERRCODE='22023';
  END IF;
  IF p_lease_token IS NULL OR p_lease_token !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'LEASE_TOKEN_INVALID' USING ERRCODE='22023';
  END IF;
  IF p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 15 AND 900 THEN
    RAISE EXCEPTION 'LEASE_DURATION_INVALID' USING ERRCODE='22023';
  END IF;
  IF p_job_types IS NOT NULL AND (
    cardinality(p_job_types) NOT BETWEEN 1 AND 100
    OR EXISTS (SELECT 1 FROM unnest(p_job_types) AS t WHERE t IS NULL OR length(btrim(t)) NOT BETWEEN 1 AND 128)
    OR cardinality(ARRAY(SELECT DISTINCT unnest(p_job_types))) <> cardinality(p_job_types)
  ) THEN
    RAISE EXCEPTION 'JOB_TYPE_FILTER_INVALID' USING ERRCODE='22023';
  END IF;

  RETURN QUERY
  WITH candidate AS (
    SELECT j.id
    FROM executive_visuals_core.jobs AS j
    WHERE (
      (j.status='queued' AND j.cancel_requested_at IS NULL AND (j.available_at IS NULL OR j.available_at<=v_now))
      OR (j.status='running' AND j.cancel_requested_at IS NULL AND (j.lease_expires_at IS NULL OR j.lease_expires_at<=v_now))
    )
      AND j.attempt_count < j.max_attempts
      AND (p_job_types IS NULL OR j.job_type=ANY(p_job_types))
    ORDER BY COALESCE(j.available_at,j.created_at),j.created_at,j.id
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE executive_visuals_core.jobs AS j
    SET status='running',
        progress=GREATEST(j.progress,5),
        attempt_count=j.attempt_count+1,
        started_at=COALESCE(j.started_at,v_now),
        updated_at=v_now,
        lease_owner=btrim(p_worker_id),
        lease_token=p_lease_token,
        lease_expires_at=to_char((clock_timestamp()+make_interval(secs=>p_lease_seconds)) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        lease_heartbeat_at=v_now,
        cancel_requested_at=NULL
    FROM candidate
    WHERE j.id=candidate.id
    RETURNING j.*
  ), event_receipt AS (
    INSERT INTO executive_visuals_core.job_events(job_id,owner_id,event_type,event_json)
    SELECT id,owner_id,'job.claimed',json_build_object('workerId',btrim(p_worker_id),'attempt',attempt_count)::text
    FROM claimed
    RETURNING id
  )
  SELECT claimed.* FROM claimed;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals_core.renew_job_lease_v1(
  p_job_id TEXT,p_worker_id TEXT,p_lease_token TEXT,p_lease_seconds INTEGER
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals_core
AS $function$
DECLARE v_now TEXT := to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
  IF p_lease_seconds NOT BETWEEN 15 AND 900 THEN RAISE EXCEPTION 'LEASE_DURATION_INVALID' USING ERRCODE='22023'; END IF;
  UPDATE executive_visuals_core.jobs
  SET lease_expires_at=to_char((clock_timestamp()+make_interval(secs=>p_lease_seconds)) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      lease_heartbeat_at=v_now,updated_at=v_now
  WHERE id=p_job_id AND status='running' AND lease_owner=p_worker_id
    AND lease_token=p_lease_token AND lease_expires_at>v_now;
  RETURN FOUND;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals_core.assert_job_lease_v1(
  p_job_id TEXT,p_worker_id TEXT,p_lease_token TEXT
)
RETURNS BOOLEAN
LANGUAGE SQL
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals_core
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM executive_visuals_core.jobs
    WHERE id=p_job_id AND status='running' AND lease_owner=p_worker_id
      AND lease_token=p_lease_token
      AND lease_expires_at>to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  )
$function$;

CREATE OR REPLACE FUNCTION executive_visuals_core.job_cancellation_requested_v1(
  p_job_id TEXT,p_worker_id TEXT,p_lease_token TEXT
)
RETURNS BOOLEAN
LANGUAGE SQL
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals_core
AS $function$
  SELECT COALESCE((
    SELECT cancel_requested_at IS NOT NULL
    FROM executive_visuals_core.jobs
    WHERE id=p_job_id AND status='running' AND lease_owner=p_worker_id
      AND lease_token=p_lease_token
      AND lease_expires_at>to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  ),FALSE)
$function$;

CREATE OR REPLACE FUNCTION executive_visuals_core.pause_job_for_approval_v1(
  p_job_id TEXT,p_worker_id TEXT,p_lease_token TEXT,p_details_json TEXT DEFAULT NULL
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals_core
AS $function$
DECLARE
  v_now TEXT := to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_job executive_visuals_core.jobs%ROWTYPE;
BEGIN
  IF p_details_json IS NOT NULL AND (octet_length(p_details_json)>262144 OR jsonb_typeof(p_details_json::jsonb)<>'object') THEN
    RAISE EXCEPTION 'APPROVAL_DETAILS_INVALID' USING ERRCODE='22023';
  END IF;
  UPDATE executive_visuals_core.jobs AS j
  SET status=CASE WHEN j.cancel_requested_at IS NOT NULL THEN 'cancelled' ELSE 'reviewing' END,
      error_json=NULL,available_at=NULL,
      completed_at=CASE WHEN j.cancel_requested_at IS NOT NULL THEN v_now ELSE NULL END,
      updated_at=v_now,lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,lease_heartbeat_at=NULL
  WHERE j.id=p_job_id AND j.status='running' AND j.lease_owner=p_worker_id
    AND j.lease_token=p_lease_token AND j.lease_expires_at>v_now
  RETURNING j.* INTO v_job;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO executive_visuals_core.job_events(job_id,owner_id,event_type,event_json)
  VALUES (v_job.id,v_job.owner_id,
    CASE WHEN v_job.status='cancelled' THEN 'job.cancelled' ELSE 'job.awaiting_approval' END,
    COALESCE(p_details_json,'{}'));
  RETURN v_job.status;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals_core.settle_job_v1(
  p_job_id TEXT,p_worker_id TEXT,p_lease_token TEXT,p_status TEXT,
  p_output_json TEXT DEFAULT NULL,p_error_json TEXT DEFAULT NULL,p_retry_delay_seconds INTEGER DEFAULT 0
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals_core
AS $function$
DECLARE
  v_now TEXT := to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_updated executive_visuals_core.jobs%ROWTYPE;
  v_event TEXT;
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('succeeded','partial','failed','blocked','cancelled','needs_input','retry') THEN
    RAISE EXCEPTION 'JOB_TERMINAL_STATUS_INVALID' USING ERRCODE='22023';
  END IF;
  IF p_retry_delay_seconds IS NULL OR p_retry_delay_seconds NOT BETWEEN 0 AND 86400 THEN
    RAISE EXCEPTION 'JOB_RETRY_DELAY_INVALID' USING ERRCODE='22023';
  END IF;
  IF p_output_json IS NOT NULL AND (octet_length(p_output_json)>262144 OR jsonb_typeof(p_output_json::jsonb)<>'object') THEN
    RAISE EXCEPTION 'JOB_OUTPUT_INVALID' USING ERRCODE='22023';
  END IF;
  IF p_error_json IS NOT NULL AND (octet_length(p_error_json)>262144 OR jsonb_typeof(p_error_json::jsonb)<>'object') THEN
    RAISE EXCEPTION 'JOB_ERROR_INVALID' USING ERRCODE='22023';
  END IF;

  UPDATE executive_visuals_core.jobs AS j
  SET status=CASE WHEN j.cancel_requested_at IS NOT NULL THEN 'cancelled'
                  WHEN p_status='retry' AND j.attempt_count<j.max_attempts THEN 'queued'
                  WHEN p_status='retry' THEN 'failed' ELSE p_status END,
      progress=CASE WHEN p_status IN ('succeeded','partial') AND j.cancel_requested_at IS NULL THEN 100 ELSE j.progress END,
      output_json=COALESCE(p_output_json,j.output_json),
      error_json=p_error_json,
      available_at=CASE WHEN j.cancel_requested_at IS NULL AND p_status='retry' AND j.attempt_count<j.max_attempts
        THEN to_char((clock_timestamp()+make_interval(secs=>p_retry_delay_seconds)) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        ELSE NULL END,
      completed_at=CASE WHEN j.cancel_requested_at IS NULL AND p_status='retry' AND j.attempt_count<j.max_attempts THEN NULL ELSE v_now END,
      updated_at=v_now,lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,lease_heartbeat_at=NULL
  WHERE j.id=p_job_id AND j.status='running' AND j.lease_owner=p_worker_id
    AND j.lease_token=p_lease_token AND j.lease_expires_at>v_now
  RETURNING j.* INTO v_updated;
  IF NOT FOUND THEN RETURN FALSE; END IF;

  v_event := CASE WHEN v_updated.status='cancelled' THEN 'job.cancelled'
    WHEN v_updated.status='queued' THEN 'job.retry_scheduled'
    WHEN v_updated.status='succeeded' THEN 'job.succeeded'
    WHEN v_updated.status='partial' THEN 'job.partial'
    WHEN v_updated.status='cancelled' THEN 'job.cancelled'
    WHEN v_updated.status='blocked' THEN 'job.blocked'
    WHEN v_updated.status='needs_input' THEN 'job.needs_input'
    ELSE 'job.failed' END;
  INSERT INTO executive_visuals_core.job_events(job_id,owner_id,event_type,event_json)
  VALUES (v_updated.id,v_updated.owner_id,v_event,json_build_object('workerId',p_worker_id,'attempt',v_updated.attempt_count,'error',CASE WHEN p_error_json IS NULL THEN NULL ELSE p_error_json::jsonb END)::text);
  RETURN TRUE;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals_core.request_job_cancellation_v1(p_job_id TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals_core
AS $function$
DECLARE
  v_now TEXT := to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_job executive_visuals_core.jobs%ROWTYPE;
BEGIN
  IF p_job_id IS NULL OR length(btrim(p_job_id)) NOT BETWEEN 1 AND 256 THEN
    RAISE EXCEPTION 'JOB_ID_INVALID' USING ERRCODE='22023';
  END IF;
  IF executive_visuals_core.current_actor_id() IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATED_ACTOR_REQUIRED' USING ERRCODE='42501';
  END IF;
  UPDATE executive_visuals_core.jobs AS j
  SET status=CASE WHEN j.status IN ('queued','reviewing') THEN 'cancelled' ELSE j.status END,
      cancel_requested_at=CASE WHEN j.status='running' THEN v_now ELSE j.cancel_requested_at END,
      completed_at=CASE WHEN j.status IN ('queued','reviewing') THEN v_now ELSE j.completed_at END,
      updated_at=v_now
  WHERE j.id=p_job_id AND j.status IN ('queued','running','reviewing')
    AND (j.owner_id=executive_visuals_core.current_actor_id()
      OR executive_visuals_core.project_can_edit(j.project_id))
  RETURNING j.* INTO v_job;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO executive_visuals_core.job_events(job_id,owner_id,event_type,event_json)
  VALUES (v_job.id,v_job.owner_id,
    CASE WHEN v_job.status='cancelled' THEN 'job.cancelled' ELSE 'job.cancel_requested' END,
    json_build_object('actorId',executive_visuals_core.current_actor_id())::text);
  RETURN v_job.status;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals_core.recover_expired_jobs_v1(p_limit INTEGER DEFAULT 100)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals_core
AS $function$
DECLARE v_now TEXT := to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'); v_count INTEGER;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'RECOVERY_LIMIT_INVALID' USING ERRCODE='22023'; END IF;
  WITH expired AS (
    SELECT id FROM executive_visuals_core.jobs
    WHERE status='running' AND (lease_expires_at IS NULL OR lease_expires_at<=v_now)
    ORDER BY lease_expires_at,id
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  ), recovered AS (
    UPDATE executive_visuals_core.jobs AS j
    SET status=CASE WHEN j.cancel_requested_at IS NOT NULL THEN 'cancelled' WHEN j.attempt_count<j.max_attempts THEN 'queued' ELSE 'failed' END,
        available_at=CASE WHEN j.cancel_requested_at IS NULL AND j.attempt_count<j.max_attempts
          THEN to_char((clock_timestamp()+make_interval(secs=>LEAST(3600,POWER(2,GREATEST(0,j.attempt_count-1))::INTEGER))) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
          ELSE NULL END,
        error_json=json_build_object('code',CASE WHEN j.cancel_requested_at IS NOT NULL THEN 'JOB_CANCELLED' ELSE 'WORKER_LEASE_EXPIRED' END,'retryable',j.cancel_requested_at IS NULL AND j.attempt_count<j.max_attempts)::text,
        completed_at=CASE WHEN j.cancel_requested_at IS NULL AND j.attempt_count<j.max_attempts THEN NULL ELSE v_now END,
        updated_at=v_now,lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,lease_heartbeat_at=NULL
    FROM expired WHERE j.id=expired.id
    RETURNING j.id,j.owner_id,j.status,j.attempt_count
  ), events AS (
    INSERT INTO executive_visuals_core.job_events(job_id,owner_id,event_type,event_json)
    SELECT id,owner_id,CASE WHEN status='cancelled' THEN 'job.cancelled' WHEN status='queued' THEN 'job.lease_expired_retry' ELSE 'job.lease_expired_failed' END,
      json_build_object('attempt',attempt_count,'code',CASE WHEN status='cancelled' THEN 'JOB_CANCELLED' ELSE 'WORKER_LEASE_EXPIRED' END)::text
    FROM recovered RETURNING id
  )
  SELECT count(*) INTO v_count FROM recovered;
  RETURN COALESCE(v_count,0);
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals_core.claim_next_job_v1(TEXT,TEXT,INTEGER,TEXT[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals_core.renew_job_lease_v1(TEXT,TEXT,TEXT,INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals_core.assert_job_lease_v1(TEXT,TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals_core.job_cancellation_requested_v1(TEXT,TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals_core.settle_job_v1(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals_core.pause_job_for_approval_v1(TEXT,TEXT,TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals_core.recover_expired_jobs_v1(INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals_core.request_job_cancellation_v1(TEXT) FROM PUBLIC;

DO $grant$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ev_core_app') THEN
    GRANT EXECUTE ON FUNCTION executive_visuals_core.claim_next_job_v1(TEXT,TEXT,INTEGER,TEXT[]) TO ev_core_app;
    GRANT EXECUTE ON FUNCTION executive_visuals_core.renew_job_lease_v1(TEXT,TEXT,TEXT,INTEGER) TO ev_core_app;
    GRANT EXECUTE ON FUNCTION executive_visuals_core.assert_job_lease_v1(TEXT,TEXT,TEXT) TO ev_core_app;
    GRANT EXECUTE ON FUNCTION executive_visuals_core.job_cancellation_requested_v1(TEXT,TEXT,TEXT) TO ev_core_app;
    GRANT EXECUTE ON FUNCTION executive_visuals_core.settle_job_v1(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,INTEGER) TO ev_core_app;
    GRANT EXECUTE ON FUNCTION executive_visuals_core.pause_job_for_approval_v1(TEXT,TEXT,TEXT,TEXT) TO ev_core_app;
    GRANT EXECUTE ON FUNCTION executive_visuals_core.recover_expired_jobs_v1(INTEGER) TO ev_core_app;
    GRANT EXECUTE ON FUNCTION executive_visuals_core.request_job_cancellation_v1(TEXT) TO ev_core_app;
  END IF;
END;
$grant$;

INSERT INTO executive_visuals_core.schema_migrations(version)
VALUES ('0004_core_worker_leases')
ON CONFLICT (version) DO NOTHING;
COMMIT;
