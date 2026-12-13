-- Batch 408: explicit, idempotent marking of ambiguous synchronous provider submissions.
-- Source-controlled only. Do not apply to hosted staging or production without explicit approval.
BEGIN;

CREATE FUNCTION executive_visuals.mark_workflow_provider_operation_reconciliation_required_v1(
  p_operation_id uuid,p_owner_id uuid,p_project_id uuid,p_error_code text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
  IF p_operation_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL
    OR p_error_code IS NULL OR p_error_code !~ '^[A-Z0-9_]{1,100}$' THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RECONCILIATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;

  UPDATE executive_visuals.workflow_provider_operations
  SET state='reconciliation_required',
      last_error_code=COALESCE(last_error_code,p_error_code),
      updated_at=clock_timestamp()
  WHERE id=p_operation_id AND owner_id=p_owner_id AND project_id=p_project_id
    AND state IN ('submitting','submitted','reconciliation_required');
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count=1;
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.mark_workflow_provider_operation_reconciliation_required_v1(uuid,uuid,uuid,text)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.mark_workflow_provider_operation_reconciliation_required_v1(uuid,uuid,uuid,text)
  TO executive_visuals_worker_login;

COMMENT ON FUNCTION executive_visuals.mark_workflow_provider_operation_reconciliation_required_v1(uuid,uuid,uuid,text) IS
  'Worker-only idempotent transition for ambiguous provider submissions; never retries or refunds a provider request.';

COMMIT;
