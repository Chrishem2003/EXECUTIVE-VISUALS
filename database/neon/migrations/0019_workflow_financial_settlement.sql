-- Batch 246: lease-fenced, evidence-backed workflow financial settlement.
-- This migration extends the Batch 245 admission ledger; it does not provision hosted infrastructure.
BEGIN;

ALTER TABLE executive_visuals.workflow_financial_quotes
  ADD COLUMN terminal_status text CHECK (terminal_status IS NULL OR terminal_status IN ('completed','partial','failed','cancelled')),
  ADD COLUMN actual_credits bigint CHECK (actual_credits IS NULL OR actual_credits>=0),
  ADD COLUMN provider_cost_total numeric(20,6) CHECK (provider_cost_total IS NULL OR provider_cost_total>=0),
  ADD COLUMN settlement_evidence jsonb CHECK (settlement_evidence IS NULL OR jsonb_typeof(settlement_evidence)='array'),
  ADD COLUMN settlement_output jsonb CHECK (settlement_output IS NULL OR jsonb_typeof(settlement_output)='object'),
  ADD COLUMN settlement_error jsonb CHECK (settlement_error IS NULL OR jsonb_typeof(settlement_error)='object');

ALTER TABLE executive_visuals.workflow_financial_quotes
  ADD CONSTRAINT workflow_financial_quote_terminal_state_check CHECK (
    (state='reserved' AND terminal_status IS NULL AND actual_credits IS NULL
      AND provider_cost_total IS NULL AND settlement_evidence IS NULL AND settled_at IS NULL)
    OR
    (state IN ('settled','released') AND terminal_status IS NOT NULL AND actual_credits IS NOT NULL
      AND provider_cost_total IS NOT NULL AND settlement_evidence IS NOT NULL AND settled_at IS NOT NULL)
  );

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
    OR OLD.settled_at IS NOT NULL OR NEW.settled_at IS NULL
    OR NEW.terminal_status IS NULL OR NEW.actual_credits IS NULL
    OR NEW.provider_cost_total IS NULL OR jsonb_typeof(NEW.settlement_evidence)<>'array'
    OR (NEW.terminal_status IN ('completed','partial') AND NEW.settlement_output IS NULL)
    OR (NEW.terminal_status IN ('failed','cancelled') AND NEW.settlement_error IS NULL) THEN
    RAISE EXCEPTION 'WORKFLOW_FINANCIAL_QUOTE_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.set_workflow_run_state_v1(
  p_job_id uuid,p_worker_id text,p_lease_token uuid,p_run_id uuid,p_status text,p_error jsonb DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
DECLARE v_job executive_visuals.jobs%ROWTYPE; v_run executive_visuals.workflow_runs%ROWTYPE;
  v_job_status text; v_finished timestamptz;
BEGIN
  IF p_job_id IS NULL OR p_lease_token IS NULL OR p_run_id IS NULL
    OR p_worker_id IS NULL OR char_length(btrim(p_worker_id)) NOT BETWEEN 1 AND 128
    OR p_status IS NULL OR p_status NOT IN ('running','awaiting_approval','completed','partial','failed','blocked','cancelled')
    OR (p_error IS NOT NULL AND jsonb_typeof(p_error)<>'object') THEN
    RAISE EXCEPTION 'WORKFLOW_STATE_INPUT_INVALID' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_job FROM executive_visuals.jobs
  WHERE id=p_job_id AND status='processing' AND lease_owner=p_worker_id
    AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp()
  FOR UPDATE;
  IF NOT FOUND OR v_job.job_type<>'workflow.execute'
    OR v_job.input->>'runId' IS DISTINCT FROM p_run_id::text THEN RETURN false; END IF;
  IF v_job.cancel_requested_at IS NOT NULL AND p_status<>'cancelled' THEN RETURN false; END IF;
  SELECT * INTO v_run FROM executive_visuals.workflow_runs
  WHERE id=p_run_id AND job_id=p_job_id AND owner_id=v_job.owner_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_status IN ('completed','partial','failed','cancelled')
    AND EXISTS (SELECT 1 FROM executive_visuals.workflow_financial_quotes q
      WHERE q.run_id=p_run_id AND q.state='reserved') THEN
    RAISE EXCEPTION 'WORKFLOW_FINANCIAL_FINALIZATION_REQUIRED' USING ERRCODE='23514';
  END IF;
  IF NOT (
    (v_run.status='queued' AND p_status IN ('running','blocked','failed','cancelled'))
    OR (v_run.status='running' AND p_status IN ('awaiting_approval','completed','partial','failed','blocked','cancelled'))
    OR (v_run.status='blocked' AND p_status IN ('running','awaiting_approval','failed','cancelled'))
    OR (v_run.status='awaiting_approval' AND p_status IN ('running','blocked','failed','cancelled'))
    OR (v_run.status='partial' AND p_status IN ('running','failed','cancelled'))
    OR (v_run.status='failed' AND p_status IN ('running','cancelled'))
    OR v_run.status=p_status
  ) THEN RAISE EXCEPTION 'WORKFLOW_STATE_TRANSITION_INVALID' USING ERRCODE='22023'; END IF;
  UPDATE executive_visuals.workflow_runs SET status=p_status,error=p_error,updated_at=clock_timestamp(),
    completed_at=CASE WHEN p_status IN ('completed','partial','failed','blocked','cancelled') THEN clock_timestamp() ELSE NULL END
  WHERE id=p_run_id AND job_id=p_job_id;
  INSERT INTO executive_visuals.job_events(job_id,owner_id,event_type,event_data)
  VALUES(p_job_id,v_job.owner_id,'workflow.run.status',
    jsonb_build_object('runId',p_run_id,'fromStatus',v_run.status,'toStatus',p_status)
    || CASE WHEN p_error IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('error',p_error) END);
  IF p_status IN ('completed','partial','failed','blocked','cancelled','awaiting_approval') THEN
    v_job_status:=CASE p_status WHEN 'completed' THEN 'succeeded' WHEN 'partial' THEN 'partial'
      WHEN 'failed' THEN 'failed' WHEN 'blocked' THEN 'blocked' WHEN 'awaiting_approval' THEN 'blocked' ELSE 'cancelled' END;
    v_finished:=clock_timestamp();
    UPDATE executive_visuals.jobs SET status=v_job_status,
      progress=CASE WHEN p_status='completed' THEN 100 ELSE progress END,
      output=jsonb_build_object('runId',p_run_id,'status',p_status),error=p_error,
      updated_at=v_finished,completed_at=v_finished,lease_owner=NULL,lease_token=NULL,
      lease_expires_at=NULL,lease_heartbeat_at=NULL
    WHERE id=p_job_id AND status='processing' AND lease_owner=p_worker_id
      AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp();
    IF NOT FOUND THEN RAISE EXCEPTION 'WORKFLOW_STATE_LEASE_LOST_DURING_FINALIZE' USING ERRCODE='40001'; END IF;
    INSERT INTO executive_visuals.job_events(job_id,owner_id,event_type,event_data)
    VALUES(p_job_id,v_job.owner_id,'job.finished',jsonb_build_object('status',v_job_status,'workflowRunId',p_run_id));
  END IF;
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.get_workflow_financial_settlement_context_v1(
  p_owner_id uuid,p_worker_id text,p_lease_token uuid,p_run_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
DECLARE v_quote executive_visuals.workflow_financial_quotes%ROWTYPE; v_reservations jsonb;
  v_job executive_visuals.jobs%ROWTYPE; v_run executive_visuals.workflow_runs%ROWTYPE;
BEGIN
  IF p_run_id IS NULL OR p_owner_id IS NULL OR p_lease_token IS NULL
    OR p_worker_id IS NULL OR char_length(btrim(p_worker_id)) NOT BETWEEN 1 AND 128 THEN
    RAISE EXCEPTION 'WORKFLOW_FINANCIAL_CONTEXT_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;
  SELECT job_id INTO v_run.job_id FROM executive_visuals.workflow_runs WHERE id=p_run_id AND owner_id=p_owner_id;
  IF NOT FOUND OR v_run.job_id IS NULL THEN RAISE EXCEPTION 'WORKFLOW_FINANCIAL_CONTEXT_RUN_INVALID' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_job FROM executive_visuals.jobs WHERE id=v_run.job_id AND owner_id=p_owner_id
    AND job_type='workflow.execute' AND status='processing' AND lease_owner=p_worker_id
    AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp() FOR SHARE;
  IF NOT FOUND OR v_job.input->>'runId' IS DISTINCT FROM p_run_id::text THEN
    RAISE EXCEPTION 'WORKFLOW_FINANCIAL_CONTEXT_LEASE_INVALID' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_run FROM executive_visuals.workflow_runs
    WHERE id=p_run_id AND owner_id=p_owner_id AND job_id=v_job.id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'WORKFLOW_FINANCIAL_CONTEXT_RUN_INVALID' USING ERRCODE='42501'; END IF;
  SELECT q.* INTO v_quote FROM executive_visuals.workflow_financial_quotes q
  WHERE q.run_id=p_run_id AND q.owner_id=p_owner_id FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'nodeId',b.node_id,'provider',b.provider,'model',b.model,'currency',b.currency,
    'reservedAmount',b.reserved_amount,'actualAmount',b.actual_amount,'state',b.state,
    'policyId',b.policy_id,'approvalId',b.approval_id
  ) ORDER BY b.policy_id,b.node_id),'[]'::jsonb)
  INTO v_reservations FROM executive_visuals.workflow_provider_budget_reservations b
  WHERE b.run_id=p_run_id AND b.owner_id=p_owner_id;
  RETURN jsonb_build_object(
    'runId',v_quote.run_id,'jobId',v_job.id,'admissionJobId',v_quote.job_id,'ownerId',v_quote.owner_id,
    'projectId',v_quote.project_id,'workflowId',v_quote.workflow_id,'snapshotHash',v_quote.snapshot_hash,
    'quoteHash',v_quote.quote_hash,'currency',v_quote.currency,'reservedCredits',v_quote.reserved_credits,
    'expiresAt',v_quote.expires_at,'quoteSnapshot',v_quote.quote_snapshot,
    'providerReservations',v_quote.provider_reservations,'providerBudgetReservations',v_reservations,
    'state',v_quote.state,'terminalStatus',v_quote.terminal_status,
    'actualCredits',v_quote.actual_credits,'providerCostTotal',v_quote.provider_cost_total
  );
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.get_workflow_financial_settlement_context_v1(uuid,text,uuid,uuid)
  FROM PUBLIC, executive_visuals_api_login, executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.get_workflow_financial_settlement_context_v1(uuid,uuid,text,uuid,uuid)
  TO executive_visuals_worker_login;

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
    OR jsonb_array_length(p_provider_evidence)<1 OR jsonb_array_length(p_provider_evidence)>500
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
  IF NOT FOUND OR v_credit.reserved_credits<>v_quote.reserved_credits THEN
    RAISE EXCEPTION 'WORKFLOW_FINANCIAL_CREDIT_RESERVATION_MISMATCH' USING ERRCODE='23514';
  END IF;

  IF v_quote.state IN ('settled','released') THEN
    v_job_status:=CASE p_terminal_status WHEN 'completed' THEN 'succeeded' WHEN 'partial' THEN 'partial'
      WHEN 'failed' THEN 'failed' ELSE 'cancelled' END;
    IF v_quote.terminal_status<>p_terminal_status OR v_quote.actual_credits<>p_actual_credits
      OR v_quote.settlement_evidence<>p_provider_evidence OR v_run.status<>p_terminal_status
      OR v_job.status<>v_job_status OR v_credit.actual_credits<>p_actual_credits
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
  IF v_quote.state<>'reserved' OR v_credit.state<>'reserved' THEN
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
  IF p_actual_credits>v_credit.reserved_credits THEN
    RAISE EXCEPTION 'WORKFLOW_ACTUAL_CREDITS_EXCEED_RESERVATION' USING ERRCODE='23514';
  END IF;
  SELECT count(*) INTO v_expected_count FROM executive_visuals.workflow_provider_budget_reservations
    WHERE run_id=p_run_id;
  IF v_expected_count=0 OR v_expected_count<>v_evidence_count THEN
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
  PERFORM 1 FROM executive_visuals.billing_credit_accounts
    WHERE owner_id=p_owner_id AND status='active' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BILLING_ACCOUNT_NOT_ACTIVE' USING ERRCODE='23514'; END IF;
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

  v_credit_adjustment:=v_credit.reserved_credits-p_actual_credits;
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
  UPDATE executive_visuals.billing_credit_reservations
    SET actual_credits=p_actual_credits,
      state=CASE WHEN p_actual_credits>0 THEN 'settled' ELSE 'released' END,
      evidence=jsonb_build_object('runId',p_run_id,'quoteHash',v_quote.quote_hash,
        'terminalStatus',p_terminal_status,'providerEvidence',p_provider_evidence),
      settled_at=clock_timestamp()
    WHERE id=v_credit.id;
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
