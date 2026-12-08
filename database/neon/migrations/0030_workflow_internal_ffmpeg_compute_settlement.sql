-- Batch 459: enable lease-checked, owner-approved internal FFmpeg timeline compute receipts.
-- Source-controlled only. Do not apply to hosted staging or production without explicit approval.
BEGIN;

ALTER TABLE executive_visuals.workflow_provider_operations
  DROP CONSTRAINT workflow_provider_operations_operation_check;
ALTER TABLE executive_visuals.workflow_provider_operations
  ADD CONSTRAINT workflow_provider_operations_operation_check
  CHECK (operation IN ('speech','sound_effect','dubbing','timeline_render'));

ALTER TABLE executive_visuals.workflow_provider_operations
  DROP CONSTRAINT ev_workflow_provider_operation_rate_card_snapshot_check;
ALTER TABLE executive_visuals.workflow_provider_operations
  ADD CONSTRAINT ev_workflow_provider_operation_rate_card_snapshot_check
  CHECK (rate_card_snapshot IS NULL OR (
    jsonb_typeof(rate_card_snapshot)='object'
    AND octet_length(rate_card_snapshot::text)<=8192
    AND rate_card_snapshot->>'provider'=provider
    AND rate_card_snapshot->>'model'=model
    AND rate_card_snapshot->>'currency'='USD'
    AND NULLIF(btrim(rate_card_snapshot->>'version'),'') IS NOT NULL
    AND (
      (operation='timeline_render' AND provider='ffmpeg' AND model='cloud-timeline-renderer' AND rate_card_snapshot->>'billingUnit'='render_second')
      OR
      (operation<>'timeline_render' AND rate_card_snapshot->>'billingUnit' IN ('character_block','minute'))
    )
    AND length(COALESCE(rate_card_snapshot->>'sourceFingerprint',''))=64
    AND rate_card_snapshot->>'sourceFingerprint' !~ '[^a-f0-9]'
    AND jsonb_typeof(rate_card_snapshot->'rates')='object'
    AND (operation<>'timeline_render' OR COALESCE((rate_card_snapshot->'rates'->>'renderSecondMinor') ~ '^[1-9][0-9]{0,9}

REVOKE ALL ON FUNCTION executive_visuals.begin_workflow_provider_operation_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric,jsonb)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
CREATE OR REPLACE FUNCTION executive_visuals.begin_workflow_provider_operation_v1(
  p_run_id uuid,p_job_id uuid,p_owner_id uuid,p_project_id uuid,p_node_id text,
  p_provider text,p_model text,p_operation text,p_idempotency_key text,p_request_hash text,p_maximum_usd numeric,
  p_rate_card_snapshot jsonb
) RETURNS TABLE(operation_id uuid,state text,result jsonb,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_row executive_visuals.workflow_provider_operations%ROWTYPE; v_inserted integer;
BEGIN
  IF p_run_id IS NULL OR p_job_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL
    OR p_node_id IS NULL OR char_length(p_node_id) NOT BETWEEN 1 AND 256
    OR p_provider IS NULL OR p_provider !~ '^[a-z0-9][a-z0-9._-]{0,99}$'
    OR p_model IS NULL OR char_length(p_model) NOT BETWEEN 1 AND 160
    OR p_operation IS NULL OR p_operation NOT IN ('speech','sound_effect','dubbing','timeline_render')
    OR p_idempotency_key IS NULL OR char_length(p_idempotency_key) NOT BETWEEN 8 AND 180
    OR p_idempotency_key <> 'workflow:'||p_run_id::text||':'||p_node_id
    OR p_request_hash IS NULL OR p_request_hash !~ '^[a-f0-9]{64}$'
    OR p_maximum_usd IS NULL OR p_maximum_usd<=0 OR p_maximum_usd>1000000
    OR p_rate_card_snapshot IS NULL OR jsonb_typeof(p_rate_card_snapshot)<>'object'
    OR octet_length(p_rate_card_snapshot::text)>8192
    OR p_rate_card_snapshot->>'provider' IS DISTINCT FROM p_provider
    OR p_rate_card_snapshot->>'model' IS DISTINCT FROM p_model
    OR p_rate_card_snapshot->>'currency' IS DISTINCT FROM 'USD'
    OR NULLIF(btrim(p_rate_card_snapshot->>'version'),'') IS NULL
    OR NULLIF(btrim(p_rate_card_snapshot->>'billingUnit'),'') IS NULL
    OR p_rate_card_snapshot->>'billingUnit' NOT IN ('character_block','minute','render_second')
    OR (p_operation='timeline_render' AND (p_provider<>'ffmpeg' OR p_model<>'cloud-timeline-renderer' OR p_rate_card_snapshot->>'billingUnit'<>'render_second'))
    OR (p_operation<>'timeline_render' AND p_rate_card_snapshot->>'billingUnit'='render_second')
    OR (p_operation='timeline_render' AND COALESCE(p_rate_card_snapshot->'rates'->>'renderSecondMinor','') !~ '^[1-9][0-9]{0,9}(btrim(p_rate_card_snapshot->>'sourceType'),'') IS NULL
    OR p_rate_card_snapshot->>'sourceType' NOT IN ('provider_pricing','provider_contract','admin_verified')
    OR NULLIF(btrim(p_rate_card_snapshot->>'verificationStatus'),'') IS NULL
    OR p_rate_card_snapshot->>'verificationStatus' NOT IN ('source_linked','contract_attested','admin_attested')
    OR (p_rate_card_snapshot->>'sourceType'='provider_pricing' AND p_rate_card_snapshot->>'verificationStatus'<>'source_linked')
    OR (p_rate_card_snapshot->>'sourceType'='provider_contract' AND p_rate_card_snapshot->>'verificationStatus'<>'contract_attested')
    OR (p_rate_card_snapshot->>'sourceType'='admin_verified' AND p_rate_card_snapshot->>'verificationStatus'<>'admin_attested')
    OR NULLIF(btrim(p_rate_card_snapshot->>'sourceReference'),'') IS NULL
    OR (p_rate_card_snapshot->>'sourceType'='provider_pricing' AND
      (NULLIF(btrim(p_rate_card_snapshot->>'sourceUrl'),'') IS NULL OR p_rate_card_snapshot->>'sourceUrl' NOT LIKE 'https://%'))
    OR length(COALESCE(p_rate_card_snapshot->>'sourceFingerprint',''))<>64
    OR p_rate_card_snapshot->>'sourceFingerprint' ~ '[^a-f0-9]'
    OR NULLIF(btrim(p_rate_card_snapshot->>'sourceCheckedAt'),'') IS NULL
    OR NULLIF(btrim(p_rate_card_snapshot->>'effectiveFrom'),'') IS NULL
    OR NULLIF(btrim(p_rate_card_snapshot->>'verifiedAt'),'') IS NULL
    OR jsonb_typeof(p_rate_card_snapshot->'rates') IS DISTINCT FROM 'object'
    THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;

  IF NULLIF(btrim(p_rate_card_snapshot->>'sourceFreshnessMaxDays'),'') IS NULL
    OR length(p_rate_card_snapshot->>'sourceFreshnessMaxDays')>3
    OR p_rate_card_snapshot->>'sourceFreshnessMaxDays' !~ '^[0-9]{1,3}$' THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;
  IF (p_rate_card_snapshot->>'sourceFreshnessMaxDays')::integer NOT BETWEEN 1 AND 365
    OR jsonb_object_length(p_rate_card_snapshot->'rates') NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_each_text(p_rate_card_snapshot->'rates') AS item(key,value)
    WHERE item.key !~ '^[A-Za-z]' OR item.key ~ '[^A-Za-z0-9_]' OR length(item.key)>80
      OR item.value='' OR item.value !~ '^[0-9]{1,10}$'
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_each_text(p_rate_card_snapshot->'rates') AS item(key,value)
    WHERE item.value ~ '^[0-9]{1,10}$' AND item.value::numeric>1000000000
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM executive_visuals.workflow_runs r
    WHERE r.id=p_run_id AND r.job_id=p_job_id AND r.owner_id=p_owner_id AND r.project_id=p_project_id
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_SCOPE_INVALID' USING ERRCODE='42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM executive_visuals.workflow_provider_budget_reservations b
    JOIN executive_visuals.workflow_provider_budget_approvals a ON a.id=b.approval_id
    WHERE b.run_id=p_run_id AND b.job_id=p_job_id AND b.owner_id=p_owner_id AND b.project_id=p_project_id
      AND b.node_id=p_node_id AND b.provider=p_provider AND b.model=p_model AND b.currency='USD'
      AND b.state='reserved' AND b.reserved_amount=p_maximum_usd
      AND a.owner_id=p_owner_id AND a.project_id=p_project_id AND a.node_id=p_node_id
      AND a.provider=p_provider AND a.model=p_model AND a.request_hash=p_request_hash
      AND a.currency='USD' AND a.approved_max_amount>=p_maximum_usd AND a.expires_at>clock_timestamp()
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESERVATION_INVALID' USING ERRCODE='23514';
  END IF;

  INSERT INTO executive_visuals.workflow_provider_operations(
    run_id,job_id,owner_id,project_id,node_id,provider,model,operation,idempotency_key,request_hash,maximum_usd,rate_card_snapshot
  ) VALUES (
    p_run_id,p_job_id,p_owner_id,p_project_id,p_node_id,p_provider,p_model,p_operation,p_idempotency_key,p_request_hash,p_maximum_usd,p_rate_card_snapshot
  ) ON CONFLICT (run_id,node_id,provider,operation) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  SELECT * INTO v_row FROM executive_visuals.workflow_provider_operations
  WHERE run_id=p_run_id AND node_id=p_node_id AND provider=p_provider AND operation=p_operation
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_JOURNAL_FAILED' USING ERRCODE='55000';
  END IF;
  IF v_row.job_id<>p_job_id OR v_row.owner_id<>p_owner_id OR v_row.project_id<>p_project_id
    OR v_row.model<>p_model OR v_row.idempotency_key<>p_idempotency_key
    OR v_row.request_hash<>p_request_hash OR v_row.maximum_usd<>p_maximum_usd OR v_row.rate_card_snapshot IS DISTINCT FROM p_rate_card_snapshot THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
  END IF;

  RETURN QUERY SELECT v_row.id,
    CASE WHEN v_row.state='new' THEN 'new'
         WHEN v_row.state='completed' THEN 'completed'
         ELSE 'reconciliation_required' END,
    v_row.result,(v_inserted=0);
END;
$function$;

GRANT EXECUTE ON FUNCTION executive_visuals.begin_workflow_provider_operation_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric,jsonb)
  TO executive_visuals_worker_login;

COMMENT ON CONSTRAINT workflow_provider_operations_operation_check ON executive_visuals.workflow_provider_operations IS
  'Internal timeline_render operations are permitted only through the exact ffmpeg/cloud-timeline-renderer rate-card contract.';

COMMIT;
,false))
  ));

REVOKE ALL ON FUNCTION executive_visuals.begin_workflow_provider_operation_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric,jsonb)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
CREATE OR REPLACE FUNCTION executive_visuals.begin_workflow_provider_operation_v1(
  p_run_id uuid,p_job_id uuid,p_owner_id uuid,p_project_id uuid,p_node_id text,
  p_provider text,p_model text,p_operation text,p_idempotency_key text,p_request_hash text,p_maximum_usd numeric,
  p_rate_card_snapshot jsonb
) RETURNS TABLE(operation_id uuid,state text,result jsonb,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_row executive_visuals.workflow_provider_operations%ROWTYPE; v_inserted integer;
BEGIN
  IF p_run_id IS NULL OR p_job_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL
    OR p_node_id IS NULL OR char_length(p_node_id) NOT BETWEEN 1 AND 256
    OR p_provider IS NULL OR p_provider !~ '^[a-z0-9][a-z0-9._-]{0,99}$'
    OR p_model IS NULL OR char_length(p_model) NOT BETWEEN 1 AND 160
    OR p_operation IS NULL OR p_operation NOT IN ('speech','sound_effect','dubbing','timeline_render')
    OR p_idempotency_key IS NULL OR char_length(p_idempotency_key) NOT BETWEEN 8 AND 180
    OR p_idempotency_key <> 'workflow:'||p_run_id::text||':'||p_node_id
    OR p_request_hash IS NULL OR p_request_hash !~ '^[a-f0-9]{64}$'
    OR p_maximum_usd IS NULL OR p_maximum_usd<=0 OR p_maximum_usd>1000000
    OR p_rate_card_snapshot IS NULL OR jsonb_typeof(p_rate_card_snapshot)<>'object'
    OR octet_length(p_rate_card_snapshot::text)>8192
    OR p_rate_card_snapshot->>'provider' IS DISTINCT FROM p_provider
    OR p_rate_card_snapshot->>'model' IS DISTINCT FROM p_model
    OR p_rate_card_snapshot->>'currency' IS DISTINCT FROM 'USD'
    OR NULLIF(btrim(p_rate_card_snapshot->>'version'),'') IS NULL
    OR NULLIF(btrim(p_rate_card_snapshot->>'billingUnit'),'') IS NULL
    OR p_rate_card_snapshot->>'billingUnit' NOT IN ('character_block','minute','render_second')
    OR (p_operation='timeline_render' AND (p_provider<>'ffmpeg' OR p_model<>'cloud-timeline-renderer' OR p_rate_card_snapshot->>'billingUnit'<>'render_second'))
    OR (p_operation<>'timeline_render' AND p_rate_card_snapshot->>'billingUnit'='render_second')
    OR NULLIF(btrim(p_rate_card_snapshot->>'sourceType'),'') IS NULL
    OR p_rate_card_snapshot->>'sourceType' NOT IN ('provider_pricing','provider_contract','admin_verified')
    OR NULLIF(btrim(p_rate_card_snapshot->>'verificationStatus'),'') IS NULL
    OR p_rate_card_snapshot->>'verificationStatus' NOT IN ('source_linked','contract_attested','admin_attested')
    OR (p_rate_card_snapshot->>'sourceType'='provider_pricing' AND p_rate_card_snapshot->>'verificationStatus'<>'source_linked')
    OR (p_rate_card_snapshot->>'sourceType'='provider_contract' AND p_rate_card_snapshot->>'verificationStatus'<>'contract_attested')
    OR (p_rate_card_snapshot->>'sourceType'='admin_verified' AND p_rate_card_snapshot->>'verificationStatus'<>'admin_attested')
    OR NULLIF(btrim(p_rate_card_snapshot->>'sourceReference'),'') IS NULL
    OR (p_rate_card_snapshot->>'sourceType'='provider_pricing' AND
      (NULLIF(btrim(p_rate_card_snapshot->>'sourceUrl'),'') IS NULL OR p_rate_card_snapshot->>'sourceUrl' NOT LIKE 'https://%'))
    OR length(COALESCE(p_rate_card_snapshot->>'sourceFingerprint',''))<>64
    OR p_rate_card_snapshot->>'sourceFingerprint' ~ '[^a-f0-9]'
    OR NULLIF(btrim(p_rate_card_snapshot->>'sourceCheckedAt'),'') IS NULL
    OR NULLIF(btrim(p_rate_card_snapshot->>'effectiveFrom'),'') IS NULL
    OR NULLIF(btrim(p_rate_card_snapshot->>'verifiedAt'),'') IS NULL
    OR jsonb_typeof(p_rate_card_snapshot->'rates') IS DISTINCT FROM 'object'
    THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;

  IF NULLIF(btrim(p_rate_card_snapshot->>'sourceFreshnessMaxDays'),'') IS NULL
    OR length(p_rate_card_snapshot->>'sourceFreshnessMaxDays')>3
    OR p_rate_card_snapshot->>'sourceFreshnessMaxDays' !~ '^[0-9]{1,3}$' THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;
  IF (p_rate_card_snapshot->>'sourceFreshnessMaxDays')::integer NOT BETWEEN 1 AND 365
    OR jsonb_object_length(p_rate_card_snapshot->'rates') NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_each_text(p_rate_card_snapshot->'rates') AS item(key,value)
    WHERE item.key !~ '^[A-Za-z]' OR item.key ~ '[^A-Za-z0-9_]' OR length(item.key)>80
      OR item.value='' OR item.value !~ '^[0-9]{1,10}$'
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_each_text(p_rate_card_snapshot->'rates') AS item(key,value)
    WHERE item.value ~ '^[0-9]{1,10}$' AND item.value::numeric>1000000000
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM executive_visuals.workflow_runs r
    WHERE r.id=p_run_id AND r.job_id=p_job_id AND r.owner_id=p_owner_id AND r.project_id=p_project_id
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_SCOPE_INVALID' USING ERRCODE='42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM executive_visuals.workflow_provider_budget_reservations b
    JOIN executive_visuals.workflow_provider_budget_approvals a ON a.id=b.approval_id
    WHERE b.run_id=p_run_id AND b.job_id=p_job_id AND b.owner_id=p_owner_id AND b.project_id=p_project_id
      AND b.node_id=p_node_id AND b.provider=p_provider AND b.model=p_model AND b.currency='USD'
      AND b.state='reserved' AND b.reserved_amount=p_maximum_usd
      AND a.owner_id=p_owner_id AND a.project_id=p_project_id AND a.node_id=p_node_id
      AND a.provider=p_provider AND a.model=p_model AND a.request_hash=p_request_hash
      AND a.currency='USD' AND a.approved_max_amount>=p_maximum_usd AND a.expires_at>clock_timestamp()
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESERVATION_INVALID' USING ERRCODE='23514';
  END IF;

  INSERT INTO executive_visuals.workflow_provider_operations(
    run_id,job_id,owner_id,project_id,node_id,provider,model,operation,idempotency_key,request_hash,maximum_usd,rate_card_snapshot
  ) VALUES (
    p_run_id,p_job_id,p_owner_id,p_project_id,p_node_id,p_provider,p_model,p_operation,p_idempotency_key,p_request_hash,p_maximum_usd,p_rate_card_snapshot
  ) ON CONFLICT (run_id,node_id,provider,operation) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  SELECT * INTO v_row FROM executive_visuals.workflow_provider_operations
  WHERE run_id=p_run_id AND node_id=p_node_id AND provider=p_provider AND operation=p_operation
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_JOURNAL_FAILED' USING ERRCODE='55000';
  END IF;
  IF v_row.job_id<>p_job_id OR v_row.owner_id<>p_owner_id OR v_row.project_id<>p_project_id
    OR v_row.model<>p_model OR v_row.idempotency_key<>p_idempotency_key
    OR v_row.request_hash<>p_request_hash OR v_row.maximum_usd<>p_maximum_usd OR v_row.rate_card_snapshot IS DISTINCT FROM p_rate_card_snapshot THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
  END IF;

  RETURN QUERY SELECT v_row.id,
    CASE WHEN v_row.state='new' THEN 'new'
         WHEN v_row.state='completed' THEN 'completed'
         ELSE 'reconciliation_required' END,
    v_row.result,(v_inserted=0);
END;
$function$;

GRANT EXECUTE ON FUNCTION executive_visuals.begin_workflow_provider_operation_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric,jsonb)
  TO executive_visuals_worker_login;

COMMENT ON CONSTRAINT workflow_provider_operations_operation_check ON executive_visuals.workflow_provider_operations IS
  'Internal timeline_render operations are permitted only through the exact ffmpeg/cloud-timeline-renderer rate-card contract.';

COMMIT;
)
    OR NULLIF(btrim(p_rate_card_snapshot->>'sourceType'),'') IS NULL
    OR p_rate_card_snapshot->>'sourceType' NOT IN ('provider_pricing','provider_contract','admin_verified')
    OR NULLIF(btrim(p_rate_card_snapshot->>'verificationStatus'),'') IS NULL
    OR p_rate_card_snapshot->>'verificationStatus' NOT IN ('source_linked','contract_attested','admin_attested')
    OR (p_rate_card_snapshot->>'sourceType'='provider_pricing' AND p_rate_card_snapshot->>'verificationStatus'<>'source_linked')
    OR (p_rate_card_snapshot->>'sourceType'='provider_contract' AND p_rate_card_snapshot->>'verificationStatus'<>'contract_attested')
    OR (p_rate_card_snapshot->>'sourceType'='admin_verified' AND p_rate_card_snapshot->>'verificationStatus'<>'admin_attested')
    OR NULLIF(btrim(p_rate_card_snapshot->>'sourceReference'),'') IS NULL
    OR (p_rate_card_snapshot->>'sourceType'='provider_pricing' AND
      (NULLIF(btrim(p_rate_card_snapshot->>'sourceUrl'),'') IS NULL OR p_rate_card_snapshot->>'sourceUrl' NOT LIKE 'https://%'))
    OR length(COALESCE(p_rate_card_snapshot->>'sourceFingerprint',''))<>64
    OR p_rate_card_snapshot->>'sourceFingerprint' ~ '[^a-f0-9]'
    OR NULLIF(btrim(p_rate_card_snapshot->>'sourceCheckedAt'),'') IS NULL
    OR NULLIF(btrim(p_rate_card_snapshot->>'effectiveFrom'),'') IS NULL
    OR NULLIF(btrim(p_rate_card_snapshot->>'verifiedAt'),'') IS NULL
    OR jsonb_typeof(p_rate_card_snapshot->'rates') IS DISTINCT FROM 'object'
    THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;

  IF NULLIF(btrim(p_rate_card_snapshot->>'sourceFreshnessMaxDays'),'') IS NULL
    OR length(p_rate_card_snapshot->>'sourceFreshnessMaxDays')>3
    OR p_rate_card_snapshot->>'sourceFreshnessMaxDays' !~ '^[0-9]{1,3}$' THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;
  IF (p_rate_card_snapshot->>'sourceFreshnessMaxDays')::integer NOT BETWEEN 1 AND 365
    OR jsonb_object_length(p_rate_card_snapshot->'rates') NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_each_text(p_rate_card_snapshot->'rates') AS item(key,value)
    WHERE item.key !~ '^[A-Za-z]' OR item.key ~ '[^A-Za-z0-9_]' OR length(item.key)>80
      OR item.value='' OR item.value !~ '^[0-9]{1,10}$'
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_each_text(p_rate_card_snapshot->'rates') AS item(key,value)
    WHERE item.value ~ '^[0-9]{1,10}$' AND item.value::numeric>1000000000
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM executive_visuals.workflow_runs r
    WHERE r.id=p_run_id AND r.job_id=p_job_id AND r.owner_id=p_owner_id AND r.project_id=p_project_id
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_SCOPE_INVALID' USING ERRCODE='42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM executive_visuals.workflow_provider_budget_reservations b
    JOIN executive_visuals.workflow_provider_budget_approvals a ON a.id=b.approval_id
    WHERE b.run_id=p_run_id AND b.job_id=p_job_id AND b.owner_id=p_owner_id AND b.project_id=p_project_id
      AND b.node_id=p_node_id AND b.provider=p_provider AND b.model=p_model AND b.currency='USD'
      AND b.state='reserved' AND b.reserved_amount=p_maximum_usd
      AND a.owner_id=p_owner_id AND a.project_id=p_project_id AND a.node_id=p_node_id
      AND a.provider=p_provider AND a.model=p_model AND a.request_hash=p_request_hash
      AND a.currency='USD' AND a.approved_max_amount>=p_maximum_usd AND a.expires_at>clock_timestamp()
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESERVATION_INVALID' USING ERRCODE='23514';
  END IF;

  INSERT INTO executive_visuals.workflow_provider_operations(
    run_id,job_id,owner_id,project_id,node_id,provider,model,operation,idempotency_key,request_hash,maximum_usd,rate_card_snapshot
  ) VALUES (
    p_run_id,p_job_id,p_owner_id,p_project_id,p_node_id,p_provider,p_model,p_operation,p_idempotency_key,p_request_hash,p_maximum_usd,p_rate_card_snapshot
  ) ON CONFLICT (run_id,node_id,provider,operation) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  SELECT * INTO v_row FROM executive_visuals.workflow_provider_operations
  WHERE run_id=p_run_id AND node_id=p_node_id AND provider=p_provider AND operation=p_operation
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_JOURNAL_FAILED' USING ERRCODE='55000';
  END IF;
  IF v_row.job_id<>p_job_id OR v_row.owner_id<>p_owner_id OR v_row.project_id<>p_project_id
    OR v_row.model<>p_model OR v_row.idempotency_key<>p_idempotency_key
    OR v_row.request_hash<>p_request_hash OR v_row.maximum_usd<>p_maximum_usd OR v_row.rate_card_snapshot IS DISTINCT FROM p_rate_card_snapshot THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
  END IF;

  RETURN QUERY SELECT v_row.id,
    CASE WHEN v_row.state='new' THEN 'new'
         WHEN v_row.state='completed' THEN 'completed'
         ELSE 'reconciliation_required' END,
    v_row.result,(v_inserted=0);
END;
$function$;

GRANT EXECUTE ON FUNCTION executive_visuals.begin_workflow_provider_operation_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric,jsonb)
  TO executive_visuals_worker_login;

COMMENT ON CONSTRAINT workflow_provider_operations_operation_check ON executive_visuals.workflow_provider_operations IS
  'Internal timeline_render operations are permitted only through the exact ffmpeg/cloud-timeline-renderer rate-card contract.';

COMMIT;
,false))
  ));

REVOKE ALL ON FUNCTION executive_visuals.begin_workflow_provider_operation_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric,jsonb)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
CREATE OR REPLACE FUNCTION executive_visuals.begin_workflow_provider_operation_v1(
  p_run_id uuid,p_job_id uuid,p_owner_id uuid,p_project_id uuid,p_node_id text,
  p_provider text,p_model text,p_operation text,p_idempotency_key text,p_request_hash text,p_maximum_usd numeric,
  p_rate_card_snapshot jsonb
) RETURNS TABLE(operation_id uuid,state text,result jsonb,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_row executive_visuals.workflow_provider_operations%ROWTYPE; v_inserted integer;
BEGIN
  IF p_run_id IS NULL OR p_job_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL
    OR p_node_id IS NULL OR char_length(p_node_id) NOT BETWEEN 1 AND 256
    OR p_provider IS NULL OR p_provider !~ '^[a-z0-9][a-z0-9._-]{0,99}$'
    OR p_model IS NULL OR char_length(p_model) NOT BETWEEN 1 AND 160
    OR p_operation IS NULL OR p_operation NOT IN ('speech','sound_effect','dubbing','timeline_render')
    OR p_idempotency_key IS NULL OR char_length(p_idempotency_key) NOT BETWEEN 8 AND 180
    OR p_idempotency_key <> 'workflow:'||p_run_id::text||':'||p_node_id
    OR p_request_hash IS NULL OR p_request_hash !~ '^[a-f0-9]{64}$'
    OR p_maximum_usd IS NULL OR p_maximum_usd<=0 OR p_maximum_usd>1000000
    OR p_rate_card_snapshot IS NULL OR jsonb_typeof(p_rate_card_snapshot)<>'object'
    OR octet_length(p_rate_card_snapshot::text)>8192
    OR p_rate_card_snapshot->>'provider' IS DISTINCT FROM p_provider
    OR p_rate_card_snapshot->>'model' IS DISTINCT FROM p_model
    OR p_rate_card_snapshot->>'currency' IS DISTINCT FROM 'USD'
    OR NULLIF(btrim(p_rate_card_snapshot->>'version'),'') IS NULL
    OR NULLIF(btrim(p_rate_card_snapshot->>'billingUnit'),'') IS NULL
    OR p_rate_card_snapshot->>'billingUnit' NOT IN ('character_block','minute','render_second')
    OR (p_operation='timeline_render' AND (p_provider<>'ffmpeg' OR p_model<>'cloud-timeline-renderer' OR p_rate_card_snapshot->>'billingUnit'<>'render_second'))
    OR (p_operation<>'timeline_render' AND p_rate_card_snapshot->>'billingUnit'='render_second')
    OR NULLIF(btrim(p_rate_card_snapshot->>'sourceType'),'') IS NULL
    OR p_rate_card_snapshot->>'sourceType' NOT IN ('provider_pricing','provider_contract','admin_verified')
    OR NULLIF(btrim(p_rate_card_snapshot->>'verificationStatus'),'') IS NULL
    OR p_rate_card_snapshot->>'verificationStatus' NOT IN ('source_linked','contract_attested','admin_attested')
    OR (p_rate_card_snapshot->>'sourceType'='provider_pricing' AND p_rate_card_snapshot->>'verificationStatus'<>'source_linked')
    OR (p_rate_card_snapshot->>'sourceType'='provider_contract' AND p_rate_card_snapshot->>'verificationStatus'<>'contract_attested')
    OR (p_rate_card_snapshot->>'sourceType'='admin_verified' AND p_rate_card_snapshot->>'verificationStatus'<>'admin_attested')
    OR NULLIF(btrim(p_rate_card_snapshot->>'sourceReference'),'') IS NULL
    OR (p_rate_card_snapshot->>'sourceType'='provider_pricing' AND
      (NULLIF(btrim(p_rate_card_snapshot->>'sourceUrl'),'') IS NULL OR p_rate_card_snapshot->>'sourceUrl' NOT LIKE 'https://%'))
    OR length(COALESCE(p_rate_card_snapshot->>'sourceFingerprint',''))<>64
    OR p_rate_card_snapshot->>'sourceFingerprint' ~ '[^a-f0-9]'
    OR NULLIF(btrim(p_rate_card_snapshot->>'sourceCheckedAt'),'') IS NULL
    OR NULLIF(btrim(p_rate_card_snapshot->>'effectiveFrom'),'') IS NULL
    OR NULLIF(btrim(p_rate_card_snapshot->>'verifiedAt'),'') IS NULL
    OR jsonb_typeof(p_rate_card_snapshot->'rates') IS DISTINCT FROM 'object'
    THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;

  IF NULLIF(btrim(p_rate_card_snapshot->>'sourceFreshnessMaxDays'),'') IS NULL
    OR length(p_rate_card_snapshot->>'sourceFreshnessMaxDays')>3
    OR p_rate_card_snapshot->>'sourceFreshnessMaxDays' !~ '^[0-9]{1,3}$' THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;
  IF (p_rate_card_snapshot->>'sourceFreshnessMaxDays')::integer NOT BETWEEN 1 AND 365
    OR jsonb_object_length(p_rate_card_snapshot->'rates') NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_each_text(p_rate_card_snapshot->'rates') AS item(key,value)
    WHERE item.key !~ '^[A-Za-z]' OR item.key ~ '[^A-Za-z0-9_]' OR length(item.key)>80
      OR item.value='' OR item.value !~ '^[0-9]{1,10}$'
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_each_text(p_rate_card_snapshot->'rates') AS item(key,value)
    WHERE item.value ~ '^[0-9]{1,10}$' AND item.value::numeric>1000000000
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM executive_visuals.workflow_runs r
    WHERE r.id=p_run_id AND r.job_id=p_job_id AND r.owner_id=p_owner_id AND r.project_id=p_project_id
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_SCOPE_INVALID' USING ERRCODE='42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM executive_visuals.workflow_provider_budget_reservations b
    JOIN executive_visuals.workflow_provider_budget_approvals a ON a.id=b.approval_id
    WHERE b.run_id=p_run_id AND b.job_id=p_job_id AND b.owner_id=p_owner_id AND b.project_id=p_project_id
      AND b.node_id=p_node_id AND b.provider=p_provider AND b.model=p_model AND b.currency='USD'
      AND b.state='reserved' AND b.reserved_amount=p_maximum_usd
      AND a.owner_id=p_owner_id AND a.project_id=p_project_id AND a.node_id=p_node_id
      AND a.provider=p_provider AND a.model=p_model AND a.request_hash=p_request_hash
      AND a.currency='USD' AND a.approved_max_amount>=p_maximum_usd AND a.expires_at>clock_timestamp()
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESERVATION_INVALID' USING ERRCODE='23514';
  END IF;

  INSERT INTO executive_visuals.workflow_provider_operations(
    run_id,job_id,owner_id,project_id,node_id,provider,model,operation,idempotency_key,request_hash,maximum_usd,rate_card_snapshot
  ) VALUES (
    p_run_id,p_job_id,p_owner_id,p_project_id,p_node_id,p_provider,p_model,p_operation,p_idempotency_key,p_request_hash,p_maximum_usd,p_rate_card_snapshot
  ) ON CONFLICT (run_id,node_id,provider,operation) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  SELECT * INTO v_row FROM executive_visuals.workflow_provider_operations
  WHERE run_id=p_run_id AND node_id=p_node_id AND provider=p_provider AND operation=p_operation
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_JOURNAL_FAILED' USING ERRCODE='55000';
  END IF;
  IF v_row.job_id<>p_job_id OR v_row.owner_id<>p_owner_id OR v_row.project_id<>p_project_id
    OR v_row.model<>p_model OR v_row.idempotency_key<>p_idempotency_key
    OR v_row.request_hash<>p_request_hash OR v_row.maximum_usd<>p_maximum_usd OR v_row.rate_card_snapshot IS DISTINCT FROM p_rate_card_snapshot THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
  END IF;

  RETURN QUERY SELECT v_row.id,
    CASE WHEN v_row.state='new' THEN 'new'
         WHEN v_row.state='completed' THEN 'completed'
         ELSE 'reconciliation_required' END,
    v_row.result,(v_inserted=0);
END;
$function$;

GRANT EXECUTE ON FUNCTION executive_visuals.begin_workflow_provider_operation_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric,jsonb)
  TO executive_visuals_worker_login;

COMMENT ON CONSTRAINT workflow_provider_operations_operation_check ON executive_visuals.workflow_provider_operations IS
  'Internal timeline_render operations are permitted only through the exact ffmpeg/cloud-timeline-renderer rate-card contract.';

COMMIT;
