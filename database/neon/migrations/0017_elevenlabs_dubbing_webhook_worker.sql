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
  DROP CONSTRAINT IF EXISTS provider_audio_submissions_check;
ALTER TABLE executive_visuals.provider_audio_submissions
  ADD CONSTRAINT provider_audio_submission_provider_project_check
  CHECK (provider_language_id IS NULL OR provider_project_id IS NOT NULL);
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

DROP POLICY IF EXISTS provider_audio_worker_runtime_scope ON executive_visuals.provider_audio_submissions;
CREATE POLICY provider_audio_worker_runtime_scope ON executive_visuals.provider_audio_submissions
 FOR ALL TO executive_visuals_worker_login USING (true) WITH CHECK (true);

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
  LIMIT 1 FOR UPDATE SKIP LOCKED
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

CREATE OR REPLACE FUNCTION executive_visuals.record_dubbing_submission_v1(
 p_owner_id uuid,p_project_scope_id uuid,p_operation text,p_request_hash text,
 p_source_asset_id uuid,p_provider_project_id text,p_provider_language_id text,
 p_target_language text,p_source_language text,p_source_audio_seconds numeric,
 p_quote_id text,p_reservation_id text,p_rate_card_version text
)
RETURNS TABLE(submission_id uuid,created boolean)
LANGUAGE plpgsql
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_id uuid; v_inserted integer;
BEGIN
 IF p_owner_id IS NULL OR p_project_scope_id IS NULL OR p_operation IS NULL
  OR p_operation NOT IN ('dubbing.create','dubbing.language.create','dubbing.language.regenerate')
  OR p_request_hash IS NULL OR p_request_hash !~ '^[a-f0-9]{64}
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

  OR p_source_asset_id IS NULL
  OR p_target_language IS NULL OR char_length(p_target_language) NOT BETWEEN 2 AND 20
  OR p_source_audio_seconds IS NULL OR p_source_audio_seconds NOT BETWEEN 0.5 AND 10800
  OR p_reservation_id IS NULL OR char_length(btrim(p_reservation_id)) NOT BETWEEN 1 AND 200
  OR p_rate_card_version IS NULL OR char_length(btrim(p_rate_card_version)) NOT BETWEEN 1 AND 120
  OR (p_quote_id IS NOT NULL AND char_length(p_quote_id)>200)
  OR (p_provider_project_id IS NOT NULL AND p_provider_project_id !~ '^[A-Za-z0-9_-]{1,120}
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
)
  OR (p_provider_language_id IS NOT NULL AND p_provider_language_id !~ '^[A-Za-z0-9_-]{1,120}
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
)
  OR (p_operation='dubbing.create' AND (p_provider_project_id IS NOT NULL OR p_provider_language_id IS NOT NULL))
  OR (p_operation='dubbing.language.create' AND (p_provider_project_id IS NULL OR p_provider_language_id IS NOT NULL))
  OR (p_operation='dubbing.language.regenerate' AND (p_provider_project_id IS NULL OR p_provider_language_id IS NULL)) THEN
  RAISE EXCEPTION 'DUBBING_SUBMISSION_INVALID' USING ERRCODE='22023';
 END IF;
 INSERT INTO executive_visuals.provider_audio_submissions(
  owner_id,project_scope_id,provider,operation,request_hash,source_asset_id,
  target_language,source_language,source_audio_seconds,quote_id,reservation_id,
  rate_card_version,state,provider_project_id,provider_language_id,next_reconcile_at
 ) VALUES(
  p_owner_id,p_project_scope_id,'elevenlabs',p_operation,p_request_hash,p_source_asset_id,
  p_target_language,p_source_language,p_source_audio_seconds,p_quote_id,p_reservation_id,
  p_rate_card_version,'submitting',p_provider_project_id,p_provider_language_id,clock_timestamp()+interval '60 seconds'
 ) ON CONFLICT(owner_id,provider,request_hash) DO NOTHING RETURNING id INTO v_id;
 GET DIAGNOSTICS v_inserted=ROW_COUNT;
 IF v_inserted=0 THEN
  SELECT id INTO v_id FROM executive_visuals.provider_audio_submissions
  WHERE owner_id=p_owner_id AND provider='elevenlabs' AND request_hash=p_request_hash;
 END IF;
 RETURN QUERY SELECT v_id,(v_inserted=1);
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.persist_dubbing_submission_v1(
 p_owner_id uuid,p_project_scope_id uuid,p_request_hash text,
 p_provider_project_id text,p_provider_language_id text
)
RETURNS boolean
LANGUAGE plpgsql
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
 IF p_owner_id IS NULL OR p_project_scope_id IS NULL OR p_request_hash IS NULL
  OR p_request_hash !~ '^[a-f0-9]{64}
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

  OR p_provider_project_id IS NULL OR p_provider_project_id !~ '^[A-Za-z0-9_-]{1,120}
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

  OR p_provider_language_id IS NULL OR p_provider_language_id !~ '^[A-Za-z0-9_-]{1,120}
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
 THEN
  RAISE EXCEPTION 'DUBBING_SUBMISSION_HANDLE_INVALID' USING ERRCODE='22023';
 END IF;
 UPDATE executive_visuals.provider_audio_submissions
 SET provider_project_id=p_provider_project_id,provider_language_id=p_provider_language_id,
     provider_project_status=coalesce(provider_project_status,'queued'),
     state='submitted',next_reconcile_at=clock_timestamp()+interval '60 seconds',
     updated_at=clock_timestamp()
 WHERE owner_id=p_owner_id AND project_scope_id=p_project_scope_id
  AND provider='elevenlabs' AND request_hash=p_request_hash AND state IN ('submitting','submitted');
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count=1;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.get_dubbing_task_v1(
 p_provider_project_id text,p_provider_language_id text,p_owner_id uuid,p_project_scope_id uuid
)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
 SELECT jsonb_build_object(
  'provider','elevenlabs','ownerId',s.owner_id,'projectScopeId',s.project_scope_id,
  'sourceAssetId',s.source_asset_id,'sourceAudioSeconds',s.source_audio_seconds,
  'reservationId',s.reservation_id,'quoteId',s.quote_id,'operation',s.operation,
  'requestHash',s.request_hash,'rateCardVersion',s.rate_card_version,'state',s.state,
  'outputAssetId',s.output_asset_id,'providerProjectId',s.provider_project_id,
  'languageId',s.provider_language_id,'targetLanguage',s.target_language
 )
 FROM executive_visuals.provider_audio_submissions s
 WHERE s.provider='elevenlabs' AND s.provider_project_id=p_provider_project_id
  AND s.provider_language_id=p_provider_language_id AND s.owner_id=p_owner_id
  AND s.project_scope_id=p_project_scope_id
 ORDER BY s.created_at DESC LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.resolve_dubbing_project_v1(
 p_provider_project_id text,p_owner_id uuid,p_project_scope_id uuid
)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
 SELECT jsonb_build_object(
  'authorized',true,'provider','elevenlabs','ownerId',s.owner_id,
  'projectScopeId',s.project_scope_id,'providerProjectId',s.provider_project_id,
  'sourceAssetId',s.source_asset_id,'sourceAudioSeconds',s.source_audio_seconds,
  'state',coalesce(s.provider_project_status,'queued')
 )
 FROM executive_visuals.provider_audio_submissions s
 WHERE s.provider='elevenlabs' AND s.provider_project_id=p_provider_project_id
  AND s.owner_id=p_owner_id AND s.project_scope_id=p_project_scope_id
 ORDER BY s.created_at DESC LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.find_dubbing_task_by_provider_ids_v1(
 p_provider_project_id text,p_provider_language_id text
)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
 SELECT jsonb_build_object(
  'provider','elevenlabs','ownerId',s.owner_id,'projectScopeId',s.project_scope_id,
  'sourceAssetId',s.source_asset_id,'sourceAudioSeconds',s.source_audio_seconds,
  'reservationId',s.reservation_id,'quoteId',s.quote_id,'operation',s.operation,
  'requestHash',s.request_hash,'rateCardVersion',s.rate_card_version,'state',s.state,
  'outputAssetId',s.output_asset_id,'providerProjectId',s.provider_project_id,
  'languageId',s.provider_language_id,'targetLanguage',s.target_language
 )
 FROM executive_visuals.provider_audio_submissions s
 WHERE s.provider='elevenlabs' AND s.provider_project_id=p_provider_project_id
  AND s.provider_language_id=p_provider_language_id
 ORDER BY s.created_at DESC LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.claim_dubbing_completion_v1(
 p_provider_project_id text,p_provider_language_id text,p_owner_id uuid,p_project_scope_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
 UPDATE executive_visuals.provider_audio_submissions s
 SET completion_claimed_at=clock_timestamp(),
     completion_claim_expires_at=clock_timestamp()+interval '15 minutes',
     updated_at=clock_timestamp()
 WHERE s.id=(
  SELECT id FROM executive_visuals.provider_audio_submissions
  WHERE provider='elevenlabs' AND provider_project_id=p_provider_project_id
   AND provider_language_id=p_provider_language_id AND owner_id=p_owner_id
   AND project_scope_id=p_project_scope_id AND state='submitted'
   AND (completion_claim_expires_at IS NULL OR completion_claim_expires_at<=clock_timestamp())
  ORDER BY created_at DESC LIMIT 1 FOR UPDATE
 );
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count=1;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.mark_dubbing_task_state_v1(
 p_owner_id uuid,p_project_scope_id uuid,p_provider_project_id text,
 p_provider_language_id text,p_state text,p_output_asset_id uuid,p_error_code text
)
RETURNS boolean
LANGUAGE plpgsql
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
 IF p_state NOT IN ('submitted','processing','completed','failed','reconciliation_required') THEN
  RAISE EXCEPTION 'DUBBING_TASK_STATE_INVALID' USING ERRCODE='22023';
 END IF;
 UPDATE executive_visuals.provider_audio_submissions
 SET state=p_state,output_asset_id=coalesce(p_output_asset_id,output_asset_id),
     error_code=left(p_error_code,100),
     completion_claim_expires_at=CASE WHEN p_state='completed' THEN NULL ELSE completion_claim_expires_at END,
     next_reconcile_at=CASE WHEN p_state IN ('completed','failed') THEN NULL ELSE clock_timestamp()+interval '60 seconds' END,
     updated_at=clock_timestamp()
 WHERE id=(
  SELECT id FROM executive_visuals.provider_audio_submissions
  WHERE provider='elevenlabs' AND owner_id=p_owner_id AND project_scope_id=p_project_scope_id
   AND provider_project_id=p_provider_project_id AND provider_language_id=p_provider_language_id
  ORDER BY created_at DESC LIMIT 1
 );
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count=1;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.mark_dubbing_project_state_v1(
 p_provider_project_id text,p_state text
)
RETURNS integer
LANGUAGE plpgsql
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer; v_scope_count integer;
BEGIN
 IF p_provider_project_id IS NULL OR char_length(btrim(p_provider_project_id)) NOT BETWEEN 1 AND 120
  OR p_state NOT IN ('ready','failed') THEN
  RAISE EXCEPTION 'DUBBING_PROJECT_STATE_INVALID' USING ERRCODE='22023';
 END IF;
 SELECT count(*),count(DISTINCT (owner_id,project_scope_id))
 INTO v_count,v_scope_count
 FROM executive_visuals.provider_audio_submissions
 WHERE provider='elevenlabs' AND provider_project_id=p_provider_project_id;
 IF v_scope_count>1 THEN
  RAISE EXCEPTION 'DUBBING_PROJECT_SCOPE_AMBIGUOUS' USING ERRCODE='23514';
 END IF;
 UPDATE executive_visuals.provider_audio_submissions
 SET provider_project_status=p_state,
     state=CASE WHEN p_state='failed' AND state NOT IN ('completed','failed') THEN 'reconciliation_required' ELSE state END,
     error_code=CASE WHEN p_state='failed' THEN 'ELEVENLABS_DUBBING_PROJECT_FAILED' ELSE error_code END,
     next_reconcile_at=CASE WHEN p_state='failed' THEN clock_timestamp() ELSE next_reconcile_at END,
     updated_at=clock_timestamp()
 WHERE provider='elevenlabs' AND provider_project_id=p_provider_project_id;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.claim_dubbing_reconciliation_batch_v1(
 p_worker_id text,p_limit integer DEFAULT 20,p_lease_seconds integer DEFAULT 900
)
RETURNS TABLE(
 task_id uuid,provider text,owner_id uuid,project_scope_id uuid,
 provider_project_id text,provider_language_id text,source_asset_id uuid,
 source_audio_seconds numeric,reservation_id text,operation text,
 request_hash text,rate_card_version text,state text,lease_token uuid
)
LANGUAGE plpgsql
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
BEGIN
 IF p_worker_id IS NULL OR char_length(btrim(p_worker_id)) NOT BETWEEN 1 AND 128
  OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
  OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 30 AND 900 THEN
  RAISE EXCEPTION 'DUBBING_RECONCILIATION_CLAIM_INVALID' USING ERRCODE='22023';
 END IF;
 RETURN QUERY
 WITH candidate AS (
  SELECT s.id FROM executive_visuals.provider_audio_submissions s
  WHERE s.provider='elevenlabs' AND s.provider_project_id IS NOT NULL
   AND s.provider_language_id IS NOT NULL
   AND s.state IN ('submitted','processing','reconciliation_required')
   AND (s.next_reconcile_at IS NULL OR s.next_reconcile_at<=clock_timestamp())
   AND (s.reconcile_lease_token IS NULL OR s.reconcile_lease_expires_at<=clock_timestamp())
  ORDER BY s.next_reconcile_at NULLS FIRST,s.created_at
  LIMIT p_limit FOR UPDATE SKIP LOCKED
 ), claimed AS (
  UPDATE executive_visuals.provider_audio_submissions s
  SET reconcile_lease_owner=p_worker_id,reconcile_lease_token=gen_random_uuid(),
      reconcile_lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),
      next_reconcile_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),
      updated_at=clock_timestamp()
  FROM candidate c WHERE s.id=c.id
  RETURNING s.*
 )
 SELECT c.id,c.provider,c.owner_id,c.project_scope_id,c.provider_project_id,
  c.provider_language_id,c.source_asset_id,c.source_audio_seconds,c.reservation_id,
  c.operation,c.request_hash,c.rate_card_version,c.state,c.reconcile_lease_token
 FROM claimed c;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.finish_dubbing_reconciliation_task_v1(
 p_task_id uuid,p_worker_id text,p_lease_token uuid,p_status text,p_error_code text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
 UPDATE executive_visuals.provider_audio_submissions
 SET reconcile_lease_owner=NULL,reconcile_lease_token=NULL,reconcile_lease_expires_at=NULL,
     next_reconcile_at=CASE WHEN state IN ('completed','failed') THEN NULL
       WHEN p_status='failed' THEN clock_timestamp()+interval '10 minutes'
       ELSE clock_timestamp()+interval '60 seconds' END,
     error_code=coalesce(left(p_error_code,100),error_code),updated_at=clock_timestamp()
 WHERE id=p_task_id AND reconcile_lease_owner=p_worker_id
  AND reconcile_lease_token=p_lease_token AND reconcile_lease_expires_at>clock_timestamp();
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count=1;
END;
$function$;

GRANT USAGE ON SCHEMA executive_visuals TO executive_visuals_api_login,executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.record_dubbing_submission_v1(uuid,uuid,text,text,uuid,text,text,text,text,numeric,text,text,text) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.persist_dubbing_submission_v1(uuid,uuid,text,text,text) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.get_dubbing_task_v1(text,text,uuid,uuid) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.resolve_dubbing_project_v1(text,uuid,uuid) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.find_dubbing_task_by_provider_ids_v1(text,text) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.claim_dubbing_completion_v1(text,text,uuid,uuid) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.mark_dubbing_task_state_v1(uuid,uuid,text,text,text,uuid,text) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.mark_dubbing_project_state_v1(text,text) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.claim_dubbing_reconciliation_batch_v1(text,integer,integer) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.finish_dubbing_reconciliation_task_v1(uuid,text,uuid,text,text) TO executive_visuals_worker_login;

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
