-- Batch 394: persist authoritative dubbing cost evidence on the task before workflow replay.
-- Source-controlled only; do not apply without isolated staging approval.
BEGIN;

UPDATE executive_visuals.workflow_dubbing_tasks SET state='reconciliation_required',completion_checkpoint='outputs_ingested',completion_claim_worker=NULL,completion_claim_token=NULL,completion_lease_expires_at=NULL,last_error_code='DUBBING_COMPLETION_EVIDENCE_MIGRATION_REQUIRED' WHERE state='completed';

ALTER TABLE executive_visuals.workflow_dubbing_tasks
 ADD COLUMN actual_amount numeric(14,6),
 ADD COLUMN currency text,
 ADD COLUMN evidence_type text,
 ADD COLUMN evidence_id text,
 ADD COLUMN evidence_reference text,
 ADD COLUMN provider_task_id text,
 ADD CONSTRAINT ev_workflow_dubbing_completion_evidence_check CHECK (
  (state='completed') =
  (actual_amount IS NOT NULL AND actual_amount>=0 AND currency='USD'
   AND evidence_type='provider_task_receipt'
   AND evidence_id IS NOT NULL AND char_length(evidence_id) BETWEEN 1 AND 256
   AND evidence_reference IS NOT NULL AND char_length(evidence_reference) BETWEEN 1 AND 1000
   AND provider_task_id IS NOT NULL AND char_length(provider_task_id) BETWEEN 1 AND 256
   AND actual_amount<=maximum_usd)
 );

DROP FUNCTION executive_visuals.finish_workflow_dubbing_completion_v1(text,text,uuid,uuid,text,uuid,text,text,integer,integer);

CREATE FUNCTION executive_visuals.finish_workflow_dubbing_completion_v1(
 p_provider_project_id text,p_provider_language_id text,p_owner_id uuid,p_project_id uuid,p_worker text,p_claim_token uuid,
 p_state text,p_error_code text DEFAULT NULL,p_provider_revision integer DEFAULT NULL,p_output_revision integer DEFAULT NULL,
 p_actual_amount numeric DEFAULT NULL,p_currency text DEFAULT NULL,p_evidence_type text DEFAULT NULL,
 p_evidence_id text DEFAULT NULL,p_evidence_reference text DEFAULT NULL,p_provider_task_id text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer; v_task executive_visuals.workflow_dubbing_tasks%ROWTYPE;
BEGIN
 IF p_state IS NULL OR p_state NOT IN ('processing','completed','reconciliation_required') THEN
  RAISE EXCEPTION 'WORKFLOW_DUBBING_STATE_INVALID' USING ERRCODE='22023';
 END IF;
 IF p_state='completed' AND (
  p_actual_amount IS NULL OR p_actual_amount<0 OR p_currency IS NULL OR p_currency<>'USD' OR
  p_evidence_type IS NULL OR p_evidence_type<>'provider_task_receipt' OR p_evidence_id IS NULL OR char_length(btrim(p_evidence_id)) NOT BETWEEN 1 AND 256 OR
  p_evidence_reference IS NULL OR char_length(btrim(p_evidence_reference)) NOT BETWEEN 1 AND 1000 OR
  p_provider_task_id IS NULL OR char_length(btrim(p_provider_task_id)) NOT BETWEEN 1 AND 256
 ) THEN RAISE EXCEPTION 'WORKFLOW_DUBBING_SETTLEMENT_EVIDENCE_INVALID' USING ERRCODE='23514'; END IF;
 IF p_state<>'completed' AND (p_actual_amount IS NOT NULL OR p_currency IS NOT NULL OR p_evidence_type IS NOT NULL OR p_evidence_id IS NOT NULL OR p_evidence_reference IS NOT NULL OR p_provider_task_id IS NOT NULL) THEN
  RAISE EXCEPTION 'WORKFLOW_DUBBING_NONTERMINAL_EVIDENCE_INVALID' USING ERRCODE='23514';
 END IF;
 UPDATE executive_visuals.workflow_dubbing_tasks SET state=p_state,
  completion_checkpoint=CASE WHEN p_state='completed' THEN 'settled' ELSE completion_checkpoint END,
  provider_revision=coalesce(p_provider_revision,provider_revision),output_revision=coalesce(p_output_revision,output_revision),
  last_error_code=CASE WHEN p_error_code IS NULL THEN NULL ELSE left(p_error_code,100) END,
  actual_amount=p_actual_amount,currency=p_currency,evidence_type=p_evidence_type,evidence_id=p_evidence_id,
  evidence_reference=p_evidence_reference,provider_task_id=p_provider_task_id,
  completion_claim_worker=CASE WHEN p_state='processing' THEN completion_claim_worker ELSE NULL END,
  completion_claim_token=CASE WHEN p_state='processing' THEN completion_claim_token ELSE NULL END,
  completion_lease_expires_at=CASE WHEN p_state='processing' THEN completion_lease_expires_at ELSE NULL END,
  updated_at=clock_timestamp()
 WHERE provider_project_id=p_provider_project_id AND provider_language_id=p_provider_language_id
  AND owner_id=p_owner_id AND project_id=p_project_id AND state IN ('processing','output_ingested')
  AND completion_claim_worker=p_worker AND completion_claim_token=p_claim_token
  AND completion_lease_expires_at>clock_timestamp()
  AND (p_state<>'completed' OR (output_asset_id IS NOT NULL AND p_actual_amount<=maximum_usd));
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count=1;
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.finish_workflow_dubbing_completion_v1(text,text,uuid,uuid,text,uuid,text,text,integer,integer,numeric,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION executive_visuals.finish_workflow_dubbing_completion_v1(text,text,uuid,uuid,text,uuid,text,text,integer,integer,numeric,text,text,text,text,text) TO executive_visuals_worker_login;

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
  'providerRevision',t.provider_revision,'outputRevision',t.output_revision,
  'actualAmount',t.actual_amount,'currency',t.currency,'evidenceType',t.evidence_type,
  'evidenceId',t.evidence_id,'evidenceReference',t.evidence_reference,'providerTaskId',t.provider_task_id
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
  'providerRevision',t.provider_revision,'outputRevision',t.output_revision,'targetLanguage',t.target_language,
  'actualAmount',t.actual_amount,'currency',t.currency,'evidenceType',t.evidence_type,
  'evidenceId',t.evidence_id,'evidenceReference',t.evidence_reference,'providerTaskId',t.provider_task_id
 )
 FROM executive_visuals.workflow_dubbing_tasks t
 WHERE t.run_id=p_run_id AND t.node_id=p_node_id AND t.owner_id=p_owner_id AND t.project_id=p_project_id;
$function$;

COMMIT;
