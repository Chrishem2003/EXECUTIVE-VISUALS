-- Batch 250: narrowly scoped, read-only provider budget approval resolution.
-- Source-controlled only. Never apply to a hosted database without separate approval.
BEGIN;

CREATE OR REPLACE FUNCTION executive_visuals.resolve_workflow_provider_budget_approval_v1(
  p_owner_id uuid,
  p_project_id uuid,
  p_provider text,
  p_model text,
  p_node_id text,
  p_request_hash text,
  p_currency text,
  p_estimated_amount numeric
) RETURNS TABLE(approval_id uuid, approved_max_amount numeric, expires_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
BEGIN
  IF p_owner_id IS NULL OR p_project_id IS NULL
    OR p_provider IS NULL OR char_length(btrim(p_provider)) NOT BETWEEN 1 AND 100
    OR p_model IS NULL OR char_length(btrim(p_model)) NOT BETWEEN 1 AND 160
    OR p_node_id IS NULL OR char_length(btrim(p_node_id)) NOT BETWEEN 1 AND 256
    OR p_request_hash IS NULL OR p_request_hash !~ '^[a-f0-9]{64}$'
    OR p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$'
    OR p_estimated_amount IS NULL OR p_estimated_amount <= 0
    OR p_estimated_amount > 1000000
    OR p_estimated_amount <> round(p_estimated_amount,6) THEN
    RAISE EXCEPTION 'WORKFLOW_BUDGET_APPROVAL_LOOKUP_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;

  RETURN QUERY
  SELECT a.id,a.approved_max_amount,a.expires_at
  FROM executive_visuals.workflow_provider_budget_approvals a
  JOIN executive_visuals.video_generation_budget_policies p
    ON p.owner_id=a.owner_id AND p.project_id=a.project_id
    AND p.provider=a.provider AND p.model=a.model
  WHERE a.owner_id=p_owner_id
    AND a.project_id=p_project_id
    AND a.provider=lower(btrim(p_provider))
    AND a.model=p_model
    AND a.node_id=p_node_id
    AND a.request_hash=p_request_hash
    AND a.currency=p_currency
    AND a.consumed_at IS NULL
    AND a.expires_at>statement_timestamp()
    AND a.approved_max_amount>=p_estimated_amount
    AND p.enabled
    AND p.currency=p_currency
    AND p.max_per_job_amount>=p_estimated_amount
    AND p.reserved_amount+p.spent_amount+p_estimated_amount<=p.spend_limit_amount
    AND (p.rolling_24h_request_limit=0 OR
      ((SELECT count(*) FROM executive_visuals.video_generation_usage_reservations u
        WHERE u.owner_id=p_owner_id AND u.provider=p.provider AND u.model=p.model
          AND u.created_at>statement_timestamp()-interval '24 hours')
       +(SELECT count(*) FROM executive_visuals.workflow_provider_budget_reservations w
        WHERE w.owner_id=p_owner_id AND w.provider=p.provider AND w.model=p.model
          AND w.created_at>statement_timestamp()-interval '24 hours'))<p.rolling_24h_request_limit)
  ORDER BY a.expires_at DESC,a.created_at DESC
  LIMIT 1;
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.resolve_workflow_provider_budget_approval_v1(
  uuid,uuid,text,text,text,text,text,numeric
) FROM PUBLIC, executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.resolve_workflow_provider_budget_approval_v1(
  uuid,uuid,text,text,text,text,text,numeric
) TO executive_visuals_api_login;

COMMIT;
