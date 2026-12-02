BEGIN;

ALTER TABLE executive_visuals.workflow_provider_budget_approvals
  ADD COLUMN IF NOT EXISTS approval_key text;

UPDATE executive_visuals.workflow_provider_budget_approvals
SET approval_key='legacy:'||id::text
WHERE approval_key IS NULL;

ALTER TABLE executive_visuals.workflow_provider_budget_approvals
  ALTER COLUMN approval_key SET NOT NULL;

ALTER TABLE executive_visuals.workflow_provider_budget_approvals
  ADD CONSTRAINT workflow_provider_budget_approval_key_check
  CHECK (char_length(approval_key) BETWEEN 1 AND 180 AND approval_key ~ '^[A-Za-z0-9._:-]+$');

CREATE UNIQUE INDEX IF NOT EXISTS ev_workflow_budget_approvals_idempotency
  ON executive_visuals.workflow_provider_budget_approvals(owner_id,approval_key);

CREATE OR REPLACE FUNCTION executive_visuals.guard_workflow_budget_approval_mutation_v1()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_APPROVAL_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  IF ROW(NEW.id,NEW.owner_id,NEW.approved_by,NEW.project_id,NEW.provider,NEW.model,
      NEW.node_id,NEW.request_hash,NEW.currency,NEW.approved_max_amount,
      NEW.approval_note,NEW.approval_key,NEW.expires_at,NEW.created_at)
     IS DISTINCT FROM
     ROW(OLD.id,OLD.owner_id,OLD.approved_by,OLD.project_id,OLD.provider,OLD.model,
      OLD.node_id,OLD.request_hash,OLD.currency,OLD.approved_max_amount,
      OLD.approval_note,OLD.approval_key,OLD.expires_at,OLD.created_at)
    OR OLD.consumed_at IS NOT NULL OR NEW.consumed_at IS NULL THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_APPROVAL_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$function$;

DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='executive_visuals_finance_login') THEN
    CREATE ROLE executive_visuals_finance_login LOGIN;
  END IF;
END;
$role$;

GRANT USAGE ON SCHEMA executive_visuals TO executive_visuals_finance_login;

CREATE OR REPLACE FUNCTION executive_visuals.issue_workflow_provider_budget_approval_v2(
  p_owner_id uuid,p_approved_by uuid,p_project_id uuid,p_provider text,p_model text,p_node_id text,
  p_request_hash text,p_currency text,p_approved_max_amount numeric,p_approval_key text,
  p_approval_note text DEFAULT '',p_ttl_minutes integer DEFAULT 30
) RETURNS TABLE(approval_id uuid,expires_at timestamptz,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
DECLARE
  v_policy executive_visuals.video_generation_budget_policies%ROWTYPE;
  v_existing executive_visuals.workflow_provider_budget_approvals%ROWTYPE;
  v_id uuid;
  v_expiry timestamptz;
BEGIN
  IF p_owner_id IS NULL OR p_approved_by IS NULL OR p_project_id IS NULL
    OR p_provider IS NULL OR char_length(btrim(p_provider)) NOT BETWEEN 1 AND 100
    OR p_model IS NULL OR char_length(btrim(p_model)) NOT BETWEEN 1 AND 160
    OR p_node_id IS NULL OR char_length(btrim(p_node_id)) NOT BETWEEN 1 AND 256
    OR p_request_hash IS NULL OR p_request_hash !~ '^[a-f0-9]{64}$'
    OR p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$'
    OR p_approved_max_amount IS NULL OR p_approved_max_amount<=0 OR p_approved_max_amount>1000000
    OR round(p_approved_max_amount,6)<>p_approved_max_amount
    OR p_approval_key IS NULL OR char_length(p_approval_key) NOT BETWEEN 1 AND 180
    OR p_approval_key !~ '^[A-Za-z0-9._:-]+$'
    OR p_approval_note IS NULL OR char_length(p_approval_note)>1000
    OR p_ttl_minutes IS NULL OR p_ttl_minutes NOT BETWEEN 1 AND 1440 THEN
    RAISE EXCEPTION 'WORKFLOW_BUDGET_APPROVAL_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;

  SELECT * INTO v_existing
  FROM executive_visuals.workflow_provider_budget_approvals
  WHERE owner_id=p_owner_id AND approval_key=p_approval_key
  FOR UPDATE;
  IF FOUND THEN
    IF v_existing.approved_by<>p_approved_by OR v_existing.project_id<>p_project_id
      OR v_existing.provider<>lower(p_provider) OR v_existing.model<>p_model
      OR v_existing.node_id<>p_node_id OR v_existing.request_hash<>p_request_hash
      OR v_existing.currency<>p_currency OR v_existing.approved_max_amount<>p_approved_max_amount
      OR v_existing.approval_note<>p_approval_note THEN
      RAISE EXCEPTION 'WORKFLOW_BUDGET_APPROVAL_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
    END IF;
    IF v_existing.consumed_at IS NOT NULL THEN
      RAISE EXCEPTION 'WORKFLOW_BUDGET_APPROVAL_ALREADY_CONSUMED' USING ERRCODE='23514';
    END IF;
    IF v_existing.expires_at<=clock_timestamp() THEN
      RAISE EXCEPTION 'WORKFLOW_BUDGET_APPROVAL_EXPIRED' USING ERRCODE='23514';
    END IF;
    RETURN QUERY SELECT v_existing.id,v_existing.expires_at,true;
    RETURN;
  END IF;

  SELECT * INTO v_policy
  FROM executive_visuals.video_generation_budget_policies
  WHERE owner_id=p_owner_id AND project_id=p_project_id
    AND provider=lower(p_provider) AND model=p_model
  FOR UPDATE;
  IF v_policy.id IS NULL OR NOT v_policy.enabled OR v_policy.currency<>p_currency
    OR p_approved_max_amount>v_policy.max_per_job_amount THEN
    RAISE EXCEPTION 'WORKFLOW_BUDGET_POLICY_NOT_APPROVABLE' USING ERRCODE='23514';
  END IF;

  INSERT INTO executive_visuals.workflow_provider_budget_approvals(
    owner_id,approved_by,project_id,provider,model,node_id,request_hash,currency,
    approved_max_amount,approval_key,approval_note,expires_at
  ) VALUES (
    p_owner_id,p_approved_by,p_project_id,lower(p_provider),p_model,p_node_id,p_request_hash,p_currency,
    p_approved_max_amount,p_approval_key,p_approval_note,clock_timestamp()+make_interval(mins=>p_ttl_minutes)
  ) RETURNING id,workflow_provider_budget_approvals.expires_at INTO v_id,v_expiry;
  RETURN QUERY SELECT v_id,v_expiry,false;
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.issue_workflow_provider_budget_approval_v2(
  uuid,uuid,uuid,text,text,text,text,text,numeric,text,text,integer
) FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login,executive_visuals_finance_login;

GRANT EXECUTE ON FUNCTION executive_visuals.issue_workflow_provider_budget_approval_v2(
  uuid,uuid,uuid,text,text,text,text,text,numeric,text,text,integer
) TO executive_visuals_finance_login;

CREATE OR REPLACE FUNCTION executive_visuals.get_workflow_financial_quote_v1(p_run_id uuid,p_owner_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
DECLARE v_quote executive_visuals.workflow_financial_quotes%ROWTYPE; v_run executive_visuals.workflow_runs%ROWTYPE;
BEGIN
  IF p_run_id IS NULL OR p_owner_id IS NULL THEN
    RAISE EXCEPTION 'WORKFLOW_FINANCIAL_QUOTE_LOOKUP_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_quote FROM executive_visuals.workflow_financial_quotes
    WHERE run_id=p_run_id AND owner_id=p_owner_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO v_run FROM executive_visuals.workflow_runs
    WHERE id=p_run_id AND owner_id=p_owner_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'runId',v_quote.run_id,'jobId',v_run.job_id,'ownerId',v_quote.owner_id,
    'projectId',v_quote.project_id,'workflowId',v_quote.workflow_id,
    'snapshotHash',v_quote.snapshot_hash,'quoteHash',v_quote.quote_hash,
    'currency',v_quote.currency,'reservedCredits',v_quote.reserved_credits,
    'expiresAt',v_quote.expires_at,'state',v_quote.state,
    'quoteSnapshot',v_quote.quote_snapshot,'actualCredits',v_quote.actual_credits,
    'providerCostTotal',v_quote.provider_cost_total,
    'providerReservationCount',(SELECT count(*) FROM executive_visuals.workflow_provider_budget_reservations b WHERE b.run_id=p_run_id AND b.owner_id=p_owner_id),
    'availableCredits',(SELECT coalesce(sum(l.amount),0) FROM executive_visuals.billing_credit_ledger l WHERE l.owner_id=p_owner_id)
  );
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.get_workflow_financial_quote_v1(uuid,uuid)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login,executive_visuals_finance_login;
GRANT EXECUTE ON FUNCTION executive_visuals.get_workflow_financial_quote_v1(uuid,uuid)
  TO executive_visuals_api_login;

COMMIT;
