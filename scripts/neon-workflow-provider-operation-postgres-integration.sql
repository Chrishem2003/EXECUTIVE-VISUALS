-- Disposable PostgreSQL integration checks for durable workflow provider operations.
-- Also asserts that the HeyGen translation migration is applied in the same execution schema.
DO $$
DECLARE
  v_begin regprocedure;
  v_definition text;
BEGIN
  IF to_regclass('executive_visuals.workflow_video_translation_tasks') IS NULL
    OR to_regprocedure('executive_visuals.claim_next_workflow_video_translation_completion_v1(text,integer)') IS NULL
    OR to_regprocedure('executive_visuals.finish_workflow_video_translation_node_settlement_v1(uuid,text,uuid,uuid,text,text,numeric,text)') IS NULL THEN
    RAISE EXCEPTION 'WORKFLOW_HEYGEN_TRANSLATION_MIGRATION_NOT_APPLIED';
  END IF;

  IF to_regclass('executive_visuals.workflow_provider_operations') IS NULL THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_TABLE_MISSING';
  END IF;
  v_begin := to_regprocedure('executive_visuals.begin_workflow_provider_operation_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric,jsonb)');
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='executive_visuals'
    AND table_name='workflow_provider_operations' AND column_name='rate_card_snapshot') THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RATE_CARD_SNAPSHOT_COLUMN_MISSING';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conname='workflow_provider_operations_operation_check'
      AND c.conrelid='executive_visuals.workflow_provider_operations'::regclass
      AND pg_get_constraintdef(c.oid) LIKE '%timeline_render%'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conname='ev_workflow_provider_operation_rate_card_snapshot_check'
      AND c.conrelid='executive_visuals.workflow_provider_operations'::regclass
      AND pg_get_constraintdef(c.oid) LIKE '%render_second%'
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_INTERNAL_FFMPEG_COMPUTE_SCHEMA_NOT_APPLIED';
  END IF;

  IF v_begin IS NULL
    OR to_regprocedure('executive_visuals.mark_workflow_provider_operation_submitting_v1(uuid,uuid,uuid,text)') IS NULL
    OR to_regprocedure('executive_visuals.record_workflow_provider_operation_submission_v1(uuid,uuid,uuid,text,jsonb)') IS NULL
    OR to_regprocedure('executive_visuals.complete_workflow_provider_operation_v1(uuid,uuid,uuid,jsonb)') IS NULL
    OR to_regprocedure('executive_visuals.get_workflow_provider_operation_v1(uuid,text,uuid,uuid,text,text)') IS NULL
    OR to_regprocedure('executive_visuals.mark_workflow_provider_operation_reconciliation_required_v1(uuid,uuid,uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RPC_SET_INCOMPLETE';
  END IF;

  IF NOT has_function_privilege('executive_visuals_worker_login',v_begin,'EXECUTE')
    OR NOT has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.mark_workflow_provider_operation_submitting_v1(uuid,uuid,uuid,text)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.record_workflow_provider_operation_submission_v1(uuid,uuid,uuid,text,jsonb)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.complete_workflow_provider_operation_v1(uuid,uuid,uuid,jsonb)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.get_workflow_provider_operation_v1(uuid,text,uuid,uuid,text,text)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.mark_workflow_provider_operation_reconciliation_required_v1(uuid,uuid,uuid,text)','EXECUTE') THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_WORKER_GRANTS_MISSING';
  END IF;

  IF has_function_privilege('executive_visuals_api_login',v_begin,'EXECUTE')
    OR has_function_privilege('executive_visuals_api_login',
      'executive_visuals.mark_workflow_provider_operation_submitting_v1(uuid,uuid,uuid,text)','EXECUTE')
    OR has_function_privilege('executive_visuals_api_login',
      'executive_visuals.complete_workflow_provider_operation_v1(uuid,uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('executive_visuals_api_login',
      'executive_visuals.mark_workflow_provider_operation_reconciliation_required_v1(uuid,uuid,uuid,text)','EXECUTE') THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_API_GRANTS_MUST_REMAIN_REVOKED';
  END IF;

  IF has_table_privilege('executive_visuals_api_login','executive_visuals.workflow_provider_operations','SELECT')
    OR has_table_privilege('executive_visuals_worker_login','executive_visuals.workflow_provider_operations','SELECT')
    OR has_table_privilege('executive_visuals_api_login','executive_visuals.workflow_provider_operations','INSERT')
    OR has_table_privilege('executive_visuals_worker_login','executive_visuals.workflow_provider_operations','INSERT') THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_DIRECT_TABLE_ACCESS_MUST_REMAIN_REVOKED';
  END IF;

  IF to_regprocedure('executive_visuals.get_workflow_dubbing_financial_evidence_v1(uuid,text,uuid,uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'WORKFLOW_DUBBING_FINANCIAL_EVIDENCE_RPC_MISSING';
  END IF;
  IF NOT has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.get_workflow_dubbing_financial_evidence_v1(uuid,text,uuid,uuid,uuid)','EXECUTE')
    OR has_function_privilege('executive_visuals_api_login',
      'executive_visuals.get_workflow_dubbing_financial_evidence_v1(uuid,text,uuid,uuid,uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'WORKFLOW_DUBBING_FINANCIAL_EVIDENCE_GRANTS_INVALID';
  END IF;
  IF has_table_privilege('executive_visuals_api_login','executive_visuals.workflow_financial_quotes','SELECT')
    OR has_table_privilege('executive_visuals_worker_login','executive_visuals.workflow_financial_quotes','SELECT')
    OR has_table_privilege('executive_visuals_api_login','executive_visuals.workflow_provider_budget_reservations','SELECT')
    OR has_table_privilege('executive_visuals_worker_login','executive_visuals.workflow_provider_budget_reservations','SELECT') THEN
    RAISE EXCEPTION 'WORKFLOW_DUBBING_FINANCIAL_EVIDENCE_DIRECT_TABLE_ACCESS_MUST_REMAIN_REVOKED';
  END IF;

  SELECT pg_get_functiondef(v_begin) INTO v_definition;
  IF position('workflow_provider_budget_reservations' in v_definition)=0
    OR position('workflow_provider_budget_approvals' in v_definition)=0
    OR position('request_hash' in v_definition)=0
    OR position('expires_at' in v_definition)=0
    OR position('rate_card_snapshot' in v_definition)=0
    OR position('timeline_render' in v_definition)=0
    OR position('render_second' in v_definition)=0
    OR position($q$p_provider<>'ffmpeg'$q$ in v_definition)=0
    OR position($q$p_model<>'cloud-timeline-renderer'$q$ in v_definition)=0 THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_APPROVAL_BINDING_MISSING';
  END IF;
END;
$$;

SELECT 'workflow provider operation PostgreSQL migration and privilege integration passed' AS result;
