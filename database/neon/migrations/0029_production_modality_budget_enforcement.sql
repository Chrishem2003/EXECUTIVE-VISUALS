-- Executive Visuals: enforce production-policy modality, monthly spend and concurrency caps.
-- Source-controlled for isolated Neon staging review. Do not apply to production without approval.
BEGIN;

ALTER TABLE executive_visuals.video_generation_budget_policies
  ADD COLUMN IF NOT EXISTS modality text NOT NULL DEFAULT 'video'
    CHECK (modality IN ('image','video','audio')),
  ADD COLUMN IF NOT EXISTS monthly_spend_limit_amount numeric(14,6),
  ADD COLUMN IF NOT EXISTS max_concurrent_jobs integer NOT NULL DEFAULT 100
    CHECK (max_concurrent_jobs BETWEEN 1 AND 100);

UPDATE executive_visuals.video_generation_budget_policies
SET monthly_spend_limit_amount=spend_limit_amount
WHERE monthly_spend_limit_amount IS NULL;

ALTER TABLE executive_visuals.video_generation_budget_policies
  ALTER COLUMN monthly_spend_limit_amount SET NOT NULL,
  ALTER COLUMN monthly_spend_limit_amount SET DEFAULT 1000000,
  ADD CONSTRAINT ev_video_budget_monthly_limit_positive
    CHECK (monthly_spend_limit_amount>0 AND monthly_spend_limit_amount<=1000000);

CREATE INDEX IF NOT EXISTS ev_video_budget_modality_scope
  ON executive_visuals.video_generation_budget_policies(owner_id,project_id,modality,enabled);

CREATE OR REPLACE FUNCTION executive_visuals.configure_video_budget_policy_v2(
  p_owner_id uuid,
  p_project_id uuid,
  p_provider text,
  p_model text,
  p_currency text,
  p_spend_limit numeric,
  p_max_per_job numeric,
  p_monthly_spend_limit numeric,
  p_max_concurrent_jobs integer,
  p_modality text,
  p_rolling_24h_limit integer,
  p_enabled boolean
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals
AS $function$
DECLARE result_id uuid; current_row executive_visuals.video_generation_budget_policies;
BEGIN
  IF p_owner_id IS NULL OR p_provider IS NULL OR char_length(p_provider) NOT BETWEEN 1 AND 100
    OR p_model IS NULL OR char_length(p_model) NOT BETWEEN 1 AND 160
    OR p_currency !~ '^[A-Z]{3}$' OR p_spend_limit<=0 OR p_spend_limit>1000000
    OR p_max_per_job<=0 OR p_max_per_job>p_spend_limit
    OR p_monthly_spend_limit<=0 OR p_monthly_spend_limit>1000000
    OR p_max_concurrent_jobs NOT BETWEEN 1 AND 100
    OR p_modality NOT IN ('image','video','audio')
    OR p_rolling_24h_limit NOT BETWEEN 0 AND 10000
    OR p_enabled IS NULL THEN
    RAISE EXCEPTION 'VIDEO_BUDGET_POLICY_ARGUMENTS_INVALID';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    p_owner_id::text||':'||coalesce(p_project_id::text,'global')||':'||p_modality,0));
  SELECT * INTO current_row
  FROM executive_visuals.video_generation_budget_policies
  WHERE owner_id=p_owner_id AND project_id IS NOT DISTINCT FROM p_project_id
    AND provider=p_provider AND model=p_model FOR UPDATE;
  IF current_row.id IS NULL THEN
    INSERT INTO executive_visuals.video_generation_budget_policies(
      owner_id,project_id,provider,model,currency,spend_limit_amount,max_per_job_amount,
      rolling_24h_request_limit,enabled,modality,monthly_spend_limit_amount,max_concurrent_jobs)
    VALUES(p_owner_id,p_project_id,p_provider,p_model,p_currency,p_spend_limit,p_max_per_job,
      p_rolling_24h_limit,p_enabled,p_modality,p_monthly_spend_limit,p_max_concurrent_jobs)
    RETURNING id INTO result_id;
  ELSE
    IF current_row.currency<>p_currency AND (current_row.reserved_amount>0 OR current_row.spent_amount>0) THEN
      RAISE EXCEPTION 'VIDEO_BUDGET_POLICY_CURRENCY_LOCKED';
    END IF;
    IF p_spend_limit<current_row.reserved_amount+current_row.spent_amount THEN
      RAISE EXCEPTION 'VIDEO_BUDGET_LIMIT_BELOW_COMMITTED_SPEND';
    END IF;
    UPDATE executive_visuals.video_generation_budget_policies
    SET currency=p_currency,spend_limit_amount=p_spend_limit,max_per_job_amount=p_max_per_job,
      rolling_24h_request_limit=p_rolling_24h_limit,enabled=p_enabled,modality=p_modality,
      monthly_spend_limit_amount=p_monthly_spend_limit,max_concurrent_jobs=p_max_concurrent_jobs,
      updated_at=clock_timestamp()
    WHERE id=current_row.id RETURNING id INTO result_id;
  END IF;
  RETURN result_id;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.enforce_production_modality_budget_v1()
RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog,executive_visuals
AS $function$
DECLARE
  p executive_visuals.video_generation_budget_policies%ROWTYPE;
  month_start timestamptz;
  monthly_actual numeric(14,6);
  monthly_reserved numeric(14,6);
  concurrent_count integer;
BEGIN
  SELECT * INTO p
  FROM executive_visuals.video_generation_budget_policies
  WHERE id=NEW.policy_id;
  IF p.id IS NULL OR NOT p.enabled OR p.modality NOT IN ('image','video','audio') THEN
    RAISE EXCEPTION 'PRODUCTION_MODALITY_POLICY_DISABLED';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    p.owner_id::text||':'||coalesce(p.project_id::text,'global')||':'||p.modality,0));
  SELECT * INTO p
  FROM executive_visuals.video_generation_budget_policies
  WHERE id=NEW.policy_id FOR UPDATE;
  IF p.id IS NULL OR NOT p.enabled OR p.modality NOT IN ('image','video','audio') THEN
    RAISE EXCEPTION 'PRODUCTION_MODALITY_POLICY_DISABLED';
  END IF;
  IF NEW.owner_id<>p.owner_id OR NEW.project_id IS DISTINCT FROM p.project_id
    OR lower(NEW.provider)<>lower(p.provider) OR NEW.model<>p.model THEN
    RAISE EXCEPTION 'PRODUCTION_MODALITY_POLICY_SCOPE_MISMATCH';
  END IF;

  month_start=date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';

  SELECT coalesce(sum(c.actual_amount),0) INTO monthly_actual
  FROM (
    SELECT actual_amount,owner_id,project_id,provider,model,created_at
    FROM executive_visuals.video_generation_cost_ledger
    UNION ALL
    SELECT actual_amount,owner_id,project_id,provider,model,created_at
    FROM executive_visuals.workflow_provider_cost_ledger
  ) c
  JOIN executive_visuals.video_generation_budget_policies bp
    ON bp.owner_id=c.owner_id AND bp.project_id IS NOT DISTINCT FROM c.project_id
    AND lower(bp.provider)=lower(c.provider) AND bp.model=c.model
  WHERE c.owner_id=p.owner_id AND c.project_id IS NOT DISTINCT FROM p.project_id
    AND bp.modality=p.modality AND c.created_at>=month_start;

  SELECT coalesce(sum(r.reserved_amount),0),count(*)::integer
  INTO monthly_reserved,concurrent_count
  FROM (
    SELECT policy_id,owner_id,project_id,provider,model,reserved_amount,state
    FROM executive_visuals.video_generation_budget_reservations
    UNION ALL
    SELECT policy_id,owner_id,project_id,provider,model,reserved_amount,state
    FROM executive_visuals.workflow_provider_budget_reservations
  ) r
  JOIN executive_visuals.video_generation_budget_policies bp ON bp.id=r.policy_id
  WHERE r.owner_id=p.owner_id AND r.project_id IS NOT DISTINCT FROM p.project_id
    AND bp.modality=p.modality AND r.state='reserved';

  IF concurrent_count>=p.max_concurrent_jobs THEN
    RAISE EXCEPTION 'PRODUCTION_MODALITY_CONCURRENCY_LIMIT';
  END IF;
  IF monthly_actual+monthly_reserved+NEW.reserved_amount>p.monthly_spend_limit_amount THEN
    RAISE EXCEPTION 'PRODUCTION_MODALITY_MONTHLY_SPEND_LIMIT';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.guard_production_modality_policy_update_v1()
RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog,executive_visuals
AS $function$
DECLARE
  month_start timestamptz;
  monthly_actual numeric(14,6);
  monthly_reserved numeric(14,6);
  concurrent_count integer;
  committed_route_count integer;
BEGIN
  IF NEW.owner_id<>OLD.owner_id OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.provider<>OLD.provider OR NEW.model<>OLD.model THEN
    RAISE EXCEPTION 'PRODUCTION_MODALITY_POLICY_SCOPE_IMMUTABLE';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    OLD.owner_id::text||':'||coalesce(OLD.project_id::text,'global')||':'||OLD.modality,0));
  IF NEW.modality<>OLD.modality THEN
    SELECT count(*) INTO committed_route_count
    FROM (
      SELECT policy_id,state FROM executive_visuals.video_generation_budget_reservations
      UNION ALL
      SELECT policy_id,state FROM executive_visuals.workflow_provider_budget_reservations
    ) r
    WHERE r.policy_id=OLD.id;
    IF committed_route_count>0 OR OLD.reserved_amount>0 OR OLD.spent_amount>0 THEN
      RAISE EXCEPTION 'PRODUCTION_MODALITY_POLICY_WITH_HISTORY_IMMUTABLE';
    END IF;
  END IF;
  month_start=date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  SELECT coalesce(sum(c.actual_amount),0) INTO monthly_actual
  FROM (
    SELECT actual_amount,owner_id,project_id,provider,model,created_at FROM executive_visuals.video_generation_cost_ledger
    UNION ALL
    SELECT actual_amount,owner_id,project_id,provider,model,created_at FROM executive_visuals.workflow_provider_cost_ledger
  ) c
  JOIN executive_visuals.video_generation_budget_policies bp
    ON bp.owner_id=c.owner_id AND bp.project_id IS NOT DISTINCT FROM c.project_id
    AND lower(bp.provider)=lower(c.provider) AND bp.model=c.model
  WHERE c.owner_id=OLD.owner_id AND c.project_id IS NOT DISTINCT FROM OLD.project_id
    AND bp.modality=OLD.modality AND c.created_at>=month_start;
  SELECT coalesce(sum(r.reserved_amount),0),count(*)::integer
  INTO monthly_reserved,concurrent_count
  FROM (
    SELECT policy_id,owner_id,project_id,reserved_amount,state FROM executive_visuals.video_generation_budget_reservations
    UNION ALL
    SELECT policy_id,owner_id,project_id,reserved_amount,state FROM executive_visuals.workflow_provider_budget_reservations
  ) r
  JOIN executive_visuals.video_generation_budget_policies bp ON bp.id=r.policy_id
  WHERE r.owner_id=OLD.owner_id AND r.project_id IS NOT DISTINCT FROM OLD.project_id
    AND bp.modality=OLD.modality AND r.state='reserved';
  IF NEW.monthly_spend_limit_amount<monthly_actual+monthly_reserved THEN
    RAISE EXCEPTION 'PRODUCTION_MODALITY_MONTHLY_LIMIT_BELOW_COMMITTED';
  END IF;
  IF NEW.max_concurrent_jobs<concurrent_count THEN
    RAISE EXCEPTION 'PRODUCTION_MODALITY_CONCURRENCY_LIMIT_BELOW_ACTIVE';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS ev_production_modality_policy_update_guard ON executive_visuals.video_generation_budget_policies;
CREATE TRIGGER ev_production_modality_policy_update_guard
BEFORE UPDATE OF monthly_spend_limit_amount,max_concurrent_jobs,modality,owner_id,project_id,provider,model
ON executive_visuals.video_generation_budget_policies
FOR EACH ROW EXECUTE FUNCTION executive_visuals.guard_production_modality_policy_update_v1();

DROP TRIGGER IF EXISTS ev_video_budget_production_guard ON executive_visuals.video_generation_budget_reservations;
CREATE TRIGGER ev_video_budget_production_guard
BEFORE INSERT ON executive_visuals.video_generation_budget_reservations
FOR EACH ROW EXECUTE FUNCTION executive_visuals.enforce_production_modality_budget_v1();

DROP TRIGGER IF EXISTS ev_workflow_budget_production_guard ON executive_visuals.workflow_provider_budget_reservations;
CREATE TRIGGER ev_workflow_budget_production_guard
BEFORE INSERT ON executive_visuals.workflow_provider_budget_reservations
FOR EACH ROW EXECUTE FUNCTION executive_visuals.enforce_production_modality_budget_v1();

REVOKE ALL ON FUNCTION executive_visuals.configure_video_budget_policy_v2(
  uuid,uuid,text,text,text,numeric,numeric,numeric,integer,text,integer,boolean
) FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.enforce_production_modality_budget_v1()
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.guard_production_modality_policy_update_v1()
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
COMMIT;
