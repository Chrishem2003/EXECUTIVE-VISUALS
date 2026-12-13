-- Executive Visuals: fence pre-ingestion customer-credit settlement to the active worker attempt.
-- Additive source-controlled migration. Do not apply to Neon until the separately approved staging migration review.
-- Requires migrations 0001-0013 and the existing settlement v1 function.

BEGIN;

CREATE OR REPLACE FUNCTION executive_visuals.settle_video_generation_customer_credits_fenced_v1(
  p_job_id uuid,
  p_owner_id uuid,
  p_worker_id text,
  p_lease_token uuid,
  p_provider text,
  p_actual_credits bigint,
  p_evidence jsonb
)
RETURNS TABLE(balance bigint, adjustment bigint, replayed boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals
AS $function$
BEGIN
  IF p_job_id IS NULL OR p_owner_id IS NULL OR p_lease_token IS NULL
    OR p_worker_id IS NULL OR char_length(btrim(p_worker_id)) NOT BETWEEN 1 AND 128
    OR p_provider IS NULL OR char_length(btrim(p_provider)) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'VIDEO_CUSTOMER_CREDIT_SETTLEMENT_LEASE_ARGUMENTS_INVALID'
      USING ERRCODE = '22023';
  END IF;

  -- Lock the queue row before calling the existing idempotent settlement.
  -- A recovery/reclaim transaction cannot replace the lease between this
  -- ownership check and the ledger/reservation writes below.
  PERFORM 1
  FROM executive_visuals.jobs
  WHERE id = p_job_id
    AND owner_id = p_owner_id
    AND job_type = 'video.generate'
    AND status = 'processing'
    AND lease_owner = p_worker_id
    AND lease_token = p_lease_token
    AND lease_expires_at > clock_timestamp()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'VIDEO_WORKER_LEASE_LOST'
      USING ERRCODE = '55000';
  END IF;

  RETURN QUERY
  SELECT settled.balance, settled.adjustment, settled.replayed
  FROM executive_visuals.settle_video_generation_customer_credits_v1(
    p_job_id, p_owner_id, p_provider, p_actual_credits, p_evidence
  ) AS settled;
END
$function$;

-- The unfenced function must not remain a worker-callable path.
REVOKE ALL ON FUNCTION executive_visuals.settle_video_generation_customer_credits_v1(uuid,uuid,text,bigint,jsonb)
  FROM PUBLIC, executive_visuals_worker_login, executive_visuals_api_login;
REVOKE ALL ON FUNCTION executive_visuals.settle_video_generation_customer_credits_fenced_v1(uuid,uuid,text,uuid,text,bigint,jsonb)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION executive_visuals.settle_video_generation_customer_credits_fenced_v1(uuid,uuid,text,uuid,text,bigint,jsonb)
  TO executive_visuals_worker_login;

CREATE OR REPLACE FUNCTION executive_visuals.get_video_financial_readiness_v1()
RETURNS TABLE(
  schema_ready boolean,
  credit_ledger_ready boolean,
  budget_ready boolean,
  cost_ledger_ready boolean,
  customer_credit_settlement_ready boolean
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals
AS $function$
  SELECT
    to_regclass('executive_visuals.jobs') IS NOT NULL,
    to_regclass('executive_visuals.billing_credit_ledger') IS NOT NULL
      AND to_regclass('executive_visuals.billing_credit_reservations') IS NOT NULL,
    to_regclass('executive_visuals.video_generation_budget_policies') IS NOT NULL
      AND to_regclass('executive_visuals.video_generation_budget_approvals') IS NOT NULL
      AND to_regclass('executive_visuals.video_generation_budget_reservations') IS NOT NULL,
    to_regclass('executive_visuals.video_generation_cost_ledger') IS NOT NULL,
    to_regprocedure('executive_visuals.settle_video_generation_customer_credits_fenced_v1(uuid,uuid,text,uuid,text,bigint,jsonb)') IS NOT NULL;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.get_video_financial_readiness_v1() FROM PUBLIC;

COMMIT;
