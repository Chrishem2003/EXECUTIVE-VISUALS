-- Batch 184: durable, idempotent ElevenLabs Dubbing v2 webhook inbox.
-- Additive staging migration. Review and apply only to the isolated Neon branch
-- after explicit approval; this file does not provision or migrate infrastructure.
BEGIN;
CREATE SCHEMA IF NOT EXISTS executive_visuals;

ALTER TABLE executive_visuals.provider_audio_submissions
  ADD COLUMN IF NOT EXISTS provider_project_status text,
  ADD COLUMN IF NOT EXISTS completion_claimed_at timestamptz,
  ADD COLUMN IF NOT EXISTS completion_claim_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS next_reconcile_at timestamptz,
  ADD COLUMN IF NOT EXISTS reconcile_lease_owner text,
  ADD COLUMN IF NOT EXISTS reconcile_lease_token uuid,
  ADD COLUMN IF NOT EXISTS reconcile_lease_expires_at timestamptz;

ALTER TABLE executive_visuals.provider_audio_submissions
  DROP CONSTRAINT IF EXISTS provider_audio_submissions_operation_check;
ALTER TABLE executive_visuals.provider_audio_submissions
  ADD CONSTRAINT provider_audio_submissions_operation_check
  CHECK (operation IN (
    'speech.generate','sound_effect.generate','dubbing.create',
    'dubbing.language.create','dubbing.language.regenerate'
  ));

DROP INDEX IF EXISTS executive_visuals.ev_provider_audio_external_task_idx;
CREATE UNIQUE INDEX IF NOT EXISTS ev_provider_audio_external_task_revision_idx
  ON executive_visuals.provider_audio_submissions(provider,provider_project_id,provider_language_id,request_hash)
  WHERE provider_project_id IS NOT NULL AND provider_language_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ev_provider_audio_reconcile_due_idx
  ON executive_visuals.provider_audio_submissions(next_reconcile_at,created_at)
  WHERE state IN ('submitted','processing','reconciliation_required');
CREATE INDEX IF NOT EXISTS ev_provider_audio_reconcile_lease_idx
  ON executive_visuals.provider_audio_submissions(reconcile_lease_expires_at)
  WHERE reconcile_lease_token IS NOT NULL;

CREATE TABLE IF NOT EXISTS executive_visuals.provider_audio_webhook_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 event_key text NOT NULL UNIQUE CHECK(event_key ~ '^[a-f0-9]{64}$'),
 event_type text NOT NULL CHECK(event_type IN (
  'dubbing_project_ready','dubbing_project_failed',
  'dubbing_language_completed','dubbing_language_failed'
 )),
 provider_project_id text NOT NULL CHECK(provider_project_id ~ '^[A-Za-z0-9_-]{1,120}$'),
 provider_language_id text CHECK(provider_language_id IS NULL OR provider_language_id ~ '^[A-Za-z0-9_-]{1,120}$'),
 event_timestamp timestamptz NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','processing','processed','failed')),
 attempt_count integer NOT NULL DEFAULT 0 CHECK(attempt_count BETWEEN 0 AND 100),
 available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 lease_owner text,
 lease_token uuid,
 lease_expires_at timestamptz,
 error_code text CHECK(error_code IS NULL OR char_length(error_code)<=100),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 processed_at timestamptz,
 CHECK(
  (event_type IN ('dubbing_project_ready','dubbing_project_failed') AND provider_language_id IS NULL)
  OR
  (event_type IN ('dubbing_language_completed','dubbing_language_failed') AND provider_language_id IS NOT NULL)
 ),
 CHECK((lease_owner IS NULL)=(lease_token IS NULL)),
 CHECK((lease_token IS NULL)=(lease_expires_at IS NULL)),
 CHECK((state='processed')=(processed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS ev_provider_audio_webhook_pending_idx
 ON executive_visuals.provider_audio_webhook_events(available_at,created_at)
 WHERE state='pending';
CREATE INDEX IF NOT EXISTS ev_provider_audio_webhook_lease_idx
 ON executive_visuals.provider_audio_webhook_events(lease_expires_at)
 WHERE state='processing';

ALTER TABLE executive_visuals.provider_audio_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE executive_visuals.provider_audio_webhook_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON executive_visuals.provider_audio_webhook_events FROM PUBLIC,anon,authenticated;
REVOKE ALL ON executive_visuals.provider_audio_submissions FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION executive_visuals.enqueue_dubbing_webhook_event_v1(
 p_event_key text,p_event_type text,p_provider_project_id text,
 p_provider_language_id text,p_event_timestamp double precision
)
RETURNS TABLE(event_id uuid,inserted boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_id uuid; v_inserted integer;
BEGIN
 IF p_event_key IS NULL OR p_event_type IS NULL OR p_event_key !~ '^[a-f0-9]{64}$'
  OR p_event_type NOT IN ('dubbing_project_ready','dubbing_project_failed','dubbing_language_completed','dubbing_language_failed')
  OR p_provider_project_id IS NULL OR p_provider_project_id !~ '^[A-Za-z0-9_-]{1,120}$'
  OR (p_provider_language_id IS NOT NULL AND p_provider_language_id !~ '^[A-Za-z0-9_-]{1,120}$')
  OR p_event_timestamp IS NULL OR p_event_timestamp<=0 OR p_event_timestamp>extract(epoch from clock_timestamp())+600
  OR ((p_event_type IN ('dubbing_project_ready','dubbing_project_failed'))<>(p_provider_language_id IS NULL)) THEN
  RAISE EXCEPTION 'DUBBING_WEBHOOK_EVENT_INVALID' USING ERRCODE='22023';
 END IF;
 INSERT INTO executive_visuals.provider_audio_webhook_events(
  event_key,event_type,provider_project_id,provider_language_id,event_timestamp
 ) VALUES(p_event_key,p_event_type,p_provider_project_id,p_provider_language_id,to_timestamp(p_event_timestamp))
 ON CONFLICT(event_key) DO NOTHING RETURNING id INTO v_id;
 GET DIAGNOSTICS v_inserted=ROW_COUNT;
 IF v_inserted=0 THEN
  SELECT id INTO v_id FROM executive_visuals.provider_audio_webhook_events WHERE event_key=p_event_key;
 END IF;
 RETURN QUERY SELECT v_id,(v_inserted=1);
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.claim_dubbing_webhook_event_v1(
 p_worker_id text,p_lease_seconds integer DEFAULT 900
)
RETURNS TABLE(
 id uuid,event_key text,event_type text,provider_project_id text,
 provider_language_id text,lease_token uuid,attempt_count integer
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
BEGIN
 IF p_worker_id IS NULL OR p_lease_seconds IS NULL OR char_length(btrim(p_worker_id)) NOT BETWEEN 1 AND 128
  OR p_lease_seconds NOT BETWEEN 30 AND 900 THEN
  RAISE EXCEPTION 'DUBBING_WEBHOOK_CLAIM_INVALID' USING ERRCODE='22023';
 END IF;
 RETURN QUERY
 WITH candidate AS (
  SELECT e.id FROM executive_visuals.provider_audio_webhook_events e
  WHERE e.attempt_count<10 AND (
   (e.state='pending' AND e.available_at<=clock_timestamp())
   OR (e.state='processing' AND e.lease_expires_at<=clock_timestamp())
  )
  ORDER BY e.available_at,e.created_at
  FOR UPDATE SKIP LOCKED LIMIT 1
 ), claimed AS (
  UPDATE executive_visuals.provider_audio_webhook_events e
  SET state='processing',attempt_count=e.attempt_count+1,
      lease_owner=p_worker_id,lease_token=gen_random_uuid(),
      lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),
      error_code=NULL
  FROM candidate c WHERE e.id=c.id
  RETURNING e.*
 )
 SELECT c.id,c.event_key,c.event_type,c.provider_project_id,c.provider_language_id,c.lease_token,c.attempt_count
 FROM claimed c;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.finish_dubbing_webhook_event_v1(
 p_event_id uuid,p_worker_id text,p_lease_token uuid
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
 UPDATE executive_visuals.provider_audio_webhook_events
 SET state='processed',processed_at=clock_timestamp(),
     lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,error_code=NULL
 WHERE id=p_event_id AND state='processing' AND lease_owner=p_worker_id
  AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp();
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count=1;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.retry_dubbing_webhook_event_v1(
 p_event_id uuid,p_worker_id text,p_lease_token uuid,p_error_code text,p_retryable boolean
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
 UPDATE executive_visuals.provider_audio_webhook_events
 SET state=CASE WHEN p_retryable AND attempt_count<10 THEN 'pending' ELSE 'failed' END,
     available_at=clock_timestamp()+make_interval(secs=>least(3600,(5*power(2,least(attempt_count,9)))::integer)),
     error_code=left(coalesce(nullif(p_error_code,''),'DUBBING_EVENT_FAILED'),100),
     lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL
 WHERE id=p_event_id AND state='processing' AND lease_owner=p_worker_id
  AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp();
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count=1;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.assert_dubbing_webhook_event_lease_v1(
 p_event_id uuid,p_worker_id text,p_lease_token uuid
)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
 SELECT EXISTS(
  SELECT 1 FROM executive_visuals.provider_audio_webhook_events
  WHERE id=p_event_id AND state='processing' AND lease_owner=p_worker_id
   AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp()
 );
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.renew_dubbing_webhook_event_lease_v1(
 p_event_id uuid,p_worker_id text,p_lease_token uuid,p_lease_seconds integer DEFAULT 900
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
 IF p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 30 AND 900 THEN
  RAISE EXCEPTION 'DUBBING_WEBHOOK_LEASE_INVALID' USING ERRCODE='22023';
 END IF;
 UPDATE executive_visuals.provider_audio_webhook_events
 SET lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds)
 WHERE id=p_event_id AND state='processing' AND lease_owner=p_worker_id
  AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp();
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count=1;
END;
$function$;

GRANT EXECUTE ON FUNCTION executive_visuals.enqueue_dubbing_webhook_event_v1(text,text,text,text,double precision)
 TO executive_visuals_api_login,executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.claim_dubbing_webhook_event_v1(text,integer)
 TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.assert_dubbing_webhook_event_lease_v1(uuid,text,uuid) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.renew_dubbing_webhook_event_lease_v1(uuid,text,uuid,integer) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.finish_dubbing_webhook_event_v1(uuid,text,uuid)
 TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.retry_dubbing_webhook_event_v1(uuid,text,uuid,text,boolean)
 TO executive_visuals_worker_login;

COMMIT;
