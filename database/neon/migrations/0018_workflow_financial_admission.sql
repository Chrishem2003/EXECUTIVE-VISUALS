-- Batch 245: durable multi-provider workflow financial admission.
-- Source-controlled only. Never apply to a hosted database without separate approval.
BEGIN;

CREATE TABLE executive_visuals.workflow_financial_quotes (
  run_id uuid PRIMARY KEY REFERENCES executive_visuals.workflow_runs(id) ON DELETE RESTRICT,
  job_id uuid NOT NULL UNIQUE REFERENCES executive_visuals.jobs(id) ON DELETE RESTRICT,
  owner_id uuid NOT NULL,
  project_id uuid NOT NULL,
  workflow_id uuid NOT NULL,
  snapshot_hash text NOT NULL CHECK (snapshot_hash ~ '^[a-f0-9]{64}$'),
  quote_hash text NOT NULL CHECK (quote_hash ~ '^[a-f0-9]{64}$'),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  reserved_credits bigint NOT NULL CHECK (reserved_credits > 0 AND reserved_credits <= 100000000),
  provider_reservations jsonb NOT NULL CHECK (
    jsonb_typeof(provider_reservations) = 'array'
    AND jsonb_array_length(provider_reservations) BETWEEN 1 AND 500
  ),
  quote_snapshot jsonb NOT NULL CHECK (jsonb_typeof(quote_snapshot) = 'object' AND octet_length(quote_snapshot::text) <= 262144),
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved','settled','released')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  settled_at timestamptz,
  CHECK (expires_at > created_at)
);
CREATE INDEX ev_workflow_financial_quotes_owner_created
  ON executive_visuals.workflow_financial_quotes(owner_id, created_at DESC);

CREATE OR REPLACE FUNCTION executive_visuals.guard_workflow_financial_quote_mutation_v1()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'WORKFLOW_FINANCIAL_QUOTE_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  IF ROW(NEW.run_id,NEW.job_id,NEW.owner_id,NEW.project_id,NEW.workflow_id,
      NEW.snapshot_hash,NEW.quote_hash,NEW.currency,NEW.reserved_credits,
      NEW.provider_reservations,NEW.quote_snapshot,NEW.expires_at,NEW.created_at)
     IS DISTINCT FROM
     ROW(OLD.run_id,OLD.job_id,OLD.owner_id,OLD.project_id,OLD.workflow_id,
      OLD.snapshot_hash,OLD.quote_hash,OLD.currency,OLD.reserved_credits,
      OLD.provider_reservations,OLD.quote_snapshot,OLD.expires_at,OLD.created_at)
    OR OLD.state<>'reserved' OR NEW.state NOT IN ('settled','released')
    OR OLD.settled_at IS NOT NULL OR NEW.settled_at IS NULL THEN
    RAISE EXCEPTION 'WORKFLOW_FINANCIAL_QUOTE_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS ev_workflow_financial_quote_immutable ON executive_visuals.workflow_financial_quotes;
CREATE TRIGGER ev_workflow_financial_quote_immutable
  BEFORE UPDATE OR DELETE ON executive_visuals.workflow_financial_quotes
  FOR EACH ROW EXECUTE FUNCTION executive_visuals.guard_workflow_financial_quote_mutation_v1();


CREATE TABLE executive_visuals.workflow_provider_budget_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  approved_by uuid NOT NULL,
  project_id uuid NOT NULL,
  provider text NOT NULL CHECK (char_length(provider) BETWEEN 1 AND 100),
  model text NOT NULL CHECK (char_length(model) BETWEEN 1 AND 160),
  node_id text NOT NULL CHECK (char_length(node_id) BETWEEN 1 AND 256),
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  approved_max_amount numeric(14,6) NOT NULL CHECK (approved_max_amount > 0),
  approval_note text NOT NULL DEFAULT '' CHECK (char_length(approval_note) <= 1000),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (expires_at > created_at)
);
CREATE INDEX ev_workflow_budget_approvals_scope
  ON executive_visuals.workflow_provider_budget_approvals(owner_id, project_id, provider, model, node_id, expires_at);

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
      NEW.approval_note,NEW.expires_at,NEW.created_at)
     IS DISTINCT FROM
     ROW(OLD.id,OLD.owner_id,OLD.approved_by,OLD.project_id,OLD.provider,OLD.model,
      OLD.node_id,OLD.request_hash,OLD.currency,OLD.approved_max_amount,
      OLD.approval_note,OLD.expires_at,OLD.created_at)
    OR OLD.consumed_at IS NOT NULL OR NEW.consumed_at IS NULL THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_APPROVAL_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS ev_workflow_budget_approval_immutable ON executive_visuals.workflow_provider_budget_approvals;
CREATE TRIGGER ev_workflow_budget_approval_immutable
  BEFORE UPDATE OR DELETE ON executive_visuals.workflow_provider_budget_approvals
  FOR EACH ROW EXECUTE FUNCTION executive_visuals.guard_workflow_budget_approval_mutation_v1();


CREATE TABLE executive_visuals.workflow_provider_budget_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES executive_visuals.workflow_runs(id) ON DELETE RESTRICT,
  job_id uuid NOT NULL REFERENCES executive_visuals.jobs(id) ON DELETE RESTRICT,
  node_id text NOT NULL CHECK (char_length(node_id) BETWEEN 1 AND 256),
  owner_id uuid NOT NULL,
  project_id uuid NOT NULL,
  provider text NOT NULL CHECK (char_length(provider) BETWEEN 1 AND 100),
  model text NOT NULL CHECK (char_length(model) BETWEEN 1 AND 160),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  policy_id uuid NOT NULL REFERENCES executive_visuals.video_generation_budget_policies(id) ON DELETE RESTRICT,
  approval_id uuid NOT NULL UNIQUE REFERENCES executive_visuals.workflow_provider_budget_approvals(id) ON DELETE RESTRICT,
  reserved_amount numeric(14,6) NOT NULL CHECK (reserved_amount > 0),
  actual_amount numeric(14,6) CHECK (actual_amount IS NULL OR actual_amount >= 0),
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved','settled','released')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (run_id, node_id),
  UNIQUE (job_id, node_id)
);
CREATE INDEX ev_workflow_provider_budget_reservations_owner
  ON executive_visuals.workflow_provider_budget_reservations(owner_id, created_at DESC);
CREATE INDEX ev_workflow_provider_budget_reservations_policy
  ON executive_visuals.workflow_provider_budget_reservations(policy_id, state);

CREATE OR REPLACE FUNCTION executive_visuals.guard_workflow_budget_reservation_mutation_v1()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_RESERVATION_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  IF ROW(NEW.id,NEW.run_id,NEW.job_id,NEW.node_id,NEW.owner_id,NEW.project_id,
      NEW.provider,NEW.model,NEW.currency,NEW.policy_id,NEW.approval_id,
      NEW.reserved_amount,NEW.created_at)
     IS DISTINCT FROM
     ROW(OLD.id,OLD.run_id,OLD.job_id,OLD.node_id,OLD.owner_id,OLD.project_id,
      OLD.provider,OLD.model,OLD.currency,OLD.policy_id,OLD.approval_id,
      OLD.reserved_amount,OLD.created_at)
    OR OLD.state<>'reserved' OR NEW.state NOT IN ('settled','released')
    OR OLD.actual_amount IS NOT NULL OR NEW.actual_amount IS NULL
    OR NEW.updated_at<=OLD.updated_at THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_RESERVATION_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS ev_workflow_provider_budget_reservation_immutable ON executive_visuals.workflow_provider_budget_reservations;
CREATE TRIGGER ev_workflow_provider_budget_reservation_immutable
  BEFORE UPDATE OR DELETE ON executive_visuals.workflow_provider_budget_reservations
  FOR EACH ROW EXECUTE FUNCTION executive_visuals.guard_workflow_budget_reservation_mutation_v1();


CREATE TABLE executive_visuals.workflow_provider_cost_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES executive_visuals.workflow_runs(id) ON DELETE RESTRICT,
  job_id uuid NOT NULL REFERENCES executive_visuals.jobs(id) ON DELETE RESTRICT,
  node_id text NOT NULL CHECK (char_length(node_id) BETWEEN 1 AND 256),
  owner_id uuid NOT NULL,
  project_id uuid NOT NULL,
  provider text NOT NULL,
  model text NOT NULL,
  provider_task_id text NOT NULL CHECK (char_length(provider_task_id) BETWEEN 1 AND 256),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  reserved_amount numeric(14,6) NOT NULL CHECK (reserved_amount > 0),
  actual_amount numeric(14,6) NOT NULL CHECK (actual_amount >= 0),
  evidence_type text NOT NULL CHECK (evidence_type IN ('provider_task_receipt','provider_invoice','provider_usage_reconciliation')),
  evidence_reference text NOT NULL CHECK (char_length(evidence_reference) BETWEEN 1 AND 1000),
  evidence_id text NOT NULL CHECK (char_length(evidence_id) BETWEEN 1 AND 256),
  idempotency_key text NOT NULL UNIQUE CHECK (char_length(idempotency_key) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (run_id, node_id)
);
CREATE INDEX ev_workflow_provider_cost_owner_created
  ON executive_visuals.workflow_provider_cost_ledger(owner_id, created_at DESC);
CREATE INDEX ev_workflow_provider_cost_provider_model
  ON executive_visuals.workflow_provider_cost_ledger(provider, model, created_at DESC);

DROP TRIGGER IF EXISTS ev_workflow_provider_cost_immutable ON executive_visuals.workflow_provider_cost_ledger;
CREATE TRIGGER ev_workflow_provider_cost_immutable
  BEFORE UPDATE OR DELETE ON executive_visuals.workflow_provider_cost_ledger
  FOR EACH ROW EXECUTE FUNCTION executive_visuals.reject_financial_ledger_mutation_v1();

CREATE OR REPLACE FUNCTION executive_visuals.issue_workflow_provider_budget_approval_v1(
  p_owner_id uuid, p_approved_by uuid, p_project_id uuid, p_provider text, p_model text, p_node_id text,
  p_request_hash text, p_currency text, p_approved_max_amount numeric,
  p_approval_note text DEFAULT '', p_ttl_minutes integer DEFAULT 30
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
DECLARE v_policy executive_visuals.video_generation_budget_policies%ROWTYPE; v_id uuid;
BEGIN
  IF p_owner_id IS NULL OR p_approved_by IS NULL OR p_project_id IS NULL
    OR p_provider IS NULL OR char_length(btrim(p_provider)) NOT BETWEEN 1 AND 100
    OR p_model IS NULL OR char_length(btrim(p_model)) NOT BETWEEN 1 AND 160
    OR p_node_id IS NULL OR char_length(btrim(p_node_id)) NOT BETWEEN 1 AND 256
    OR p_request_hash IS NULL OR p_request_hash !~ '^[a-f0-9]{64}$'
    OR p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$'
    OR p_approved_max_amount IS NULL OR p_approved_max_amount <= 0 OR p_approved_max_amount > 1000000
    OR p_ttl_minutes IS NULL OR p_ttl_minutes NOT BETWEEN 1 AND 1440 THEN
    RAISE EXCEPTION 'WORKFLOW_BUDGET_APPROVAL_ARGUMENTS_INVALID' USING ERRCODE='22023';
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
    approved_max_amount,approval_note,expires_at
  ) VALUES (
    p_owner_id,p_approved_by,p_project_id,lower(p_provider),p_model,p_node_id,p_request_hash,p_currency,
    p_approved_max_amount,coalesce(p_approval_note,''),clock_timestamp()+make_interval(mins=>p_ttl_minutes)
  ) RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.reserve_workflow_financials_v1(
  p_run_id uuid, p_owner_id uuid, p_quote jsonb, p_provider_reservations jsonb
) RETURNS TABLE(quote_hash text, credit_reservation_id uuid, provider_reservation_count integer, available_credits bigint, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
DECLARE
  v_run executive_visuals.workflow_runs%ROWTYPE;
  v_job executive_visuals.jobs%ROWTYPE;
  v_quote executive_visuals.workflow_financial_quotes%ROWTYPE;
  v_credit executive_visuals.billing_credit_reservations%ROWTYPE;
  v_approval executive_visuals.workflow_provider_budget_approvals%ROWTYPE;
  v_policy executive_visuals.video_generation_budget_policies%ROWTYPE;
  v_line jsonb;
  v_line_count integer;
  v_reserved_credits bigint;
  v_balance bigint;
  v_available bigint;
  v_quote_hash text;
  v_currency text;
  v_expires_at timestamptz;
  v_credit_id uuid;
  v_replayed boolean := false;
  v_expected_policy_count integer;
  v_locked_policy_count integer;
  v_requested_amount numeric;
  v_requested_count integer;
BEGIN
  IF p_run_id IS NULL OR p_owner_id IS NULL OR jsonb_typeof(p_quote)<>'object'
    OR jsonb_typeof(p_provider_reservations)<>'array'
    OR jsonb_array_length(p_provider_reservations)<1 OR jsonb_array_length(p_provider_reservations)>500 THEN
    RAISE EXCEPTION 'WORKFLOW_FINANCIAL_RESERVATION_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;
  v_quote_hash:=coalesce(p_quote->>'quoteHash','');
  v_currency:=coalesce(p_quote->>'currency','');
  IF v_quote_hash !~ '^[a-f0-9]{64}$' OR v_currency !~ '^[A-Z]{3}$'
    OR coalesce(p_quote->>'snapshotHash','') !~ '^[a-f0-9]{64}$'
    OR coalesce(p_quote->>'reservedCredits','') !~ '^[1-9][0-9]{0,8}$'
    OR coalesce(p_quote->>'expiresAt','')='' THEN
    RAISE EXCEPTION 'WORKFLOW_FINANCIAL_QUOTE_INVALID' USING ERRCODE='22023';
  END IF;
  v_reserved_credits:=(p_quote->>'reservedCredits')::bigint;
  v_expires_at:=(p_quote->>'expiresAt')::timestamptz;
  IF v_reserved_credits>100000000 OR v_expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'WORKFLOW_FINANCIAL_QUOTE_EXPIRED_OR_OUT_OF_RANGE' USING ERRCODE='22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_provider_reservations) item(value)
    WHERE jsonb_typeof(item.value)<>'object'
      OR coalesce(item.value->>'nodeId','')=''
      OR coalesce(item.value->>'provider','')=''
      OR coalesce(item.value->>'model','')=''
      OR coalesce(item.value->>'currency','')<>v_currency
      OR coalesce(item.value->>'requestHash','') !~ '^[a-f0-9]{64}$'
      OR coalesce(item.value->>'approvalId','') !~ '^[0-9a-fA-F-]{36}$'
      OR coalesce(item.value->>'reservedAmount','') !~ '^[0-9]+(\.[0-9]{1,6})?$'
      OR (item.value->>'reservedAmount')::numeric<=0
      OR (item.value->>'reservedAmount')::numeric>1000000
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_RESERVATION_LINES_INVALID' USING ERRCODE='22023';
  END IF;
  SELECT count(*) INTO v_line_count FROM jsonb_array_elements(p_provider_reservations);
  IF v_line_count<>(SELECT count(DISTINCT item.value->>'nodeId') FROM jsonb_array_elements(p_provider_reservations) item(value)) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_RESERVATION_NODE_DUPLICATE' USING ERRCODE='23505';
  END IF;

  SELECT * INTO v_run FROM executive_visuals.workflow_runs WHERE id=p_run_id AND owner_id=p_owner_id FOR UPDATE;
  IF v_run.id IS NULL THEN RAISE EXCEPTION 'WORKFLOW_FINANCIAL_RUN_OWNER_MISMATCH' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_job FROM executive_visuals.jobs WHERE id=v_run.job_id AND owner_id=p_owner_id
    AND job_type='workflow.execute' FOR UPDATE;
  IF v_job.id IS NULL THEN RAISE EXCEPTION 'WORKFLOW_FINANCIAL_JOB_OWNER_MISMATCH' USING ERRCODE='42501'; END IF;
  IF v_run.snapshot_hash<>p_quote->>'snapshotHash' THEN
    RAISE EXCEPTION 'WORKFLOW_FINANCIAL_SNAPSHOT_MISMATCH' USING ERRCODE='23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_provider_reservations) item(value)
    WHERE NOT EXISTS (SELECT 1 FROM executive_visuals.workflow_node_runs n
      WHERE n.run_id=p_run_id AND n.node_id=item.value->>'nodeId')
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_RESERVATION_NODE_NOT_IN_RUN' USING ERRCODE='23514';
  END IF;

  SELECT * INTO v_quote FROM executive_visuals.workflow_financial_quotes WHERE run_id=p_run_id FOR UPDATE;
  SELECT * INTO v_credit FROM executive_visuals.billing_credit_reservations WHERE job_id=v_run.job_id FOR UPDATE;
  IF v_quote.run_id IS NOT NULL OR v_credit.id IS NOT NULL THEN
    IF v_quote.run_id IS NULL OR v_credit.id IS NULL OR v_quote.owner_id<>p_owner_id
      OR v_quote.quote_hash<>v_quote_hash OR v_quote.quote_snapshot<>p_quote
      OR v_quote.provider_reservations<>p_provider_reservations
      OR v_credit.owner_id<>p_owner_id OR v_credit.reserved_credits<>v_reserved_credits THEN
      RAISE EXCEPTION 'WORKFLOW_FINANCIAL_RESERVATION_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
    END IF;
    SELECT coalesce(sum(amount),0) INTO v_balance FROM executive_visuals.billing_credit_ledger WHERE owner_id=p_owner_id;
    RETURN QUERY SELECT v_quote.quote_hash,v_credit.id,
      (SELECT count(*)::integer FROM executive_visuals.workflow_provider_budget_reservations WHERE run_id=p_run_id),
      v_balance,true;
    RETURN;
  END IF;

  -- Lock every approval in stable UUID order before the shared credit account and policy rows.
  FOR v_approval IN
    SELECT a.* FROM executive_visuals.workflow_provider_budget_approvals a
    JOIN (
      SELECT DISTINCT (item.value->>'approvalId')::uuid AS approval_id
      FROM jsonb_array_elements(p_provider_reservations) item(value)
    ) requested ON requested.approval_id=a.id
    ORDER BY a.id FOR UPDATE OF a
  LOOP
    IF v_approval.owner_id<>p_owner_id OR v_approval.project_id<>v_run.project_id
      OR v_approval.consumed_at IS NOT NULL OR v_approval.expires_at<=clock_timestamp() THEN
      RAISE EXCEPTION 'WORKFLOW_PROVIDER_APPROVAL_INVALID_OR_EXPIRED' USING ERRCODE='23514';
    END IF;
  END LOOP;
  SELECT count(DISTINCT (item.value->>'approvalId')::uuid) INTO v_expected_policy_count
    FROM jsonb_array_elements(p_provider_reservations) item(value);
  SELECT count(*) INTO v_locked_policy_count
    FROM executive_visuals.workflow_provider_budget_approvals a
    WHERE a.id IN (SELECT (item.value->>'approvalId')::uuid FROM jsonb_array_elements(p_provider_reservations) item(value));
  IF v_locked_policy_count<>v_expected_policy_count THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_APPROVAL_NOT_FOUND' USING ERRCODE='23514';
  END IF;

  INSERT INTO executive_visuals.billing_credit_accounts(owner_id)
    VALUES(p_owner_id) ON CONFLICT(owner_id) DO NOTHING;
  PERFORM 1 FROM executive_visuals.billing_credit_accounts
    WHERE owner_id=p_owner_id AND status='active' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BILLING_ACCOUNT_NOT_ACTIVE' USING ERRCODE='23514'; END IF;

  FOR v_policy IN
    SELECT p.* FROM executive_visuals.video_generation_budget_policies p
    JOIN (
      SELECT DISTINCT lower(item.value->>'provider') AS provider, item.value->>'model' AS model
      FROM jsonb_array_elements(p_provider_reservations) item(value)
    ) requested ON requested.provider=p.provider AND requested.model=p.model
    WHERE p.owner_id=p_owner_id AND p.project_id=v_run.project_id
    ORDER BY p.id FOR UPDATE OF p
  LOOP
    IF NOT v_policy.enabled OR v_policy.currency<>v_currency THEN
      RAISE EXCEPTION 'WORKFLOW_PROVIDER_POLICY_DISABLED_OR_CURRENCY_MISMATCH' USING ERRCODE='23514';
    END IF;
    SELECT coalesce(sum((item.value->>'reservedAmount')::numeric),0),count(*)
      INTO v_requested_amount,v_requested_count
    FROM jsonb_array_elements(p_provider_reservations) item(value)
    WHERE lower(item.value->>'provider')=v_policy.provider AND item.value->>'model'=v_policy.model;
    IF v_requested_amount>v_policy.max_per_job_amount
      OR v_policy.reserved_amount+v_policy.spent_amount+v_requested_amount>v_policy.spend_limit_amount THEN
      RAISE EXCEPTION 'WORKFLOW_PROVIDER_BUDGET_LIMIT_EXCEEDED' USING ERRCODE='23514';
    END IF;
    IF v_policy.rolling_24h_request_limit>0 AND
      ((SELECT count(*) FROM executive_visuals.video_generation_usage_reservations u
        WHERE u.owner_id=p_owner_id AND u.provider=v_policy.provider AND u.model=v_policy.model
          AND u.created_at>clock_timestamp()-interval '24 hours')
       +(SELECT count(*) FROM executive_visuals.workflow_provider_budget_reservations w
        WHERE w.owner_id=p_owner_id AND w.provider=v_policy.provider AND w.model=v_policy.model
          AND w.created_at>clock_timestamp()-interval '24 hours'))+v_requested_count>v_policy.rolling_24h_request_limit THEN
      RAISE EXCEPTION 'WORKFLOW_PROVIDER_ROLLING_REQUEST_LIMIT' USING ERRCODE='23514';
    END IF;
  END LOOP;

  SELECT count(DISTINCT p.id) INTO v_locked_policy_count
  FROM executive_visuals.video_generation_budget_policies p
  JOIN (
    SELECT DISTINCT lower(item.value->>'provider') AS provider, item.value->>'model' AS model
    FROM jsonb_array_elements(p_provider_reservations) item(value)
  ) requested ON requested.provider=p.provider AND requested.model=p.model
  WHERE p.owner_id=p_owner_id AND p.project_id=v_run.project_id AND p.enabled AND p.currency=v_currency;
  SELECT count(*) INTO v_expected_policy_count
  FROM (
    SELECT DISTINCT lower(item.value->>'provider') AS provider, item.value->>'model' AS model
    FROM jsonb_array_elements(p_provider_reservations) item(value)
  ) requested;
  IF v_locked_policy_count<>v_expected_policy_count THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_POLICY_NOT_FOUND' USING ERRCODE='23514';
  END IF;

  SELECT coalesce(sum(amount),0) INTO v_balance
  FROM executive_visuals.billing_credit_ledger WHERE owner_id=p_owner_id;
  IF v_balance<v_reserved_credits THEN RAISE EXCEPTION 'BILLING_INSUFFICIENT_CREDITS' USING ERRCODE='23514'; END IF;

  INSERT INTO executive_visuals.workflow_financial_quotes(
    run_id,job_id,owner_id,project_id,workflow_id,snapshot_hash,quote_hash,currency,
    reserved_credits,provider_reservations,quote_snapshot,expires_at
  ) VALUES (
    p_run_id,v_job.id,p_owner_id,v_run.project_id,v_run.workflow_id,v_run.snapshot_hash,
    v_quote_hash,v_currency,v_reserved_credits,p_provider_reservations,p_quote,v_expires_at
  );

  FOR v_line IN SELECT item.value FROM jsonb_array_elements(p_provider_reservations) item(value) ORDER BY item.value->>'provider',item.value->>'model',item.value->>'nodeId'
  LOOP
    SELECT * INTO v_approval FROM executive_visuals.workflow_provider_budget_approvals
      WHERE id=(v_line->>'approvalId')::uuid FOR UPDATE;
    SELECT * INTO v_policy FROM executive_visuals.video_generation_budget_policies
      WHERE owner_id=p_owner_id AND project_id=v_run.project_id
        AND provider=lower(v_line->>'provider') AND model=v_line->>'model' FOR UPDATE;
    IF v_approval.id IS NULL OR v_policy.id IS NULL
      OR v_approval.provider<>lower(v_line->>'provider') OR v_approval.model<>v_line->>'model'
      OR v_approval.node_id<>v_line->>'nodeId' OR v_approval.request_hash<>v_line->>'requestHash'
      OR v_approval.currency<>v_currency OR (v_line->>'reservedAmount')::numeric>v_approval.approved_max_amount
      OR (v_line->>'reservedAmount')::numeric>v_policy.max_per_job_amount
      OR v_policy.reserved_amount+v_policy.spent_amount+(v_line->>'reservedAmount')::numeric>v_policy.spend_limit_amount THEN
      RAISE EXCEPTION 'WORKFLOW_PROVIDER_APPROVAL_SCOPE_OR_LIMIT_MISMATCH' USING ERRCODE='23514';
    END IF;
    INSERT INTO executive_visuals.workflow_provider_budget_reservations(
      run_id,job_id,node_id,owner_id,project_id,provider,model,currency,policy_id,approval_id,reserved_amount
    ) VALUES (
      p_run_id,v_job.id,v_line->>'nodeId',p_owner_id,v_run.project_id,lower(v_line->>'provider'),
      v_line->>'model',v_currency,v_policy.id,v_approval.id,(v_line->>'reservedAmount')::numeric
    );
    UPDATE executive_visuals.video_generation_budget_policies
      SET reserved_amount=reserved_amount+(v_line->>'reservedAmount')::numeric,updated_at=clock_timestamp()
      WHERE id=v_policy.id;
    UPDATE executive_visuals.workflow_provider_budget_approvals
      SET consumed_at=clock_timestamp() WHERE id=v_approval.id AND consumed_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'WORKFLOW_PROVIDER_APPROVAL_REPLAY_CONFLICT' USING ERRCODE='23505'; END IF;
  END LOOP;

  INSERT INTO executive_visuals.billing_credit_reservations(owner_id,job_id,idempotency_key,reserved_credits)
    VALUES(p_owner_id,v_run.job_id,'workflow-credit:'||p_run_id::text,v_reserved_credits)
    RETURNING id INTO v_credit_id;
  INSERT INTO executive_visuals.billing_credit_ledger(
    owner_id,amount,event_type,reference_id,idempotency_key,description,evidence
  ) VALUES (
    p_owner_id,-v_reserved_credits,'generation_reserve',v_run.job_id,
    'workflow-credit-reserve:'||p_run_id::text,'Workflow customer credit reservation',
    jsonb_build_object('runId',p_run_id,'quoteHash',v_quote_hash,'snapshotHash',v_run.snapshot_hash)
  );
  RETURN QUERY SELECT v_quote_hash,v_credit_id,v_line_count,v_balance-v_reserved_credits,false;
END;
$function$;


-- One statement creates the durable run and reserves every financial dimension.
-- Any reservation failure raises and rolls back the queue/run inserts as part of this statement.
CREATE OR REPLACE FUNCTION executive_visuals.create_workflow_execution_financial_v1(
  p_run_id uuid, p_workflow_id uuid, p_owner_id uuid, p_project_id uuid,
  p_workflow_revision integer, p_snapshot_hash text, p_snapshot jsonb,
  p_nodes jsonb, p_quote jsonb, p_provider_reservations jsonb,
  p_max_attempts integer DEFAULT 3
) RETURNS TABLE(
  run_id uuid, job_id uuid, status text, replayed boolean,
  quote_hash text, credit_reservation_id uuid,
  provider_reservation_count integer, available_credits bigint
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
DECLARE
  v_execution record;
  v_financial record;
BEGIN
  SELECT * INTO v_execution
  FROM executive_visuals.create_workflow_execution_v1(
    p_run_id,p_workflow_id,p_owner_id,p_project_id,p_workflow_revision,
    p_snapshot_hash,p_snapshot,p_nodes,p_max_attempts
  );
  SELECT * INTO v_financial
  FROM executive_visuals.reserve_workflow_financials_v1(
    p_run_id,p_owner_id,p_quote,p_provider_reservations
  );
  RETURN QUERY SELECT
    v_execution.run_id,v_execution.job_id,v_execution.status,
    (v_execution.replayed AND v_financial.replayed),
    v_financial.quote_hash,v_financial.credit_reservation_id,
    v_financial.provider_reservation_count,v_financial.available_credits;
END;
$function$;

REVOKE ALL ON executive_visuals.workflow_financial_quotes,
  executive_visuals.workflow_provider_budget_approvals,
  executive_visuals.workflow_provider_budget_reservations,
  executive_visuals.workflow_provider_cost_ledger
  FROM PUBLIC, executive_visuals_api_login, executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.guard_workflow_financial_quote_mutation_v1() FROM PUBLIC, executive_visuals_api_login, executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.guard_workflow_budget_approval_mutation_v1() FROM PUBLIC, executive_visuals_api_login, executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.guard_workflow_budget_reservation_mutation_v1() FROM PUBLIC, executive_visuals_api_login, executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.issue_workflow_provider_budget_approval_v1(uuid,uuid,uuid,text,text,text,text,text,numeric,text,integer) FROM PUBLIC, executive_visuals_api_login, executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.reserve_workflow_financials_v1(uuid,uuid,jsonb,jsonb) FROM PUBLIC, executive_visuals_api_login, executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.create_workflow_execution_financial_v1(uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb,jsonb,jsonb,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION executive_visuals.create_workflow_execution_financial_v1(uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb,jsonb,jsonb,integer) TO executive_visuals_api_login;

-- The API may use only the atomic create+reserve wrapper. The legacy queue-only
-- RPC remains revoked from the API so no workflow can be admitted without funds.
REVOKE ALL ON FUNCTION executive_visuals.create_workflow_execution_v1(uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb,integer)
  FROM executive_visuals_api_login;

COMMIT;
