-- Batch 331: repeatable, financially distinct dubbing language regeneration.
-- Source-controlled only. Apply to the isolated staging database only after explicit approval.
BEGIN;

ALTER TABLE executive_visuals.workflow_dubbing_tasks
  ADD COLUMN IF NOT EXISTS billable_audio_seconds numeric(12,3)
    CHECK (billable_audio_seconds IS NULL OR billable_audio_seconds BETWEEN 0 AND 10800);

-- A provider language may have a completed creation task and later regeneration
-- tasks. Only one unfinished task may own its webhook/completion lease at a time.
ALTER TABLE executive_visuals.workflow_dubbing_tasks
  DROP CONSTRAINT IF EXISTS workflow_dubbing_tasks_provider_provider_project_id_provider_la;

CREATE UNIQUE INDEX IF NOT EXISTS ev_workflow_dubbing_one_active_language_task
  ON executive_visuals.workflow_dubbing_tasks(provider,provider_project_id,provider_language_id)
  WHERE state IN ('submitted','processing','output_ingested','reconciliation_required');

CREATE OR REPLACE FUNCTION executive_visuals.register_workflow_dubbing_task_v2(
 p_run_id uuid,p_job_id uuid,p_node_id text,p_owner_id uuid,p_project_id uuid,p_source_asset_id uuid,
 p_provider_project_id text,p_provider_language_id text,p_target_language text,
 p_source_language text,p_source_audio_seconds numeric,p_request_hash text,p_maximum_usd numeric,
 p_operation text,p_billable_audio_seconds numeric DEFAULT NULL
) RETURNS TABLE(task_id uuid,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_task_id uuid; v_replayed boolean; v_updated integer;
BEGIN
 IF (p_operation='dubbing.language.regenerate') IS DISTINCT FROM (p_billable_audio_seconds IS NOT NULL)
  OR (p_billable_audio_seconds IS NOT NULL AND (p_billable_audio_seconds NOT BETWEEN 0 AND 10800 OR
   p_source_audio_seconds IS NULL OR p_billable_audio_seconds>p_source_audio_seconds)) THEN
  RAISE EXCEPTION 'WORKFLOW_DUBBING_BILLABLE_USAGE_INVALID' USING ERRCODE='22023';
 END IF;
 SELECT registered.task_id,registered.replayed INTO v_task_id,v_replayed
 FROM executive_visuals.register_workflow_dubbing_task_v1(
  p_run_id,p_job_id,p_node_id,p_owner_id,p_project_id,p_source_asset_id,
  p_provider_project_id,p_provider_language_id,p_target_language,p_source_language,
  p_source_audio_seconds,p_request_hash,p_maximum_usd,p_operation
 ) registered;
 IF p_billable_audio_seconds IS NOT NULL THEN
  UPDATE executive_visuals.workflow_dubbing_tasks
  SET billable_audio_seconds=p_billable_audio_seconds,updated_at=clock_timestamp()
  WHERE id=v_task_id AND (billable_audio_seconds IS NULL OR billable_audio_seconds=p_billable_audio_seconds);
  GET DIAGNOSTICS v_updated=ROW_COUNT;
  IF v_updated<>1 THEN RAISE EXCEPTION 'WORKFLOW_DUBBING_BILLABLE_USAGE_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505'; END IF;
 END IF;
 RETURN QUERY SELECT v_task_id,v_replayed;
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
  'providerLanguageId',t.provider_language_id,'sourceAssetId',t.source_asset_id,'sourceLanguage',t.source_language,
  'reservationId',t.reservation_id,'maximumUsd',t.maximum_usd,'sourceAudioSeconds',t.source_audio_seconds,
  'billableAudioSeconds',t.billable_audio_seconds,'requestHash',t.request_hash,'operation',t.operation,'state',t.state,
  'outputAssetId',t.output_asset_id,'subtitleAssetId',t.subtitle_asset_id,
  'providerRevision',t.provider_revision,'outputRevision',t.output_revision,'targetLanguage',t.target_language,
  'actualAmount',t.actual_amount,'currency',t.currency,'evidenceType',t.evidence_type,
  'evidenceId',t.evidence_id,'evidenceReference',t.evidence_reference,'providerTaskId',t.provider_task_id
 )
 FROM executive_visuals.workflow_dubbing_tasks t
 WHERE t.provider='elevenlabs' AND t.provider_project_id=p_provider_project_id
  AND t.provider_language_id=p_provider_language_id AND t.owner_id=p_owner_id AND t.project_id=p_project_id
 ORDER BY CASE WHEN t.state IN ('submitted','processing','output_ingested','reconciliation_required') THEN 0 ELSE 1 END,
  t.created_at DESC,t.id DESC
 LIMIT 1;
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
  'providerLanguageId',t.provider_language_id,'sourceAssetId',t.source_asset_id,'sourceLanguage',t.source_language,
  'reservationId',t.reservation_id,'maximumUsd',t.maximum_usd,'sourceAudioSeconds',t.source_audio_seconds,
  'billableAudioSeconds',t.billable_audio_seconds,'requestHash',t.request_hash,'operation',t.operation,'state',t.state,
  'outputAssetId',t.output_asset_id,'subtitleAssetId',t.subtitle_asset_id,
  'providerRevision',t.provider_revision,'outputRevision',t.output_revision,'targetLanguage',t.target_language,
  'actualAmount',t.actual_amount,'currency',t.currency,'evidenceType',t.evidence_type,
  'evidenceId',t.evidence_id,'evidenceReference',t.evidence_reference,'providerTaskId',t.provider_task_id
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
 ORDER BY created_at DESC,id DESC
 LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN QUERY SELECT false,NULL::uuid,0,NULL::uuid,NULL::uuid; RETURN; END IF;
 UPDATE executive_visuals.workflow_dubbing_tasks SET state='processing',completion_claim_worker=p_worker,
  completion_claim_token=gen_random_uuid(),completion_lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),
  completion_attempt_count=completion_attempt_count+1,updated_at=clock_timestamp()
 WHERE id=v_task.id RETURNING * INTO v_task;
 RETURN QUERY SELECT true,v_task.completion_claim_token,v_task.completion_attempt_count,v_task.output_asset_id,v_task.subtitle_asset_id;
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
   AND t.state IN ('submitted','processing','output_ingested','reconciliation_required')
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

REVOKE ALL ON FUNCTION executive_visuals.register_workflow_dubbing_task_v2(uuid,uuid,text,uuid,uuid,uuid,text,text,text,text,numeric,text,numeric,text,numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION executive_visuals.register_workflow_dubbing_task_v2(uuid,uuid,text,uuid,uuid,uuid,text,text,text,text,numeric,text,numeric,text,numeric) TO executive_visuals_worker_login;

COMMIT;
