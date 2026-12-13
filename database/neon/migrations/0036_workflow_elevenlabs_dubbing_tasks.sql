-- Batch 393: workflow-native, tenant-scoped ElevenLabs dubbing tasks and webhook inbox.
-- Source-controlled only. Do not apply to any hosted database without explicit staging approval.
BEGIN;

CREATE TABLE executive_visuals.workflow_dubbing_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES executive_visuals.workflow_runs(id) ON DELETE RESTRICT,
  job_id uuid NOT NULL REFERENCES executive_visuals.jobs(id) ON DELETE RESTRICT,
  node_id text NOT NULL CHECK (char_length(node_id) BETWEEN 1 AND 256),
  owner_id uuid NOT NULL,
  project_id uuid NOT NULL,
  source_asset_id uuid NOT NULL REFERENCES executive_visuals.workflow_assets(id) ON DELETE RESTRICT,
  reservation_id uuid NOT NULL REFERENCES executive_visuals.workflow_provider_budget_reservations(id) ON DELETE RESTRICT,
  provider text NOT NULL DEFAULT 'elevenlabs' CHECK (provider='elevenlabs'),
  provider_project_id text NOT NULL CHECK (provider_project_id ~ '^proj_[A-Za-z0-9_-]{8,120}$'),
  provider_language_id text NOT NULL CHECK (provider_language_id ~ '^lang_[A-Za-z0-9_-]{8,120}$'),
  target_language text NOT NULL CHECK (target_language ~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$'),
  source_language text CHECK (source_language IS NULL OR source_language ~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$'),
  source_audio_seconds numeric(12,3) NOT NULL CHECK (source_audio_seconds BETWEEN 0.100 AND 10800),
  operation text NOT NULL DEFAULT 'dubbing' CHECK (operation IN ('dubbing','dubbing.language.create','dubbing.language.regenerate')),
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  maximum_usd numeric(14,6) NOT NULL CHECK (maximum_usd > 0),
  state text NOT NULL DEFAULT 'submitted' CHECK (state IN ('submitted','processing','output_ingested','completed','reconciliation_required')),
  output_asset_id uuid REFERENCES executive_visuals.workflow_assets(id) ON DELETE RESTRICT,
  subtitle_asset_id uuid REFERENCES executive_visuals.workflow_assets(id) ON DELETE RESTRICT,
  completion_claim_worker text,
  completion_claim_token uuid,
  completion_lease_expires_at timestamptz,
  completion_attempt_count integer NOT NULL DEFAULT 0 CHECK (completion_attempt_count BETWEEN 0 AND 1000000),
  completion_checkpoint text NOT NULL DEFAULT 'none' CHECK (completion_checkpoint IN ('none','audio_ingested','outputs_ingested','settled')),
  provider_revision integer NOT NULL DEFAULT 0 CHECK (provider_revision >= 0),
  output_revision integer NOT NULL DEFAULT 0 CHECK (output_revision >= 0),
  last_error_code text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(run_id,node_id),
  UNIQUE(provider,provider_project_id,provider_language_id),
  CHECK ((completion_claim_worker IS NULL)=(completion_claim_token IS NULL)),
  CHECK ((completion_claim_token IS NULL)=(completion_lease_expires_at IS NULL)),
  CHECK ((state='completed')=(output_asset_id IS NOT NULL AND completion_checkpoint='settled'))
);
CREATE INDEX ev_workflow_dubbing_owner_created ON executive_visuals.workflow_dubbing_tasks(owner_id,project_id,created_at DESC);
CREATE INDEX ev_workflow_dubbing_completion_lease ON executive_visuals.workflow_dubbing_tasks(completion_lease_expires_at)
  WHERE state IN ('submitted','processing','output_ingested','reconciliation_required');

CREATE TABLE executive_visuals.workflow_dubbing_webhook_inbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL DEFAULT 'elevenlabs' CHECK (provider='elevenlabs'),
  event_hash text NOT NULL CHECK (event_hash ~ '^[a-f0-9]{64}$'),
  event_type text NOT NULL CHECK (event_type IN ('dubbing_project_ready','dubbing_project_failed','dubbing_language_completed','dubbing_language_failed')),
  provider_project_id text NOT NULL CHECK (provider_project_id ~ '^proj_[A-Za-z0-9_-]{8,120}$'),
  provider_language_id text NOT NULL CHECK (provider_language_id ~ '^lang_[A-Za-z0-9_-]{8,120}$'),
  owner_id uuid NOT NULL,
  project_id uuid NOT NULL,
  event_timestamp bigint NOT NULL CHECK (event_timestamp > 0),
  event_data jsonb NOT NULL CHECK (jsonb_typeof(event_data)='object' AND octet_length(event_data::text)<=8192),
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','processing','processed','reconciliation_required')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 1000000),
  available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  claim_worker text,
  claim_token uuid,
  lease_expires_at timestamptz,
  last_error_code text,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(provider,event_hash,provider_language_id),
  CHECK ((claim_worker IS NULL)=(claim_token IS NULL)),
  CHECK ((claim_token IS NULL)=(lease_expires_at IS NULL))
);
CREATE INDEX ev_workflow_dubbing_webhook_queue ON executive_visuals.workflow_dubbing_webhook_inbox(available_at,received_at,id) WHERE state='queued';
CREATE INDEX ev_workflow_dubbing_webhook_lease ON executive_visuals.workflow_dubbing_webhook_inbox(lease_expires_at) WHERE state='processing';

CREATE OR REPLACE FUNCTION executive_visuals.register_workflow_dubbing_task_v1(
 p_run_id uuid,p_job_id uuid,p_node_id text,p_owner_id uuid,p_project_id uuid,p_source_asset_id uuid,
 p_provider_project_id text,p_provider_language_id text,p_target_language text,
 p_source_language text,p_source_audio_seconds numeric,p_request_hash text,p_maximum_usd numeric,
 p_operation text DEFAULT 'dubbing'
) RETURNS TABLE(task_id uuid,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_id uuid; v_inserted integer; v_reservation_id uuid;
BEGIN
 IF p_run_id IS NULL OR p_job_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL OR p_source_asset_id IS NULL
  OR p_provider_project_id IS NULL OR p_provider_language_id IS NULL
  OR p_target_language IS NULL OR p_request_hash IS NULL OR p_operation IS NULL OR p_node_id IS NULL OR char_length(btrim(p_node_id)) NOT BETWEEN 1 AND 256
  OR p_provider_project_id !~ '^proj_[A-Za-z0-9_-]{8,120}$'
  OR p_provider_language_id !~ '^lang_[A-Za-z0-9_-]{8,120}$'
  OR p_target_language !~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$'
  OR (p_source_language IS NOT NULL AND p_source_language !~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$')
  OR p_source_audio_seconds IS NULL OR p_source_audio_seconds NOT BETWEEN 0.100 AND 10800
  OR p_request_hash !~ '^[a-f0-9]{64}$' OR p_maximum_usd IS NULL OR p_maximum_usd<=0
  OR p_operation NOT IN ('dubbing','dubbing.language.create','dubbing.language.regenerate') THEN
  RAISE EXCEPTION 'WORKFLOW_DUBBING_TASK_INPUT_INVALID' USING ERRCODE='22023';
 END IF;
 SELECT b.id INTO v_reservation_id
 FROM executive_visuals.workflow_provider_budget_reservations b
 WHERE b.run_id=p_run_id AND b.job_id=p_job_id AND b.node_id=p_node_id
  AND b.owner_id=p_owner_id AND b.project_id=p_project_id AND b.provider='elevenlabs'
  AND b.model='dubbing_v2' AND b.state='reserved' AND b.reserved_amount<=p_maximum_usd
 ORDER BY b.created_at DESC LIMIT 1;
 IF v_reservation_id IS NULL OR NOT EXISTS(
  SELECT 1 FROM executive_visuals.workflow_runs r
  JOIN executive_visuals.jobs j ON j.id=r.job_id
  JOIN executive_visuals.workflow_assets a ON a.id=p_source_asset_id
  WHERE r.id=p_run_id AND r.job_id=p_job_id AND r.owner_id=p_owner_id AND r.project_id=p_project_id
   AND j.id=p_job_id AND j.owner_id=p_owner_id AND j.project_id=p_project_id
   AND a.owner_id=p_owner_id AND a.project_id=p_project_id AND a.state='ready'
   AND a.media_type IN ('audio/mpeg','audio/wav','audio/x-wav','audio/mp4','audio/ogg','audio/flac','video/mp4','video/webm','video/quicktime')
 ) THEN RAISE EXCEPTION 'WORKFLOW_DUBBING_TASK_SCOPE_OR_RESERVATION_INVALID' USING ERRCODE='23514'; END IF;
 INSERT INTO executive_visuals.workflow_dubbing_tasks(
  run_id,job_id,node_id,owner_id,project_id,source_asset_id,reservation_id,
  provider_project_id,provider_language_id,target_language,source_language,source_audio_seconds,
  operation,request_hash,maximum_usd
 ) VALUES(
  p_run_id,p_job_id,p_node_id,p_owner_id,p_project_id,p_source_asset_id,v_reservation_id,
  p_provider_project_id,p_provider_language_id,p_target_language,p_source_language,p_source_audio_seconds,
  p_operation,p_request_hash,p_maximum_usd
 ) ON CONFLICT(run_id,node_id) DO NOTHING RETURNING id INTO v_id;
 GET DIAGNOSTICS v_inserted=ROW_COUNT;
 IF v_id IS NULL THEN
  SELECT id INTO v_id FROM executive_visuals.workflow_dubbing_tasks
  WHERE run_id=p_run_id AND node_id=p_node_id AND owner_id=p_owner_id AND project_id=p_project_id
   AND provider_project_id=p_provider_project_id AND provider_language_id=p_provider_language_id
   AND request_hash=p_request_hash AND reservation_id=v_reservation_id;
  IF v_id IS NULL THEN RAISE EXCEPTION 'WORKFLOW_DUBBING_TASK_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505'; END IF;
 END IF;
 RETURN QUERY SELECT v_id,(v_inserted=0);
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.get_workflow_dubbing_task_v1(
 p_provider_project_id text,p_provider_language_id text,p_owner_id uuid,p_project_id uuid
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
 SELECT jsonb_build_object(
  'id',t.id,'provider','elevenlabs','ownerId',t.owner_id,'projectScopeId',t.project_id,
  'runId',t.run_id,'jobId',t.job_id,'nodeId',t.node_id,'providerProjectId',t.provider_project_id,
  'providerLanguageId',t.provider_language_id,'sourceAssetId',t.source_asset_id,
  'reservationId',t.reservation_id,'maximumUsd',t.maximum_usd,'sourceAudioSeconds',t.source_audio_seconds,
  'requestHash',t.request_hash,'operation',t.operation,'state',t.state,
  'outputAssetId',t.output_asset_id,'subtitleAssetId',t.subtitle_asset_id,
  'providerRevision',t.provider_revision,'outputRevision',t.output_revision
 )
 FROM executive_visuals.workflow_dubbing_tasks t
 WHERE t.provider='elevenlabs' AND t.provider_project_id=p_provider_project_id
  AND t.provider_language_id=p_provider_language_id AND t.owner_id=p_owner_id AND t.project_id=p_project_id;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.get_workflow_dubbing_task_by_node_v1(
 p_run_id uuid,p_node_id text,p_owner_id uuid,p_project_id uuid
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
 SELECT jsonb_build_object(
  'id',t.id,'provider','elevenlabs','ownerId',t.owner_id,'projectScopeId',t.project_id,
  'runId',t.run_id,'jobId',t.job_id,'nodeId',t.node_id,'providerProjectId',t.provider_project_id,
  'providerLanguageId',t.provider_language_id,'sourceAssetId',t.source_asset_id,
  'reservationId',t.reservation_id,'maximumUsd',t.maximum_usd,'sourceAudioSeconds',t.source_audio_seconds,
  'requestHash',t.request_hash,'operation',t.operation,'state',t.state,
  'outputAssetId',t.output_asset_id,'subtitleAssetId',t.subtitle_asset_id,
  'providerRevision',t.provider_revision,'outputRevision',t.output_revision,'targetLanguage',t.target_language
 )
 FROM executive_visuals.workflow_dubbing_tasks t
 WHERE t.run_id=p_run_id AND t.node_id=p_node_id AND t.owner_id=p_owner_id AND t.project_id=p_project_id;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.claim_workflow_dubbing_completion_v1(
 p_provider_project_id text,p_provider_language_id text,p_owner_id uuid,p_project_id uuid,p_worker text,p_lease_seconds integer DEFAULT 90
) RETURNS TABLE(claimed boolean,claim_token uuid,attempt_count integer,output_asset_id uuid,subtitle_asset_id uuid)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_task executive_visuals.workflow_dubbing_tasks%ROWTYPE;
BEGIN
 IF p_worker IS NULL OR char_length(btrim(p_worker)) NOT BETWEEN 1 AND 128 OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 15 AND 900 THEN
  RAISE EXCEPTION 'WORKFLOW_DUBBING_LEASE_ARGUMENTS_INVALID' USING ERRCODE='22023';
 END IF;
 SELECT * INTO v_task FROM executive_visuals.workflow_dubbing_tasks
 WHERE provider='elevenlabs' AND provider_project_id=p_provider_project_id AND provider_language_id=p_provider_language_id
  AND owner_id=p_owner_id AND project_id=p_project_id
  AND state IN ('submitted','processing','output_ingested','reconciliation_required')
  AND (completion_claim_token IS NULL OR completion_lease_expires_at<=clock_timestamp())
 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN QUERY SELECT false,NULL::uuid,0,NULL::uuid,NULL::uuid; RETURN; END IF;
 UPDATE executive_visuals.workflow_dubbing_tasks SET state='processing',completion_claim_worker=p_worker,
  completion_claim_token=gen_random_uuid(),completion_lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),
  completion_attempt_count=completion_attempt_count+1,updated_at=clock_timestamp()
 WHERE id=v_task.id RETURNING * INTO v_task;
 RETURN QUERY SELECT true,v_task.completion_claim_token,v_task.completion_attempt_count,v_task.output_asset_id,v_task.subtitle_asset_id;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.renew_workflow_dubbing_completion_v1(
 p_provider_project_id text,p_provider_language_id text,p_owner_id uuid,p_project_id uuid,p_worker text,p_claim_token uuid,p_lease_seconds integer DEFAULT 90
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
 IF p_worker IS NULL OR char_length(btrim(p_worker)) NOT BETWEEN 1 AND 128 OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 15 AND 900 THEN
  RAISE EXCEPTION 'WORKFLOW_DUBBING_RENEW_ARGUMENTS_INVALID' USING ERRCODE='22023';
 END IF;
 UPDATE executive_visuals.workflow_dubbing_tasks SET completion_lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),updated_at=clock_timestamp()
 WHERE provider_project_id=p_provider_project_id AND provider_language_id=p_provider_language_id
  AND owner_id=p_owner_id AND project_id=p_project_id AND state IN ('processing','output_ingested')
  AND completion_claim_worker=p_worker AND completion_claim_token=p_claim_token
  AND completion_lease_expires_at>clock_timestamp();
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count=1;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.checkpoint_workflow_dubbing_output_v1(
 p_provider_project_id text,p_provider_language_id text,p_owner_id uuid,p_project_id uuid,p_worker text,p_claim_token uuid,
 p_asset_id uuid,p_subtitle_asset_id uuid DEFAULT NULL,p_checkpoint text DEFAULT 'audio_ingested'
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
 IF p_checkpoint IS NULL OR p_checkpoint NOT IN ('audio_ingested','outputs_ingested') OR p_asset_id IS NULL THEN
  RAISE EXCEPTION 'WORKFLOW_DUBBING_CHECKPOINT_ARGUMENTS_INVALID' USING ERRCODE='22023';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM executive_visuals.workflow_assets a WHERE a.id=p_asset_id AND a.owner_id=p_owner_id
  AND a.project_id=p_project_id AND a.state='ready' AND a.media_type LIKE 'audio/%') THEN
  RAISE EXCEPTION 'WORKFLOW_DUBBING_AUDIO_ASSET_SCOPE_INVALID' USING ERRCODE='23514';
 END IF;
 IF p_subtitle_asset_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM executive_visuals.workflow_assets a
  WHERE a.id=p_subtitle_asset_id AND a.owner_id=p_owner_id AND a.project_id=p_project_id
   AND a.state='ready' AND a.media_type='text/vtt') THEN
  RAISE EXCEPTION 'WORKFLOW_DUBBING_SUBTITLE_ASSET_SCOPE_INVALID' USING ERRCODE='23514';
 END IF;
 UPDATE executive_visuals.workflow_dubbing_tasks SET output_asset_id=p_asset_id,
  subtitle_asset_id=coalesce(p_subtitle_asset_id,subtitle_asset_id),completion_checkpoint=p_checkpoint,
  state='output_ingested',updated_at=clock_timestamp()
 WHERE provider_project_id=p_provider_project_id AND provider_language_id=p_provider_language_id
  AND owner_id=p_owner_id AND project_id=p_project_id AND state IN ('processing','output_ingested')
  AND completion_claim_worker=p_worker AND completion_claim_token=p_claim_token
  AND completion_lease_expires_at>clock_timestamp()
  AND (output_asset_id IS NULL OR output_asset_id=p_asset_id)
  AND (p_subtitle_asset_id IS NULL OR subtitle_asset_id IS NULL OR subtitle_asset_id=p_subtitle_asset_id);
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count=1;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.finish_workflow_dubbing_completion_v1(
 p_provider_project_id text,p_provider_language_id text,p_owner_id uuid,p_project_id uuid,p_worker text,p_claim_token uuid,
 p_state text,p_error_code text DEFAULT NULL,p_provider_revision integer DEFAULT NULL,p_output_revision integer DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
 IF p_state IS NULL OR p_state NOT IN ('processing','completed','reconciliation_required') THEN RAISE EXCEPTION 'WORKFLOW_DUBBING_STATE_INVALID' USING ERRCODE='22023'; END IF;
 UPDATE executive_visuals.workflow_dubbing_tasks SET state=p_state,
  completion_checkpoint=CASE WHEN p_state='completed' THEN 'settled' ELSE completion_checkpoint END,
  provider_revision=coalesce(p_provider_revision,provider_revision),output_revision=coalesce(p_output_revision,output_revision),
  last_error_code=CASE WHEN p_error_code IS NULL THEN NULL ELSE left(p_error_code,100) END,
  completion_claim_worker=CASE WHEN p_state='processing' THEN completion_claim_worker ELSE NULL END,
  completion_claim_token=CASE WHEN p_state='processing' THEN completion_claim_token ELSE NULL END,
  completion_lease_expires_at=CASE WHEN p_state='processing' THEN completion_lease_expires_at ELSE NULL END,
  updated_at=clock_timestamp()
 WHERE provider_project_id=p_provider_project_id AND provider_language_id=p_provider_language_id
  AND owner_id=p_owner_id AND project_id=p_project_id AND state IN ('processing','output_ingested')
  AND completion_claim_worker=p_worker AND completion_claim_token=p_claim_token
  AND completion_lease_expires_at>clock_timestamp()
  AND (p_state<>'completed' OR output_asset_id IS NOT NULL);
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count=1;
END;
$function$;


CREATE OR REPLACE FUNCTION executive_visuals.ingest_workflow_elevenlabs_dubbing_webhook_v1(
 p_event_hash text,p_event_type text,p_provider_project_id text,p_provider_language_id text,
 p_event_timestamp bigint,p_event_data jsonb
) RETURNS TABLE(accepted boolean,replayed boolean,event_id uuid)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_inserted integer; v_total integer; v_event_id uuid;
BEGIN
 IF p_event_hash IS NULL OR p_event_hash !~ '^[a-f0-9]{64}$'
  OR p_event_type IS NULL OR p_event_type NOT IN ('dubbing_project_ready','dubbing_project_failed','dubbing_language_completed','dubbing_language_failed')
  OR p_provider_project_id IS NULL OR p_provider_project_id !~ '^proj_[A-Za-z0-9_-]{8,120}$'
  OR p_event_timestamp IS NULL OR p_event_timestamp<=0
  OR p_event_data IS NULL OR jsonb_typeof(p_event_data)<>'object' OR octet_length(p_event_data::text)>8192
  OR (p_event_type LIKE 'dubbing_language_%' AND (p_provider_language_id IS NULL OR p_provider_language_id !~ '^lang_[A-Za-z0-9_-]{8,120}$')) THEN
  RAISE EXCEPTION 'WORKFLOW_DUBBING_WEBHOOK_INPUT_INVALID' USING ERRCODE='22023';
 END IF;
 WITH targets AS (
  SELECT t.* FROM executive_visuals.workflow_dubbing_tasks t
  WHERE t.provider='elevenlabs' AND t.provider_project_id=p_provider_project_id
   AND (p_provider_language_id IS NULL OR t.provider_language_id=p_provider_language_id)
 ), inserted AS (
  INSERT INTO executive_visuals.workflow_dubbing_webhook_inbox(
   provider,event_hash,event_type,provider_project_id,provider_language_id,owner_id,project_id,event_timestamp,event_data
  )
  SELECT 'elevenlabs',p_event_hash,p_event_type,p_provider_project_id,t.provider_language_id,
   t.owner_id,t.project_id,p_event_timestamp,p_event_data
  FROM targets t
  ON CONFLICT(provider,event_hash,provider_language_id) DO NOTHING
  RETURNING id
 )
 SELECT count(*)::integer,min(id) INTO v_inserted,v_event_id FROM inserted;
 SELECT count(*)::integer,min(id) INTO v_total,v_event_id
 FROM executive_visuals.workflow_dubbing_webhook_inbox
 WHERE provider='elevenlabs' AND event_hash=p_event_hash AND provider_project_id=p_provider_project_id;
 IF v_total=0 THEN RAISE EXCEPTION 'WORKFLOW_DUBBING_WEBHOOK_TARGET_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 RETURN QUERY SELECT true,(v_inserted=0),v_event_id;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.claim_workflow_elevenlabs_dubbing_webhook_v1(
 p_worker text,p_lease_seconds integer DEFAULT 90
) RETURNS TABLE(id uuid,claim_token uuid,owner_id uuid,project_id uuid,event_type text,
 provider_project_id text,provider_language_id text,attempt_count integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_event executive_visuals.workflow_dubbing_webhook_inbox%ROWTYPE;
BEGIN
 IF p_worker IS NULL OR char_length(btrim(p_worker)) NOT BETWEEN 1 AND 128
  OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 15 AND 900 THEN
  RAISE EXCEPTION 'WORKFLOW_DUBBING_WEBHOOK_CLAIM_INVALID' USING ERRCODE='22023';
 END IF;
 SELECT * INTO v_event FROM executive_visuals.workflow_dubbing_webhook_inbox
 WHERE (state='queued' AND available_at<=clock_timestamp())
  OR (state='processing' AND lease_expires_at<=clock_timestamp())
 ORDER BY received_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN; END IF;
 UPDATE executive_visuals.workflow_dubbing_webhook_inbox SET state='processing',attempt_count=attempt_count+1,
  claim_worker=p_worker,claim_token=gen_random_uuid(),lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),
  updated_at=clock_timestamp()
 WHERE workflow_dubbing_webhook_inbox.id=v_event.id
 RETURNING workflow_dubbing_webhook_inbox.id,workflow_dubbing_webhook_inbox.claim_token,
  workflow_dubbing_webhook_inbox.owner_id,workflow_dubbing_webhook_inbox.project_id,
  workflow_dubbing_webhook_inbox.event_type,workflow_dubbing_webhook_inbox.provider_project_id,
  workflow_dubbing_webhook_inbox.provider_language_id,workflow_dubbing_webhook_inbox.attempt_count
 INTO id,claim_token,owner_id,project_id,event_type,provider_project_id,provider_language_id,attempt_count;
 RETURN NEXT;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.renew_workflow_elevenlabs_dubbing_webhook_v1(
 p_event_id uuid,p_worker text,p_claim_token uuid,p_lease_seconds integer DEFAULT 90
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
 IF p_event_id IS NULL OR p_claim_token IS NULL OR p_worker IS NULL
  OR char_length(btrim(p_worker)) NOT BETWEEN 1 AND 128 OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 15 AND 900 THEN
  RAISE EXCEPTION 'WORKFLOW_DUBBING_WEBHOOK_RENEW_INVALID' USING ERRCODE='22023';
 END IF;
 UPDATE executive_visuals.workflow_dubbing_webhook_inbox SET
  lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),updated_at=clock_timestamp()
 WHERE id=p_event_id AND state='processing' AND claim_worker=p_worker AND claim_token=p_claim_token
  AND lease_expires_at>clock_timestamp();
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count=1;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.finish_workflow_elevenlabs_dubbing_webhook_v1(
 p_event_id uuid,p_worker text,p_claim_token uuid,p_state text,p_error_code text DEFAULT NULL,p_retry_seconds integer DEFAULT 0
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
 IF p_event_id IS NULL OR p_claim_token IS NULL OR p_worker IS NULL
  OR char_length(btrim(p_worker)) NOT BETWEEN 1 AND 128
  OR p_state IS NULL OR p_state NOT IN ('queued','processed','reconciliation_required')
  OR p_retry_seconds IS NULL OR p_retry_seconds NOT BETWEEN 0 AND 86400 THEN
  RAISE EXCEPTION 'WORKFLOW_DUBBING_WEBHOOK_FINISH_INVALID' USING ERRCODE='22023';
 END IF;
 UPDATE executive_visuals.workflow_dubbing_webhook_inbox SET state=p_state,
  available_at=CASE WHEN p_state='queued' THEN clock_timestamp()+make_interval(secs=>p_retry_seconds) ELSE available_at END,
  last_error_code=CASE WHEN p_error_code IS NULL THEN NULL ELSE left(p_error_code,100) END,
  claim_worker=NULL,claim_token=NULL,lease_expires_at=NULL,updated_at=clock_timestamp()
 WHERE id=p_event_id AND state='processing' AND claim_worker=p_worker AND claim_token=p_claim_token
  AND lease_expires_at>clock_timestamp();
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count=1;
END;
$function$;

REVOKE ALL ON executive_visuals.workflow_dubbing_tasks,executive_visuals.workflow_dubbing_webhook_inbox FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.register_workflow_dubbing_task_v1(uuid,uuid,text,uuid,uuid,uuid,text,text,text,text,numeric,text,numeric,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.get_workflow_dubbing_task_v1(text,text,uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.get_workflow_dubbing_task_by_node_v1(uuid,text,uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.claim_workflow_dubbing_completion_v1(text,text,uuid,uuid,text,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.renew_workflow_dubbing_completion_v1(text,text,uuid,uuid,text,uuid,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.checkpoint_workflow_dubbing_output_v1(text,text,uuid,uuid,text,uuid,uuid,uuid,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.finish_workflow_dubbing_completion_v1(text,text,uuid,uuid,text,uuid,text,text,integer,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.ingest_workflow_elevenlabs_dubbing_webhook_v1(text,text,text,text,bigint,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.claim_workflow_elevenlabs_dubbing_webhook_v1(text,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.renew_workflow_elevenlabs_dubbing_webhook_v1(uuid,text,uuid,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.finish_workflow_elevenlabs_dubbing_webhook_v1(uuid,text,uuid,text,text,integer) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION executive_visuals.register_workflow_dubbing_task_v1(uuid,uuid,text,uuid,uuid,uuid,text,text,text,text,numeric,text,numeric,text) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.get_workflow_dubbing_task_v1(text,text,uuid,uuid) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.get_workflow_dubbing_task_by_node_v1(uuid,text,uuid,uuid) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.claim_workflow_dubbing_completion_v1(text,text,uuid,uuid,text,integer) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.renew_workflow_dubbing_completion_v1(text,text,uuid,uuid,text,uuid,integer) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.checkpoint_workflow_dubbing_output_v1(text,text,uuid,uuid,text,uuid,uuid,uuid,text) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.finish_workflow_dubbing_completion_v1(text,text,uuid,uuid,text,uuid,text,text,integer,integer) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.ingest_workflow_elevenlabs_dubbing_webhook_v1(text,text,text,text,bigint,jsonb) TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.claim_workflow_elevenlabs_dubbing_webhook_v1(text,integer) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.renew_workflow_elevenlabs_dubbing_webhook_v1(uuid,text,uuid,integer) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.finish_workflow_elevenlabs_dubbing_webhook_v1(uuid,text,uuid,text,text,integer) TO executive_visuals_worker_login;

COMMIT;
