-- Batch 400: durable, tenant-scoped HeyGen video translation tasks.
-- Source-controlled only. Do not apply without isolated staging approval.
BEGIN;

CREATE TABLE executive_visuals.workflow_video_translation_tasks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 run_id uuid NOT NULL REFERENCES executive_visuals.workflow_runs(id) ON DELETE RESTRICT,
 job_id uuid NOT NULL REFERENCES executive_visuals.jobs(id) ON DELETE RESTRICT,
 node_id text NOT NULL CHECK (char_length(node_id) BETWEEN 1 AND 256),
 owner_id uuid NOT NULL,
 project_id uuid NOT NULL,
 source_asset_id uuid NOT NULL REFERENCES executive_visuals.workflow_assets(id) ON DELETE RESTRICT,
 reservation_id uuid NOT NULL REFERENCES executive_visuals.workflow_provider_budget_reservations(id) ON DELETE RESTRICT,
 provider text NOT NULL DEFAULT 'heygen' CHECK (provider='heygen'),
 provider_translation_id text NOT NULL CHECK (provider_translation_id ~ '^[A-Za-z0-9_-]{1,160}$'),
 target_language text NOT NULL CHECK (char_length(target_language) BETWEEN 1 AND 100),
 target_language_count integer NOT NULL CHECK (target_language_count BETWEEN 1 AND 12),
 source_video_seconds numeric(12,3) NOT NULL CHECK (source_video_seconds BETWEEN 2 AND 18000),
 request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
 maximum_usd numeric(14,6) NOT NULL CHECK (maximum_usd > 0),
 state text NOT NULL DEFAULT 'submitted' CHECK (state IN ('submitted','processing','output_ingested','completed','reconciliation_required')),
 available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 output_asset_id uuid REFERENCES executive_visuals.workflow_assets(id) ON DELETE RESTRICT,
 subtitle_asset_id uuid REFERENCES executive_visuals.workflow_assets(id) ON DELETE RESTRICT,
 completion_claim_worker text,
 completion_claim_token uuid,
 completion_lease_expires_at timestamptz,
 completion_attempt_count integer NOT NULL DEFAULT 0 CHECK (completion_attempt_count BETWEEN 0 AND 1000000),
 actual_amount numeric(14,6),
 currency text,
 evidence_type text,
 evidence_id text,
 evidence_reference text,
 provider_task_id text,
 node_settlement_id text,
 node_settlement_reference text,
 node_actual_amount numeric(14,6),
 node_settled_at timestamptz,
 last_error_code text,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(run_id,node_id,target_language),
 UNIQUE(provider,provider_translation_id),
 CHECK ((completion_claim_worker IS NULL)=(completion_claim_token IS NULL)),
 CHECK ((completion_claim_token IS NULL)=(completion_lease_expires_at IS NULL)),
 CHECK ((state='completed')=(output_asset_id IS NOT NULL AND actual_amount IS NOT NULL AND actual_amount>=0 AND
   currency='USD' AND evidence_type='provider_task_receipt' AND evidence_id IS NOT NULL AND
   evidence_reference IS NOT NULL AND provider_task_id IS NOT NULL AND node_settlement_id IS NOT NULL AND
   node_settlement_reference IS NOT NULL AND node_actual_amount IS NOT NULL AND node_actual_amount>=0 AND node_settled_at IS NOT NULL))
);
CREATE INDEX ev_workflow_video_translation_owner_created
 ON executive_visuals.workflow_video_translation_tasks(owner_id,project_id,created_at DESC);
CREATE INDEX ev_workflow_video_translation_completion_queue
 ON executive_visuals.workflow_video_translation_tasks(available_at,created_at,id)
 WHERE state IN ('submitted','processing','output_ingested','reconciliation_required');
CREATE INDEX ev_workflow_video_translation_completion_lease
 ON executive_visuals.workflow_video_translation_tasks(completion_lease_expires_at)
 WHERE state IN ('processing','output_ingested');

CREATE OR REPLACE FUNCTION executive_visuals.register_workflow_video_translation_task_v1(
 p_run_id uuid,p_job_id uuid,p_node_id text,p_owner_id uuid,p_project_id uuid,p_source_asset_id uuid,
 p_provider_translation_id text,p_target_language text,p_target_language_count integer,p_source_video_seconds numeric,p_request_hash text,p_maximum_usd numeric
) RETURNS TABLE(task_id uuid,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_id uuid; v_inserted integer; v_reservation_id uuid; v_reservation_count integer;
BEGIN
 IF p_run_id IS NULL OR p_job_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL OR p_source_asset_id IS NULL
  OR p_node_id IS NULL OR char_length(btrim(p_node_id)) NOT BETWEEN 1 AND 256
  OR p_provider_translation_id IS NULL OR p_provider_translation_id !~ '^[A-Za-z0-9_-]{1,160}$'
  OR p_target_language IS NULL OR char_length(btrim(p_target_language)) NOT BETWEEN 1 AND 100
  OR p_target_language_count IS NULL OR p_target_language_count NOT BETWEEN 1 AND 12
  OR p_source_video_seconds IS NULL OR p_source_video_seconds NOT BETWEEN 2 AND 18000
  OR p_request_hash IS NULL OR p_request_hash !~ '^[a-f0-9]{64}$'
  OR p_maximum_usd IS NULL OR p_maximum_usd<=0 THEN
  RAISE EXCEPTION 'WORKFLOW_VIDEO_TRANSLATION_TASK_INPUT_INVALID' USING ERRCODE='22023';
 END IF;
 SELECT count(*) INTO v_reservation_count
 FROM executive_visuals.workflow_provider_budget_reservations b
 WHERE b.run_id=p_run_id AND b.job_id=p_job_id AND b.node_id=p_node_id
  AND b.owner_id=p_owner_id AND b.project_id=p_project_id
  AND b.provider='heygen' AND b.model='video-translation'
  AND b.state='reserved' AND b.reserved_amount<=p_maximum_usd;
 IF v_reservation_count<>1 THEN
  RAISE EXCEPTION 'WORKFLOW_VIDEO_TRANSLATION_RESERVATION_AMBIGUOUS' USING ERRCODE='23514';
 END IF;
 SELECT b.id INTO v_reservation_id
 FROM executive_visuals.workflow_provider_budget_reservations b
 WHERE b.run_id=p_run_id AND b.job_id=p_job_id AND b.node_id=p_node_id
  AND b.owner_id=p_owner_id AND b.project_id=p_project_id
  AND b.provider='heygen' AND b.model='video-translation'
  AND b.state='reserved' AND b.reserved_amount<=p_maximum_usd
 LIMIT 1;
 IF EXISTS(SELECT 1 FROM executive_visuals.workflow_video_translation_tasks t
  WHERE t.run_id=p_run_id AND t.node_id=p_node_id AND
   (t.target_language_count<>p_target_language_count OR t.reservation_id<>v_reservation_id OR
    t.source_asset_id<>p_source_asset_id OR t.request_hash<>p_request_hash OR
    t.maximum_usd<>p_maximum_usd OR t.source_video_seconds<>p_source_video_seconds OR t.job_id<>p_job_id OR
    t.owner_id<>p_owner_id OR t.project_id<>p_project_id)) THEN
  RAISE EXCEPTION 'WORKFLOW_VIDEO_TRANSLATION_LANGUAGE_COUNT_CONFLICT' USING ERRCODE='23514';
 END IF;
 IF v_reservation_id IS NULL OR NOT EXISTS(
  SELECT 1 FROM executive_visuals.workflow_runs r
  JOIN executive_visuals.jobs j ON j.id=r.job_id
  JOIN executive_visuals.workflow_assets a ON a.id=p_source_asset_id
  WHERE r.id=p_run_id AND r.job_id=p_job_id AND r.owner_id=p_owner_id AND r.project_id=p_project_id
   AND j.id=p_job_id AND j.owner_id=p_owner_id AND j.project_id=p_project_id
   AND a.owner_id=p_owner_id AND a.project_id=p_project_id AND a.state='ready'
   AND a.media_type IN ('video/mp4','video/webm','video/quicktime')
 ) THEN RAISE EXCEPTION 'WORKFLOW_VIDEO_TRANSLATION_SCOPE_OR_RESERVATION_INVALID' USING ERRCODE='23514'; END IF;
 INSERT INTO executive_visuals.workflow_video_translation_tasks(
  run_id,job_id,node_id,owner_id,project_id,source_asset_id,reservation_id,provider_translation_id,
  target_language,target_language_count,source_video_seconds,request_hash,maximum_usd
 ) VALUES(
  p_run_id,p_job_id,p_node_id,p_owner_id,p_project_id,p_source_asset_id,v_reservation_id,p_provider_translation_id,
  p_target_language,p_target_language_count,p_source_video_seconds,p_request_hash,p_maximum_usd
 ) ON CONFLICT(run_id,node_id,target_language) DO NOTHING RETURNING id INTO v_id;
 GET DIAGNOSTICS v_inserted=ROW_COUNT;
 IF v_id IS NULL THEN
  SELECT id INTO v_id FROM executive_visuals.workflow_video_translation_tasks
  WHERE run_id=p_run_id AND node_id=p_node_id AND target_language=p_target_language
   AND owner_id=p_owner_id AND project_id=p_project_id AND provider_translation_id=p_provider_translation_id
   AND request_hash=p_request_hash AND reservation_id=v_reservation_id AND target_language_count=p_target_language_count;
  IF v_id IS NULL THEN RAISE EXCEPTION 'WORKFLOW_VIDEO_TRANSLATION_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505'; END IF;
 END IF;
 RETURN QUERY SELECT v_id,(v_inserted=0);
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.get_workflow_video_translation_tasks_by_node_v1(
 p_run_id uuid,p_node_id text,p_owner_id uuid,p_project_id uuid
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'id',t.id,'provider','heygen','providerTranslationId',t.provider_translation_id,'targetLanguage',t.target_language,
  'ownerId',t.owner_id,'projectScopeId',t.project_id,'runId',t.run_id,'jobId',t.job_id,'nodeId',t.node_id,
  'sourceAssetId',t.source_asset_id,'reservationId',t.reservation_id,'sourceVideoSeconds',t.source_video_seconds,'targetLanguageCount',t.target_language_count,
  'requestHash',t.request_hash,'maximumUsd',t.maximum_usd,'state',t.state,'outputAssetId',t.output_asset_id,
  'subtitleAssetId',t.subtitle_asset_id,'actualAmount',t.actual_amount,'currency',t.currency,
  'evidenceType',t.evidence_type,'evidenceId',t.evidence_id,'evidenceReference',t.evidence_reference,
  'providerTaskId',t.provider_task_id,'nodeSettlementId',t.node_settlement_id,'nodeSettlementReference',t.node_settlement_reference,'nodeActualAmount',t.node_actual_amount
 ) ORDER BY t.target_language),'[]'::jsonb)
 FROM executive_visuals.workflow_video_translation_tasks t
 WHERE t.run_id=p_run_id AND t.node_id=p_node_id AND t.owner_id=p_owner_id AND t.project_id=p_project_id;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.get_workflow_video_translation_task_v1(
 p_provider_translation_id text,p_owner_id uuid,p_project_id uuid
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
 SELECT jsonb_build_object(
  'id',t.id,'provider','heygen','providerTranslationId',t.provider_translation_id,'targetLanguage',t.target_language,
  'ownerId',t.owner_id,'projectScopeId',t.project_id,'runId',t.run_id,'jobId',t.job_id,'nodeId',t.node_id,
  'sourceAssetId',t.source_asset_id,'reservationId',t.reservation_id,'sourceVideoSeconds',t.source_video_seconds,'targetLanguageCount',t.target_language_count,
  'requestHash',t.request_hash,'maximumUsd',t.maximum_usd,'state',t.state,'outputAssetId',t.output_asset_id,
  'subtitleAssetId',t.subtitle_asset_id,'actualAmount',t.actual_amount,'currency',t.currency,
  'evidenceType',t.evidence_type,'evidenceId',t.evidence_id,'evidenceReference',t.evidence_reference,
  'providerTaskId',t.provider_task_id
 )
 FROM executive_visuals.workflow_video_translation_tasks t
 WHERE t.provider='heygen' AND t.provider_translation_id=p_provider_translation_id
  AND t.owner_id=p_owner_id AND t.project_id=p_project_id;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.claim_next_workflow_video_translation_completion_v1(
 p_worker text,p_lease_seconds integer DEFAULT 90
) RETURNS TABLE(task_id uuid,provider_translation_id text,owner_id uuid,project_id uuid,claim_token uuid,attempt_count integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_task executive_visuals.workflow_video_translation_tasks%ROWTYPE;
BEGIN
 IF p_worker IS NULL OR char_length(btrim(p_worker)) NOT BETWEEN 1 AND 128 OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 15 AND 900 THEN
  RAISE EXCEPTION 'WORKFLOW_VIDEO_TRANSLATION_CLAIM_ARGUMENTS_INVALID' USING ERRCODE='22023';
 END IF;
 SELECT * INTO v_task FROM executive_visuals.workflow_video_translation_tasks
 WHERE state IN ('submitted','processing','output_ingested')
  AND available_at<=clock_timestamp()
  AND (completion_claim_token IS NULL OR completion_lease_expires_at<=clock_timestamp())
 ORDER BY available_at,created_at,id FOR UPDATE SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 UPDATE executive_visuals.workflow_video_translation_tasks SET state='processing',completion_claim_worker=p_worker,
  completion_claim_token=gen_random_uuid(),completion_lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),
  completion_attempt_count=completion_attempt_count+1,updated_at=clock_timestamp()
 WHERE id=v_task.id RETURNING * INTO v_task;
 RETURN QUERY SELECT v_task.id,v_task.provider_translation_id,v_task.owner_id,v_task.project_id,
  v_task.completion_claim_token,v_task.completion_attempt_count;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.claim_workflow_video_translation_completion_v1(
 p_provider_translation_id text,p_owner_id uuid,p_project_id uuid,p_worker text,p_lease_seconds integer DEFAULT 90
) RETURNS TABLE(claimed boolean,task_id uuid,claim_token uuid,attempt_count integer,output_asset_id uuid,subtitle_asset_id uuid)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_task executive_visuals.workflow_video_translation_tasks%ROWTYPE;
BEGIN
 IF p_worker IS NULL OR char_length(btrim(p_worker)) NOT BETWEEN 1 AND 128 OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 15 AND 900 THEN
  RAISE EXCEPTION 'WORKFLOW_VIDEO_TRANSLATION_LEASE_ARGUMENTS_INVALID' USING ERRCODE='22023';
 END IF;
 SELECT * INTO v_task FROM executive_visuals.workflow_video_translation_tasks
 WHERE provider='heygen' AND provider_translation_id=p_provider_translation_id AND owner_id=p_owner_id AND project_id=p_project_id
  AND state IN ('submitted','processing','output_ingested')
  AND (completion_claim_token IS NULL OR completion_lease_expires_at<=clock_timestamp())
 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN QUERY SELECT false,NULL::uuid,NULL::uuid,0,NULL::uuid,NULL::uuid; RETURN; END IF;
 UPDATE executive_visuals.workflow_video_translation_tasks SET state='processing',completion_claim_worker=p_worker,
  completion_claim_token=gen_random_uuid(),completion_lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),
  completion_attempt_count=completion_attempt_count+1,updated_at=clock_timestamp()
 WHERE id=v_task.id RETURNING * INTO v_task;
 RETURN QUERY SELECT true,v_task.id,v_task.completion_claim_token,v_task.completion_attempt_count,v_task.output_asset_id,v_task.subtitle_asset_id;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.renew_workflow_video_translation_completion_v1(
 p_task_id uuid,p_owner_id uuid,p_project_id uuid,p_worker text,p_claim_token uuid,p_lease_seconds integer DEFAULT 90
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
 IF p_worker IS NULL OR char_length(btrim(p_worker)) NOT BETWEEN 1 AND 128 OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 15 AND 900 THEN
  RAISE EXCEPTION 'WORKFLOW_VIDEO_TRANSLATION_RENEW_ARGUMENTS_INVALID' USING ERRCODE='22023';
 END IF;
 UPDATE executive_visuals.workflow_video_translation_tasks SET completion_lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),updated_at=clock_timestamp()
 WHERE id=p_task_id AND owner_id=p_owner_id AND project_id=p_project_id AND state IN ('processing','output_ingested')
  AND completion_claim_worker=p_worker AND completion_claim_token=p_claim_token AND completion_lease_expires_at>clock_timestamp();
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count=1;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.checkpoint_workflow_video_translation_output_v1(
 p_task_id uuid,p_owner_id uuid,p_project_id uuid,p_worker text,p_claim_token uuid,p_asset_id uuid,
 p_subtitle_asset_id uuid DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
 IF p_task_id IS NULL OR p_asset_id IS NULL OR NOT EXISTS(
  SELECT 1 FROM executive_visuals.workflow_assets a WHERE a.id=p_asset_id AND a.owner_id=p_owner_id AND a.project_id=p_project_id AND a.state='ready'
   AND a.media_type IN ('video/mp4','video/webm','video/quicktime')
 ) OR (p_subtitle_asset_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM executive_visuals.workflow_assets a WHERE a.id=p_subtitle_asset_id AND a.owner_id=p_owner_id AND a.project_id=p_project_id AND a.state='ready'
   AND a.media_type IN ('text/vtt','application/x-subrip','text/plain')
 )) THEN
  RAISE EXCEPTION 'WORKFLOW_VIDEO_TRANSLATION_OUTPUT_SCOPE_INVALID' USING ERRCODE='23514';
 END IF;
 UPDATE executive_visuals.workflow_video_translation_tasks SET state='output_ingested',output_asset_id=p_asset_id,
  subtitle_asset_id=coalesce(p_subtitle_asset_id,subtitle_asset_id),updated_at=clock_timestamp()
 WHERE id=p_task_id AND owner_id=p_owner_id AND project_id=p_project_id AND state IN ('processing','output_ingested')
  AND completion_claim_worker=p_worker AND completion_claim_token=p_claim_token AND completion_lease_expires_at>clock_timestamp();
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count=1;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.finish_workflow_video_translation_completion_v1(
 p_task_id uuid,p_owner_id uuid,p_project_id uuid,p_worker text,p_claim_token uuid,p_state text,p_error_code text DEFAULT NULL,
 p_actual_amount numeric DEFAULT NULL,p_currency text DEFAULT NULL,p_evidence_type text DEFAULT NULL,
 p_evidence_id text DEFAULT NULL,p_evidence_reference text DEFAULT NULL,p_provider_task_id text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
 IF p_state IS NULL OR p_state NOT IN ('processing','output_ingested','reconciliation_required') THEN
  RAISE EXCEPTION 'WORKFLOW_VIDEO_TRANSLATION_STATE_INVALID' USING ERRCODE='22023';
 END IF;
 IF p_state='output_ingested' AND (
  p_actual_amount IS NULL OR p_actual_amount<0 OR p_currency IS DISTINCT FROM 'USD' OR p_evidence_type IS DISTINCT FROM 'provider_task_receipt' OR
  p_evidence_id IS NULL OR char_length(btrim(p_evidence_id)) NOT BETWEEN 1 AND 256 OR
  p_evidence_reference IS NULL OR char_length(btrim(p_evidence_reference)) NOT BETWEEN 1 AND 1000 OR
  p_provider_task_id IS NULL OR char_length(btrim(p_provider_task_id)) NOT BETWEEN 1 AND 256
 ) THEN RAISE EXCEPTION 'WORKFLOW_VIDEO_TRANSLATION_SETTLEMENT_EVIDENCE_INVALID' USING ERRCODE='23514'; END IF;
 IF p_state<>'output_ingested' AND (p_actual_amount IS NOT NULL OR p_currency IS NOT NULL OR p_evidence_type IS NOT NULL OR
  p_evidence_id IS NOT NULL OR p_evidence_reference IS NOT NULL OR p_provider_task_id IS NOT NULL) THEN
  RAISE EXCEPTION 'WORKFLOW_VIDEO_TRANSLATION_NONTERMINAL_EVIDENCE_INVALID' USING ERRCODE='23514';
 END IF;
 UPDATE executive_visuals.workflow_video_translation_tasks SET state=p_state,
  available_at=CASE WHEN p_state='processing' THEN clock_timestamp()+interval '30 seconds'
   WHEN p_state='output_ingested' THEN clock_timestamp()+interval '30 seconds' ELSE available_at END,
  actual_amount=p_actual_amount,currency=p_currency,evidence_type=p_evidence_type,evidence_id=p_evidence_id,
  evidence_reference=p_evidence_reference,provider_task_id=p_provider_task_id,
  last_error_code=CASE WHEN p_error_code IS NULL THEN NULL ELSE left(p_error_code,100) END,
  completion_claim_worker=CASE WHEN p_state='output_ingested' THEN completion_claim_worker ELSE NULL END,
  completion_claim_token=CASE WHEN p_state='output_ingested' THEN completion_claim_token ELSE NULL END,
  completion_lease_expires_at=CASE WHEN p_state='output_ingested' THEN completion_lease_expires_at ELSE NULL END,
  updated_at=clock_timestamp()
 WHERE id=p_task_id AND owner_id=p_owner_id AND project_id=p_project_id
  AND state IN ('processing','output_ingested') AND completion_claim_worker=p_worker AND completion_claim_token=p_claim_token
  AND completion_lease_expires_at>clock_timestamp()
  AND (p_state<>'output_ingested' OR (output_asset_id IS NOT NULL AND p_actual_amount<=maximum_usd));
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count=1;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.finish_workflow_video_translation_node_settlement_v1(
 p_run_id uuid,p_node_id text,p_owner_id uuid,p_project_id uuid,p_settlement_id text,
 p_settlement_reference text,p_node_actual_amount numeric,p_currency text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer; v_expected integer; v_reservation_id uuid; v_actual numeric; v_reserved numeric;
BEGIN
 IF p_run_id IS NULL OR p_node_id IS NULL OR char_length(btrim(p_node_id)) NOT BETWEEN 1 AND 256 OR
  p_owner_id IS NULL OR p_project_id IS NULL OR p_settlement_id IS NULL OR char_length(btrim(p_settlement_id)) NOT BETWEEN 1 AND 256 OR
  p_settlement_reference IS NULL OR char_length(btrim(p_settlement_reference)) NOT BETWEEN 1 AND 1000 OR
  p_node_actual_amount IS NULL OR p_node_actual_amount<0 OR p_currency IS DISTINCT FROM 'USD' THEN
  RAISE EXCEPTION 'WORKFLOW_VIDEO_TRANSLATION_NODE_SETTLEMENT_INVALID' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_run_id::text||':'||p_node_id,0));
 SELECT count(*),max(target_language_count),sum(actual_amount)
 INTO v_count,v_expected,v_actual
 FROM executive_visuals.workflow_video_translation_tasks
 WHERE run_id=p_run_id AND node_id=p_node_id AND owner_id=p_owner_id AND project_id=p_project_id
  AND state IN ('output_ingested','completed');
 SELECT reservation_id INTO v_reservation_id FROM executive_visuals.workflow_video_translation_tasks
 WHERE run_id=p_run_id AND node_id=p_node_id AND owner_id=p_owner_id AND project_id=p_project_id LIMIT 1;
 IF v_count=0 OR v_count<>v_expected OR EXISTS(
  SELECT 1 FROM executive_visuals.workflow_video_translation_tasks t
  WHERE t.run_id=p_run_id AND t.node_id=p_node_id AND t.owner_id=p_owner_id AND t.project_id=p_project_id
   AND (t.state NOT IN ('output_ingested','completed') OR t.reservation_id<>v_reservation_id OR t.target_language_count<>v_expected)
 ) THEN RETURN false; END IF;
 SELECT reserved_amount INTO v_reserved FROM executive_visuals.workflow_provider_budget_reservations WHERE id=v_reservation_id;
 IF v_reserved IS NULL OR v_actual IS NULL OR v_actual>v_reserved+0.000001 OR abs(v_actual-p_node_actual_amount)>0.000001 THEN
  RAISE EXCEPTION 'WORKFLOW_VIDEO_TRANSLATION_NODE_COST_EXCEEDS_RESERVATION' USING ERRCODE='23514';
 END IF;
 IF EXISTS(SELECT 1 FROM executive_visuals.workflow_video_translation_tasks
  WHERE run_id=p_run_id AND node_id=p_node_id AND owner_id=p_owner_id AND project_id=p_project_id AND state='completed'
   AND (node_settlement_id<>p_settlement_id OR node_settlement_reference<>p_settlement_reference OR abs(node_actual_amount-p_node_actual_amount)>0.000001)
 ) THEN RAISE EXCEPTION 'WORKFLOW_VIDEO_TRANSLATION_NODE_SETTLEMENT_CONFLICT' USING ERRCODE='23505'; END IF;
 UPDATE executive_visuals.workflow_video_translation_tasks SET state='completed',
  node_settlement_id=p_settlement_id,node_settlement_reference=p_settlement_reference,
  node_actual_amount=p_node_actual_amount,node_settled_at=clock_timestamp(),
  completion_claim_worker=NULL,completion_claim_token=NULL,completion_lease_expires_at=NULL,updated_at=clock_timestamp()
 WHERE run_id=p_run_id AND node_id=p_node_id AND owner_id=p_owner_id AND project_id=p_project_id AND state='output_ingested';
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN true;
END;
$function$;

REVOKE ALL ON executive_visuals.workflow_video_translation_tasks FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.register_workflow_video_translation_task_v1(uuid,uuid,text,uuid,uuid,uuid,text,text,integer,numeric,text,numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.get_workflow_video_translation_tasks_by_node_v1(uuid,text,uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.get_workflow_video_translation_task_v1(text,uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.claim_next_workflow_video_translation_completion_v1(text,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.claim_workflow_video_translation_completion_v1(text,uuid,uuid,text,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.renew_workflow_video_translation_completion_v1(uuid,uuid,uuid,text,uuid,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.checkpoint_workflow_video_translation_output_v1(uuid,uuid,uuid,text,uuid,uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.finish_workflow_video_translation_completion_v1(uuid,uuid,uuid,text,uuid,text,text,numeric,text,text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.finish_workflow_video_translation_node_settlement_v1(uuid,text,uuid,uuid,text,text,numeric,text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION executive_visuals.register_workflow_video_translation_task_v1(uuid,uuid,text,uuid,uuid,uuid,text,text,integer,numeric,text,numeric) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.get_workflow_video_translation_tasks_by_node_v1(uuid,text,uuid,uuid) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.get_workflow_video_translation_task_v1(text,uuid,uuid) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.claim_next_workflow_video_translation_completion_v1(text,integer) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.claim_workflow_video_translation_completion_v1(text,uuid,uuid,text,integer) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.renew_workflow_video_translation_completion_v1(uuid,uuid,uuid,text,uuid,integer) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.checkpoint_workflow_video_translation_output_v1(uuid,uuid,uuid,text,uuid,uuid,uuid) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.finish_workflow_video_translation_completion_v1(uuid,uuid,uuid,text,uuid,text,text,numeric,text,text,text,text,text) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.finish_workflow_video_translation_node_settlement_v1(uuid,text,uuid,uuid,text,text,numeric,text) TO executive_visuals_worker_login;

COMMIT;
