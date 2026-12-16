-- Disposable PostgreSQL integration checks for workflow-native ElevenLabs dubbing.
-- This script validates the actual installed schema and executable privilege boundary.
DO $$
DECLARE
  v_finish regprocedure;
  v_definition text;
BEGIN
  IF to_regclass('executive_visuals.workflow_dubbing_tasks') IS NULL THEN
    RAISE EXCEPTION 'WORKFLOW_DUBBING_TASK_TABLE_MISSING';
  END IF;
  IF to_regclass('executive_visuals.workflow_dubbing_webhook_inbox') IS NULL THEN
    RAISE EXCEPTION 'WORKFLOW_DUBBING_WEBHOOK_INBOX_MISSING';
  END IF;
  IF to_regclass('executive_visuals.workflow_asset_upload_reservations') IS NULL THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_UPLOAD_RESERVATIONS_MISSING';
  END IF;

  IF to_regclass('executive_visuals.ev_workflow_dubbing_one_active_language_task') IS NULL
    OR NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='executive_visuals'
      AND table_name='workflow_dubbing_tasks' AND column_name='billable_audio_seconds') THEN
    RAISE EXCEPTION 'WORKFLOW_DUBBING_REGENERATION_LEDGER_MISSING';
  END IF;

  v_finish := to_regprocedure('executive_visuals.finish_workflow_dubbing_completion_v1(text,text,uuid,uuid,text,uuid,text,text,integer,integer,numeric,text,text,text,text,text)');
  IF v_finish IS NULL THEN RAISE EXCEPTION 'WORKFLOW_DUBBING_EVIDENCE_FINISH_RPC_MISSING'; END IF;
  IF to_regprocedure('executive_visuals.finish_workflow_dubbing_completion_v1(text,text,uuid,uuid,text,uuid,text,text,integer,integer)') IS NOT NULL THEN
    RAISE EXCEPTION 'WORKFLOW_DUBBING_LEGACY_FINISH_RPC_STILL_EXPOSED';
  END IF;

  IF to_regprocedure('executive_visuals.register_workflow_dubbing_task_v1(uuid,uuid,text,uuid,uuid,uuid,text,text,text,text,numeric,text,numeric,text)') IS NULL
    OR to_regprocedure('executive_visuals.register_workflow_dubbing_task_v2(uuid,uuid,text,uuid,uuid,uuid,text,text,text,text,numeric,text,numeric,text,numeric)') IS NULL
    OR to_regprocedure('executive_visuals.get_workflow_dubbing_task_v1(text,text,uuid,uuid)') IS NULL
    OR to_regprocedure('executive_visuals.get_workflow_dubbing_task_by_node_v1(uuid,text,uuid,uuid)') IS NULL
    OR to_regprocedure('executive_visuals.claim_workflow_dubbing_completion_v1(text,text,uuid,uuid,text,integer)') IS NULL
    OR to_regprocedure('executive_visuals.renew_workflow_dubbing_completion_v1(text,text,uuid,uuid,text,uuid,integer)') IS NULL
    OR to_regprocedure('executive_visuals.checkpoint_workflow_dubbing_output_v1(text,text,uuid,uuid,text,uuid,uuid,uuid,text)') IS NULL
    OR to_regprocedure('executive_visuals.ingest_workflow_elevenlabs_dubbing_webhook_v1(text,text,text,text,bigint,jsonb)') IS NULL
    OR to_regprocedure('executive_visuals.claim_workflow_elevenlabs_dubbing_webhook_v1(text,integer)') IS NULL
    OR to_regprocedure('executive_visuals.renew_workflow_elevenlabs_dubbing_webhook_v1(uuid,text,uuid,integer)') IS NULL
    OR to_regprocedure('executive_visuals.finish_workflow_elevenlabs_dubbing_webhook_v1(uuid,text,uuid,text,text,integer)') IS NULL THEN
    RAISE EXCEPTION 'WORKFLOW_DUBBING_RPC_SET_INCOMPLETE';
  END IF;

  IF NOT has_function_privilege('executive_visuals_worker_login',v_finish,'EXECUTE')
    OR NOT has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.claim_workflow_dubbing_completion_v1(text,text,uuid,uuid,text,integer)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.register_workflow_dubbing_task_v2(uuid,uuid,text,uuid,uuid,uuid,text,text,text,text,numeric,text,numeric,text,numeric)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.get_workflow_dubbing_task_by_node_v1(uuid,text,uuid,uuid)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.claim_workflow_elevenlabs_dubbing_webhook_v1(text,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'WORKFLOW_DUBBING_WORKER_GRANTS_MISSING';
  END IF;

  IF NOT has_function_privilege('executive_visuals_api_login',
      'executive_visuals.ingest_workflow_elevenlabs_dubbing_webhook_v1(text,text,text,text,bigint,jsonb)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_api_login',
      'executive_visuals.reserve_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,jsonb,integer)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_api_login',
      'executive_visuals.complete_workflow_asset_upload_v1(uuid,uuid,uuid,text,text,bigint,text,text)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_api_login',
      'executive_visuals.cancel_workflow_asset_upload_v1(uuid,uuid,uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'WORKFLOW_DUBBING_API_GRANTS_MISSING';
  END IF;

  IF has_table_privilege('executive_visuals_api_login','executive_visuals.workflow_dubbing_tasks','SELECT')
    OR has_table_privilege('executive_visuals_worker_login','executive_visuals.workflow_dubbing_tasks','SELECT')
    OR has_table_privilege('executive_visuals_api_login','executive_visuals.workflow_dubbing_webhook_inbox','SELECT')
    OR has_table_privilege('executive_visuals_worker_login','executive_visuals.workflow_dubbing_webhook_inbox','SELECT')
    OR has_table_privilege('executive_visuals_api_login','executive_visuals.workflow_asset_upload_reservations','SELECT')
    OR has_table_privilege('executive_visuals_worker_login','executive_visuals.workflow_asset_upload_reservations','SELECT') THEN
    RAISE EXCEPTION 'WORKFLOW_DUBBING_DIRECT_TABLE_ACCESS_MUST_REMAIN_REVOKED';
  END IF;

  SELECT pg_get_constraintdef(c.oid) INTO v_definition
  FROM pg_constraint c
  WHERE c.conrelid='executive_visuals.workflow_dubbing_tasks'::regclass
    AND c.conname='ev_workflow_dubbing_completion_evidence_check';
  IF v_definition IS NULL OR position('actual_amount' in v_definition)=0
    OR position('evidence_reference' in v_definition)=0
    OR position('provider_task_id' in v_definition)=0 THEN
    RAISE EXCEPTION 'WORKFLOW_DUBBING_COMPLETION_EVIDENCE_CONSTRAINT_MISSING';
  END IF;

  SELECT pg_get_constraintdef(c.oid) INTO v_definition
  FROM pg_constraint c
  WHERE c.conrelid='executive_visuals.workflow_assets'::regclass
    AND c.conname='workflow_assets_media_type_check';
  IF v_definition IS NULL OR position('audio/flac' in v_definition)=0 THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_FLAC_MEDIA_TYPE_NOT_ALLOWED';
  END IF;
END;
$$;

SELECT 'workflow dubbing PostgreSQL migration and privilege integration passed' AS result;
