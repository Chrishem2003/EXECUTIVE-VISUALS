-- Batch 336: defense-in-depth idempotency for provider settlement evidence.
-- Source-controlled only. Do not apply to a hosted database without separate approval.
BEGIN;

-- The application resolver already rejects duplicate evidence IDs. Enforce the
-- same invariant at the durable PostgreSQL boundary so a future worker or RPC
-- caller cannot record one provider receipt against two nodes in one run.
CREATE UNIQUE INDEX IF NOT EXISTS ev_workflow_provider_cost_evidence_per_run
  ON executive_visuals.workflow_provider_cost_ledger(run_id, evidence_id);

CREATE OR REPLACE FUNCTION executive_visuals.guard_workflow_settlement_evidence_ids_v1()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
DECLARE
  v_count integer;
  v_distinct_count integer;
BEGIN
  IF NEW.settlement_evidence IS NULL THEN
    RETURN NEW;
  END IF;
  IF jsonb_typeof(NEW.settlement_evidence) <> 'array' THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_SETTLEMENT_EVIDENCE_INVALID' USING ERRCODE='22023';
  END IF;

  SELECT count(*), count(DISTINCT item.value->>'evidenceId')
    INTO v_count, v_distinct_count
  FROM jsonb_array_elements(NEW.settlement_evidence) AS item(value)
  WHERE jsonb_typeof(item.value)='object'
    AND coalesce(item.value->>'evidenceId','')<>''
    AND char_length(item.value->>'evidenceId')<=256;

  IF v_count<>jsonb_array_length(NEW.settlement_evidence)
    OR v_count<>v_distinct_count THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_SETTLEMENT_EVIDENCE_DUPLICATE_OR_INVALID'
      USING ERRCODE='23505';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS ev_workflow_settlement_evidence_ids_guard
  ON executive_visuals.workflow_financial_quotes;
CREATE TRIGGER ev_workflow_settlement_evidence_ids_guard
  BEFORE INSERT OR UPDATE OF settlement_evidence
  ON executive_visuals.workflow_financial_quotes
  FOR EACH ROW
  EXECUTE FUNCTION executive_visuals.guard_workflow_settlement_evidence_ids_v1();

REVOKE ALL ON FUNCTION executive_visuals.guard_workflow_settlement_evidence_ids_v1()
  FROM PUBLIC, executive_visuals_api_login, executive_visuals_worker_login;

COMMIT;
