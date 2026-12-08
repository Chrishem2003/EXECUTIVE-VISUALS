-- Allows strictly deterministic workflows to execute without inventing a provider reservation or charging credits.
-- Any unpriced node outside the explicit non-billable allowlist remains rejected by the application quote service.
BEGIN;

ALTER TABLE executive_visuals.workflow_financial_quotes
  DROP CONSTRAINT IF EXISTS workflow_financial_quotes_reserved_credits_check;
ALTER TABLE executive_visuals.workflow_financial_quotes
  ADD CONSTRAINT workflow_financial_quotes_reserved_credits_nonnegative_check
  CHECK (reserved_credits >= 0 AND reserved_credits <= 100000000);

ALTER TABLE executive_visuals.workflow_financial_quotes
  DROP CONSTRAINT IF EXISTS workflow_financial_quotes_provider_reservations_check;
ALTER TABLE executive_visuals.workflow_financial_quotes
  ADD CONSTRAINT workflow_financial_quotes_provider_reservations_nonnegative_check
  CHECK (jsonb_typeof(provider_reservations)='array' AND jsonb_array_length(provider_reservations) BETWEEN 0 AND 500);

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
  v_has_credit boolean := false;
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
    OR jsonb_array_length(p_provider_reservations)>500 THEN
    RAISE EXCEPTION 'WORKFLOW_FINANCIAL_RESERVATION_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;
  v_quote_hash:=coalesce(p_quote->>'quoteHash','');
  v_currency:=coalesce(p_quote->>'currency','');
  IF v_quote_hash !~ '^[a-f0-9]{64}$' OR v_currency !~ '^[A-Z]{3}$'
    OR coalesce(p_quote->>'snapshotHash','') !~ '^[a-f0-9]{64}$'
    OR coalesce(p_quote->>'reservedCredits','') !~ '^(0|[1-9][0-9]{0,8})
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
  IF jsonb_typeof(p_quote->'quoteSnapshot')<>'object'
    OR jsonb_typeof(p_quote->'quoteSnapshot'->'providerLines')<>'array'
    OR jsonb_array_length(p_quote->'quoteSnapshot'->'providerLines')<>v_line_count
    OR coalesce(p_quote->'quoteSnapshot'->>'currency','')<>v_currency
    OR coalesce(p_quote->'quoteSnapshot'->>'reservedCredits','') !~ '^(0|[1-9][0-9]{0,8})  IF v_line_count<>(SELECT count(DISTINCT item.value->>'nodeId') FROM jsonb_array_elements(p_provider_reservations) item(value)) THEN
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
  v_has_credit:=v_credit.id IS NOT NULL;
  IF v_quote.run_id IS NOT NULL OR v_has_credit THEN
    IF v_quote.run_id IS NULL OR v_quote.owner_id<>p_owner_id
      OR v_quote.quote_hash<>v_quote_hash OR v_quote.quote_snapshot<>p_quote
      OR v_quote.provider_reservations<>p_provider_reservations
      OR (v_reserved_credits>0 AND (NOT v_has_credit OR v_credit.owner_id<>p_owner_id OR v_credit.reserved_credits<>v_reserved_credits))
      OR (v_reserved_credits=0 AND v_has_credit) THEN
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

  IF v_reserved_credits>0 THEN
    INSERT INTO executive_visuals.billing_credit_accounts(owner_id)
      VALUES(p_owner_id) ON CONFLICT(owner_id) DO NOTHING;
    PERFORM 1 FROM executive_visuals.billing_credit_accounts
      WHERE owner_id=p_owner_id AND status='active' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'BILLING_ACCOUNT_NOT_ACTIVE' USING ERRCODE='23514'; END IF;
  END IF;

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

  IF v_reserved_credits>0 THEN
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
  END IF;
  RETURN QUERY SELECT v_quote_hash,v_credit_id,v_line_count,v_balance-v_reserved_credits,false;
END;
$function$;


-- One statement creates the durable run and reserves every financial dimension.
-- Any reservation failure raises and rolls back the queue/run inserts as part of this statement.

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

    OR (p_quote->'quoteSnapshot'->>'reservedCredits')::bigint<>v_reserved_credits
    OR coalesce(p_quote->'quoteSnapshot'->>'totalProviderAmountMicros','') !~ '^(0|[1-9][0-9]*)  IF v_line_count<>(SELECT count(DISTINCT item.value->>'nodeId') FROM jsonb_array_elements(p_provider_reservations) item(value)) THEN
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
 THEN
    RAISE EXCEPTION 'WORKFLOW_FINANCIAL_QUOTE_SNAPSHOT_INVALID' USING ERRCODE='22023';
  END IF;
  IF v_line_count=0 THEN
    IF v_reserved_credits<>0
      OR (p_quote->'quoteSnapshot'->>'totalProviderAmountMicros')::bigint<>0
      OR coalesce(p_quote->'quoteSnapshot'->>'totalProviderAmount','')<>'0.000000' THEN
      RAISE EXCEPTION 'WORKFLOW_ZERO_COST_QUOTE_INVALID' USING ERRCODE='22023';
    END IF;
  ELSIF v_reserved_credits<1 OR (p_quote->'quoteSnapshot'->>'totalProviderAmountMicros')::bigint<1 THEN
    RAISE EXCEPTION 'WORKFLOW_BILLABLE_QUOTE_INVALID' USING ERRCODE='22023';
  END IF;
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

REVOKE ALL ON FUNCTION executive_visuals.reserve_workflow_financials_v1(uuid,uuid,jsonb,jsonb)
  FROM PUBLIC, executive_visuals_api_login, executive_visuals_worker_login;

CREATE OR REPLACE FUNCTION executive_visuals.finalize_workflow_execution_financials_v1(
  p_job_id uuid,p_owner_id uuid,p_worker_id text,p_lease_token uuid,p_run_id uuid,
  p_terminal_status text,p_actual_credits bigint,p_provider_evidence jsonb,
  p_output jsonb DEFAULT NULL,p_error jsonb DEFAULT NULL
) RETURNS TABLE(
  run_id uuid,job_id uuid,status text,finalized boolean,replayed boolean,
  quote_hash text,provider_cost_total numeric,credit_adjustment bigint,available_credits bigint
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
DECLARE
  v_job executive_visuals.jobs%ROWTYPE;
  v_run executive_visuals.workflow_runs%ROWTYPE;
  v_quote executive_visuals.workflow_financial_quotes%ROWTYPE;
  v_credit executive_visuals.billing_credit_reservations%ROWTYPE;
  v_has_credit boolean := false;
  v_approval executive_visuals.workflow_provider_budget_approvals%ROWTYPE;
  v_policy executive_visuals.video_generation_budget_policies%ROWTYPE;
  v_reservation executive_visuals.workflow_provider_budget_reservations%ROWTYPE;
  v_evidence jsonb;
  v_actual_amount numeric(14,6);
  v_provider_total numeric(20,6):=0;
  v_credit_adjustment bigint;
  v_balance bigint;
  v_expected_count integer;
  v_evidence_count integer;
  v_billed_receipt boolean:=false;
  v_quote_state text;
  v_job_status text;
  v_changed boolean;
BEGIN
  IF p_job_id IS NULL OR p_owner_id IS NULL OR p_run_id IS NULL OR p_lease_token IS NULL
    OR p_worker_id IS NULL OR char_length(btrim(p_worker_id)) NOT BETWEEN 1 AND 128
    OR p_terminal_status IS NULL OR p_terminal_status NOT IN ('completed','partial','failed','cancelled')
    OR p_provider_evidence IS NULL OR p_actual_credits IS NULL OR p_actual_credits<0
    OR jsonb_typeof(p_provider_evidence)<>'array'
    OR jsonb_array_length(p_provider_evidence)>500
    OR (p_output IS NOT NULL AND jsonb_typeof(p_output)<>'object')
    OR (p_error IS NOT NULL AND jsonb_typeof(p_error)<>'object')
    OR (p_terminal_status IN ('completed','partial') AND p_output IS NULL)
    OR (p_terminal_status IN ('failed','cancelled') AND p_error IS NULL) THEN
    RAISE EXCEPTION 'WORKFLOW_FINANCIAL_FINALIZATION_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_provider_evidence) item(value)
    WHERE jsonb_typeof(item.value)<>'object'
      OR coalesce(item.value->>'nodeId','')=''
      OR coalesce(item.value->>'provider','')=''
      OR coalesce(item.value->>'model','')=''
      OR coalesce(item.value->>'currency','')=''
      OR coalesce(item.value->>'actualAmount','') !~ '^[0-9]+(\.[0-9]{1,6})?$'
      OR (item.value->>'actualAmount')::numeric<0
      OR coalesce(item.value->>'evidenceType','') NOT IN (
        'provider_task_receipt','provider_invoice','provider_usage_reconciliation',
        'verified_no_submission','verified_no_charge_cancellation','verified_no_charge_failure')
      OR coalesce(item.value->>'evidenceReference','')=''
      OR coalesce(item.value->>'evidenceId','')=''
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_SETTLEMENT_EVIDENCE_INVALID' USING ERRCODE='22023';
  END IF;
  SELECT count(*) INTO v_evidence_count FROM jsonb_array_elements(p_provider_evidence);
  IF v_evidence_count<>(SELECT count(DISTINCT item.value->>'nodeId') FROM jsonb_array_elements(p_provider_evidence) item(value)) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_SETTLEMENT_EVIDENCE_DUPLICATE' USING ERRCODE='23505';
  END IF;

  SELECT * INTO v_job FROM executive_visuals.jobs
    WHERE id=p_job_id AND owner_id=p_owner_id AND job_type='workflow.execute' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'WORKFLOW_FINANCIAL_JOB_OWNER_MISMATCH' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_run FROM executive_visuals.workflow_runs
    WHERE id=p_run_id AND owner_id=p_owner_id FOR UPDATE;
  IF NOT FOUND OR v_run.job_id<>p_job_id THEN
    RAISE EXCEPTION 'WORKFLOW_FINANCIAL_RUN_JOB_MISMATCH' USING ERRCODE='23514';
  END IF;
  SELECT * INTO v_quote FROM executive_visuals.workflow_financial_quotes
    WHERE run_id=p_run_id AND owner_id=p_owner_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'WORKFLOW_FINANCIAL_QUOTE_NOT_FOUND' USING ERRCODE='23514'; END IF;
  IF v_quote.project_id<>v_run.project_id OR v_quote.workflow_id<>v_run.workflow_id
    OR v_quote.snapshot_hash<>v_run.snapshot_hash OR v_job.project_id<>v_quote.project_id
    OR v_job.input->>'runId' IS DISTINCT FROM p_run_id::text THEN
    RAISE EXCEPTION 'WORKFLOW_FINANCIAL_SETTLEMENT_SCOPE_MISMATCH' USING ERRCODE='23514';
  END IF;
  IF EXISTS (SELECT 1 FROM executive_visuals.workflow_provider_budget_reservations r
    WHERE r.run_id=p_run_id AND (r.job_id<>v_quote.job_id OR r.owner_id<>p_owner_id OR r.project_id<>v_quote.project_id)) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_RESERVATION_SCOPE_DRIFT' USING ERRCODE='23514';
  END IF;
  SELECT * INTO v_credit FROM executive_visuals.billing_credit_reservations
    WHERE job_id=v_quote.job_id AND owner_id=p_owner_id FOR UPDATE;
  v_has_credit:=FOUND;
  IF (v_quote.reserved_credits>0 AND (NOT v_has_credit OR v_credit.reserved_credits<>v_quote.reserved_credits))
    OR (v_quote.reserved_credits=0 AND v_has_credit) THEN
    RAISE EXCEPTION 'WORKFLOW_FINANCIAL_CREDIT_RESERVATION_MISMATCH' USING ERRCODE='23514';
  END IF;

  IF v_quote.state IN ('settled','released') THEN
    v_job_status:=CASE p_terminal_status WHEN 'completed' THEN 'succeeded' WHEN 'partial' THEN 'partial'
      WHEN 'failed' THEN 'failed' ELSE 'cancelled' END;
    IF v_quote.terminal_status<>p_terminal_status OR v_quote.actual_credits<>p_actual_credits
      OR v_quote.settlement_evidence<>p_provider_evidence OR v_run.status<>p_terminal_status
      OR v_job.status<>v_job_status OR (v_has_credit AND v_credit.actual_credits<>p_actual_credits)
      OR (NOT v_has_credit AND p_actual_credits<>0)
      OR v_quote.settlement_output IS DISTINCT FROM p_output
      OR v_quote.settlement_error IS DISTINCT FROM p_error THEN
      RAISE EXCEPTION 'WORKFLOW_FINANCIAL_SETTLEMENT_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
    END IF;
    SELECT coalesce(sum(amount),0) INTO v_balance FROM executive_visuals.billing_credit_ledger WHERE owner_id=p_owner_id;
    v_credit_adjustment:=v_quote.reserved_credits-v_quote.actual_credits;
    RETURN QUERY SELECT p_run_id,p_job_id,p_terminal_status,true,true,v_quote.quote_hash,
      v_quote.provider_cost_total,v_credit_adjustment,v_balance;
    RETURN;
  END IF;
  IF v_quote.state<>'reserved' OR (v_has_credit AND v_credit.state<>'reserved') THEN
    RAISE EXCEPTION 'WORKFLOW_FINANCIAL_RESERVATION_NOT_ACTIVE' USING ERRCODE='23514';
  END IF;
  IF v_job.status<>'processing' OR v_job.lease_owner<>p_worker_id
    OR v_job.lease_token<>p_lease_token OR v_job.lease_expires_at<=clock_timestamp()
    OR (v_job.cancel_requested_at IS NOT NULL AND p_terminal_status<>'cancelled') THEN
    RETURN QUERY SELECT p_run_id,p_job_id,p_terminal_status,false,false,v_quote.quote_hash,0::numeric,0::bigint,0::bigint;
    RETURN;
  END IF;
  IF v_run.status NOT IN ('running','queued') OR (p_terminal_status<>'cancelled' AND v_run.status<>'running') THEN
    RAISE EXCEPTION 'WORKFLOW_FINANCIAL_RUN_NOT_FINALIZABLE' USING ERRCODE='23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM executive_visuals.workflow_node_runs n
    WHERE n.run_id=p_run_id AND n.status IN ('pending','running','blocked','awaiting_approval')
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_NODES_NOT_TERMINAL' USING ERRCODE='23514';
  END IF;
  IF (v_has_credit AND p_actual_credits>v_credit.reserved_credits) OR (NOT v_has_credit AND p_actual_credits<>0) THEN
    RAISE EXCEPTION 'WORKFLOW_ACTUAL_CREDITS_EXCEED_RESERVATION' USING ERRCODE='23514';
  END IF;
  SELECT count(*) INTO v_expected_count FROM executive_visuals.workflow_provider_budget_reservations
    WHERE run_id=p_run_id;
  IF (v_expected_count=0 AND (v_evidence_count<>0 OR v_quote.reserved_credits<>0 OR p_actual_credits<>0))
    OR (v_expected_count>0 AND v_expected_count<>v_evidence_count) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_SETTLEMENT_EVIDENCE_INCOMPLETE' USING ERRCODE='23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_provider_evidence) item(value)
    WHERE NOT EXISTS (SELECT 1 FROM executive_visuals.workflow_provider_budget_reservations r
      WHERE r.run_id=p_run_id AND r.node_id=item.value->>'nodeId')
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_SETTLEMENT_NODE_MISMATCH' USING ERRCODE='23514';
  END IF;

  -- Preserve the admission lock order: approval rows, customer account, budget policies, then reservations.
  FOR v_approval IN
    SELECT a.* FROM executive_visuals.workflow_provider_budget_approvals a
    JOIN executive_visuals.workflow_provider_budget_reservations r ON r.approval_id=a.id
    WHERE r.run_id=p_run_id ORDER BY a.id FOR UPDATE OF a
  LOOP
    IF v_approval.consumed_at IS NULL THEN
      RAISE EXCEPTION 'WORKFLOW_PROVIDER_APPROVAL_NOT_CONSUMED' USING ERRCODE='23514';
    END IF;
  END LOOP;
  IF v_has_credit OR v_expected_count>0 THEN
    PERFORM 1 FROM executive_visuals.billing_credit_accounts
      WHERE owner_id=p_owner_id AND status='active' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'BILLING_ACCOUNT_NOT_ACTIVE' USING ERRCODE='23514'; END IF;
  END IF;
  FOR v_policy IN
    SELECT p.* FROM executive_visuals.video_generation_budget_policies p
    JOIN (SELECT DISTINCT policy_id FROM executive_visuals.workflow_provider_budget_reservations WHERE run_id=p_run_id) used
      ON used.policy_id=p.id
    ORDER BY p.id FOR UPDATE OF p
  LOOP
    IF v_policy.reserved_amount<(
      SELECT coalesce(sum(r.reserved_amount),0) FROM executive_visuals.workflow_provider_budget_reservations r
      WHERE r.run_id=p_run_id AND r.policy_id=v_policy.id AND r.state='reserved'
    ) THEN
      RAISE EXCEPTION 'WORKFLOW_PROVIDER_POLICY_RESERVATION_DRIFT' USING ERRCODE='23514';
    END IF;
  END LOOP;

  FOR v_reservation IN
    SELECT * FROM executive_visuals.workflow_provider_budget_reservations
    WHERE run_id=p_run_id ORDER BY policy_id,node_id FOR UPDATE
  LOOP
    SELECT item.value INTO v_evidence
    FROM jsonb_array_elements(p_provider_evidence) item(value)
    WHERE item.value->>'nodeId'=v_reservation.node_id;
    IF v_evidence IS NULL OR v_evidence->>'provider'<>v_reservation.provider
      OR v_evidence->>'model'<>v_reservation.model OR v_evidence->>'currency'<>v_reservation.currency THEN
      RAISE EXCEPTION 'WORKFLOW_PROVIDER_SETTLEMENT_SCOPE_MISMATCH' USING ERRCODE='23514';
    END IF;
    v_actual_amount:=(v_evidence->>'actualAmount')::numeric;
    IF v_reservation.state<>'reserved' OR v_actual_amount>v_reservation.reserved_amount THEN
      RAISE EXCEPTION 'WORKFLOW_PROVIDER_ACTUAL_COST_EXCEEDS_RESERVATION' USING ERRCODE='23514';
    END IF;
    IF v_evidence->>'evidenceType' IN ('verified_no_submission','verified_no_charge_cancellation','verified_no_charge_failure') THEN
      IF v_actual_amount<>0 THEN RAISE EXCEPTION 'WORKFLOW_NO_CHARGE_EVIDENCE_HAS_COST' USING ERRCODE='23514'; END IF;
      UPDATE executive_visuals.workflow_provider_budget_reservations
        SET actual_amount=0,state='released',updated_at=greatest(clock_timestamp(),v_reservation.updated_at+interval '1 microsecond')
        WHERE id=v_reservation.id;
    ELSE
      IF coalesce(v_evidence->>'providerTaskId','')='' THEN
        RAISE EXCEPTION 'WORKFLOW_PROVIDER_TASK_RECEIPT_REQUIRED' USING ERRCODE='23514';
      END IF;
      INSERT INTO executive_visuals.workflow_provider_cost_ledger(
        run_id,job_id,node_id,owner_id,project_id,provider,model,provider_task_id,currency,
        reserved_amount,actual_amount,evidence_type,evidence_reference,evidence_id,idempotency_key
      ) VALUES (
        p_run_id,v_quote.job_id,v_reservation.node_id,p_owner_id,v_reservation.project_id,
        v_reservation.provider,v_reservation.model,v_evidence->>'providerTaskId',v_reservation.currency,
        v_reservation.reserved_amount,v_actual_amount,v_evidence->>'evidenceType',
        v_evidence->>'evidenceReference',v_evidence->>'evidenceId',
        'workflow-provider-cost:'||p_run_id::text||':'||md5(v_reservation.node_id)
      );
      v_billed_receipt:=true;
      UPDATE executive_visuals.workflow_provider_budget_reservations
        SET actual_amount=v_actual_amount,state='settled',updated_at=greatest(clock_timestamp(),v_reservation.updated_at+interval '1 microsecond')
        WHERE id=v_reservation.id;
    END IF;
    v_provider_total:=v_provider_total+v_actual_amount;
    UPDATE executive_visuals.video_generation_budget_policies
      SET reserved_amount=reserved_amount-v_reservation.reserved_amount,
        spent_amount=spent_amount+v_actual_amount,updated_at=clock_timestamp()
      WHERE id=v_reservation.policy_id;
  END LOOP;

  v_credit_adjustment:=coalesce(v_credit.reserved_credits,0)-p_actual_credits;
  IF v_credit_adjustment>0 THEN
    INSERT INTO executive_visuals.billing_credit_ledger(
      owner_id,amount,event_type,reference_id,idempotency_key,description,evidence
    ) VALUES (
      p_owner_id,v_credit_adjustment,'generation_refund',v_quote.job_id,
      'workflow-credit-finalize:'||v_credit.id::text,
      'Workflow credits released after verified provider-cost settlement',
      jsonb_build_object('runId',p_run_id,'quoteHash',v_quote.quote_hash,
        'actualCredits',p_actual_credits,'providerCostTotal',v_provider_total,'providerEvidence',p_provider_evidence)
    );
  END IF;
  IF v_has_credit THEN
    UPDATE executive_visuals.billing_credit_reservations
      SET actual_credits=p_actual_credits,
        state=CASE WHEN p_actual_credits>0 THEN 'settled' ELSE 'released' END,
        evidence=jsonb_build_object('runId',p_run_id,'quoteHash',v_quote.quote_hash,
          'terminalStatus',p_terminal_status,'providerEvidence',p_provider_evidence),
        settled_at=clock_timestamp()
      WHERE id=v_credit.id;
  END IF;
  v_quote_state:=CASE WHEN p_actual_credits>0 OR v_provider_total>0 OR v_billed_receipt THEN 'settled' ELSE 'released' END;
  UPDATE executive_visuals.workflow_financial_quotes
    SET state=v_quote_state,terminal_status=p_terminal_status,actual_credits=p_actual_credits,
      provider_cost_total=v_provider_total,settlement_evidence=p_provider_evidence,
      settlement_output=p_output,settlement_error=p_error,settled_at=clock_timestamp()
    WHERE run_id=p_run_id AND state='reserved';

  SELECT executive_visuals.set_workflow_run_state_v1(
    p_job_id,p_worker_id,p_lease_token,p_run_id,p_terminal_status,p_error
  ) INTO v_changed;
  IF v_changed IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'WORKFLOW_FINANCIAL_LEASE_FINALIZATION_FAILED' USING ERRCODE='40001';
  END IF;
  v_job_status:=CASE p_terminal_status WHEN 'completed' THEN 'succeeded' WHEN 'partial' THEN 'partial'
    WHEN 'failed' THEN 'failed' ELSE 'cancelled' END;
  UPDATE executive_visuals.jobs
    SET output=CASE WHEN p_output IS NULL THEN output ELSE jsonb_build_object('runId',p_run_id,'status',p_terminal_status,'result',p_output) END,
      error=p_error,updated_at=clock_timestamp()
    WHERE id=p_job_id AND status=v_job_status;
  INSERT INTO executive_visuals.job_events(job_id,owner_id,event_type,event_data)
    VALUES(p_job_id,p_owner_id,'workflow.financial.finalized',
      jsonb_build_object('runId',p_run_id,'quoteHash',v_quote.quote_hash,
        'terminalStatus',p_terminal_status,'actualCredits',p_actual_credits,
        'creditAdjustment',v_credit_adjustment,'providerCostTotal',v_provider_total));
  SELECT coalesce(sum(amount),0) INTO v_balance
    FROM executive_visuals.billing_credit_ledger WHERE owner_id=p_owner_id;
  RETURN QUERY SELECT p_run_id,p_job_id,p_terminal_status,true,false,v_quote.quote_hash,
    v_provider_total,v_credit_adjustment,v_balance;
END;
$function$;


REVOKE ALL ON FUNCTION executive_visuals.finalize_workflow_execution_financials_v1(uuid,uuid,text,uuid,uuid,text,bigint,jsonb,jsonb,jsonb)
  FROM PUBLIC, executive_visuals_api_login, executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.finalize_workflow_execution_financials_v1(uuid,uuid,text,uuid,uuid,text,bigint,jsonb,jsonb,jsonb)
  TO executive_visuals_worker_login;

COMMIT;
