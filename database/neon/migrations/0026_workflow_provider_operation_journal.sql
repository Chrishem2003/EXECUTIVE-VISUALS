-- Batch 407: durable idempotency and provider-receipt journal for synchronous workflow operations.
-- Source-controlled only. Do not apply to hosted staging or production without explicit approval.
BEGIN;

CREATE TABLE executive_visuals.workflow_provider_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES executive_visuals.workflow_runs(id) ON DELETE RESTRICT,
  job_id uuid NOT NULL REFERENCES executive_visuals.jobs(id) ON DELETE RESTRICT,
  owner_id uuid NOT NULL,
  project_id uuid NOT NULL,
  node_id text NOT NULL CHECK (char_length(node_id) BETWEEN 1 AND 256),
  provider text NOT NULL CHECK (provider ~ '^[a-z0-9][a-z0-9._-]{0,99}$'),
  model text NOT NULL CHECK (char_length(model) BETWEEN 1 AND 160),
  operation text NOT NULL CHECK (operation IN ('speech','sound_effect','dubbing')),
  idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 8 AND 180),
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  maximum_usd numeric(14,6) NOT NULL CHECK (maximum_usd > 0),
  state text NOT NULL DEFAULT 'new' CHECK (state IN ('new','submitting','submitted','completed','reconciliation_required')),
  provider_request_id text CHECK (provider_request_id IS NULL OR char_length(provider_request_id) BETWEEN 1 AND 240),
  usage jsonb CHECK (usage IS NULL OR (jsonb_typeof(usage)='object' AND octet_length(usage::text)<=8192)),
  result jsonb CHECK (result IS NULL OR (jsonb_typeof(result)='object' AND octet_length(result::text)<=65536)),
  last_error_code text CHECK (last_error_code IS NULL OR char_length(last_error_code) BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz,
  UNIQUE (run_id,node_id,provider,operation),
  UNIQUE (owner_id,idempotency_key),
  CHECK ((state='completed') = (result IS NOT NULL AND completed_at IS NOT NULL))
);

CREATE INDEX ev_workflow_provider_operations_owner_created
  ON executive_visuals.workflow_provider_operations(owner_id,created_at DESC);
CREATE INDEX ev_workflow_provider_operations_state
  ON executive_visuals.workflow_provider_operations(state,updated_at)
  WHERE state IN ('submitting','submitted','reconciliation_required');

REVOKE ALL ON TABLE executive_visuals.workflow_provider_operations
  FROM PUBLIC, executive_visuals_api_login, executive_visuals_worker_login;

CREATE FUNCTION executive_visuals.begin_workflow_provider_operation_v1(
  p_run_id uuid,p_job_id uuid,p_owner_id uuid,p_project_id uuid,p_node_id text,
  p_provider text,p_model text,p_operation text,p_idempotency_key text,p_request_hash text,p_maximum_usd numeric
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
    OR p_operation IS NULL OR p_operation NOT IN ('speech','sound_effect','dubbing')
    OR p_idempotency_key IS NULL OR char_length(p_idempotency_key) NOT BETWEEN 8 AND 180
    OR p_idempotency_key <> 'workflow:'||p_run_id::text||':'||p_node_id
    OR p_request_hash IS NULL OR p_request_hash !~ '^[a-f0-9]{64}$'
    OR p_maximum_usd IS NULL OR p_maximum_usd<=0 OR p_maximum_usd>1000000 THEN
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
    run_id,job_id,owner_id,project_id,node_id,provider,model,operation,idempotency_key,request_hash,maximum_usd
  ) VALUES (
    p_run_id,p_job_id,p_owner_id,p_project_id,p_node_id,p_provider,p_model,p_operation,p_idempotency_key,p_request_hash,p_maximum_usd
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
    OR v_row.request_hash<>p_request_hash OR v_row.maximum_usd<>p_maximum_usd THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
  END IF;

  RETURN QUERY SELECT v_row.id,
    CASE WHEN v_row.state='new' THEN 'new'
         WHEN v_row.state='completed' THEN 'completed'
         ELSE 'reconciliation_required' END,
    v_row.result,(v_inserted=0);
END;
$function$;

CREATE FUNCTION executive_visuals.mark_workflow_provider_operation_submitting_v1(
  p_operation_id uuid,p_owner_id uuid,p_project_id uuid,p_request_hash text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
  IF p_operation_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL OR p_request_hash IS NULL
    OR p_request_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_INPUT_INVALID' USING ERRCODE='22023';
  END IF;
  UPDATE executive_visuals.workflow_provider_operations
  SET state='submitting',updated_at=clock_timestamp()
  WHERE id=p_operation_id AND owner_id=p_owner_id AND project_id=p_project_id
    AND request_hash=p_request_hash AND state='new';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count=1;
END;
$function$;

CREATE FUNCTION executive_visuals.record_workflow_provider_operation_submission_v1(
  p_operation_id uuid,p_owner_id uuid,p_project_id uuid,p_provider_request_id text,p_usage jsonb
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
  IF p_operation_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL
    OR (p_provider_request_id IS NOT NULL AND char_length(p_provider_request_id) NOT BETWEEN 1 AND 240)
    OR p_usage IS NULL OR jsonb_typeof(p_usage)<>'object' OR octet_length(p_usage::text)>8192
    OR EXISTS (
      SELECT 1 FROM jsonb_object_keys(p_usage) AS item(key)
      WHERE item.key NOT IN ('inputTokens','outputTokens','imageCount','outputVideoSeconds','renderSeconds',
        'referenceVideoSeconds','inputVideoSeconds','audioSeconds','audioMinutes','characterCount','requestCount')
    )
    OR EXISTS (
      SELECT 1 FROM jsonb_each_text(p_usage) AS item(key,value)
      WHERE CASE WHEN item.value ~ '^[0-9]+([.][0-9]{1,6})?
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_USAGE_INVALID' USING ERRCODE='22023';
  END IF;
  UPDATE executive_visuals.workflow_provider_operations
  SET state='submitted',provider_request_id=p_provider_request_id,usage=p_usage,updated_at=clock_timestamp()
  WHERE id=p_operation_id AND owner_id=p_owner_id AND project_id=p_project_id AND state='submitting';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count=1;
END;
$function$;

CREATE FUNCTION executive_visuals.complete_workflow_provider_operation_v1(
  p_operation_id uuid,p_owner_id uuid,p_project_id uuid,p_result jsonb
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_row executive_visuals.workflow_provider_operations%ROWTYPE; v_amount numeric;
BEGIN
  IF p_operation_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL
    OR p_result IS NULL OR jsonb_typeof(p_result)<>'object' OR octet_length(p_result::text)>65536
    OR p_result->>'submissionState' IS DISTINCT FROM 'completed'
    OR p_result->>'evidenceType' IS DISTINCT FROM 'provider_task_receipt'
    OR p_result->>'currency' IS DISTINCT FROM 'USD'
    OR NULLIF(btrim(p_result->>'provider'),'') IS NULL
    OR NULLIF(btrim(p_result->>'model'),'') IS NULL
    OR NULLIF(btrim(p_result->>'operation'),'') IS NULL
    OR NULLIF(btrim(p_result->>'providerTaskId'),'') IS NULL
    OR NULLIF(btrim(p_result->>'evidenceId'),'') IS NULL
    OR NULLIF(btrim(p_result->>'evidenceReference'),'') IS NULL
    OR NULLIF(btrim(p_result->>'assetId'),'') IS NULL
    OR p_result->>'assetId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    OR p_result->>'actualAmount' IS NULL THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID' USING ERRCODE='22023';
  END IF;
  BEGIN v_amount:=(p_result->>'actualAmount')::numeric;
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID' USING ERRCODE='22023';
  END;
  IF v_amount IS NULL OR v_amount<0 THEN RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID' USING ERRCODE='22023'; END IF;

  SELECT * INTO v_row FROM executive_visuals.workflow_provider_operations
  WHERE id=p_operation_id AND owner_id=p_owner_id AND project_id=p_project_id
  FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_result->>'provider'<>v_row.provider OR p_result->>'model'<>v_row.model
    OR p_result->>'operation'<>v_row.operation OR v_amount>v_row.maximum_usd THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_MISMATCH' USING ERRCODE='23514';
  END IF;
  IF v_row.state='completed' THEN RETURN v_row.result=p_result; END IF;
  IF v_row.state<>'submitted' THEN RETURN false; END IF;
  UPDATE executive_visuals.workflow_provider_operations
  SET state='completed',result=p_result,completed_at=clock_timestamp(),updated_at=clock_timestamp()
  WHERE id=p_operation_id AND owner_id=p_owner_id AND project_id=p_project_id AND state='submitted';
  RETURN FOUND;
END;
$function$;

CREATE FUNCTION executive_visuals.get_workflow_provider_operation_v1(
  p_run_id uuid,p_node_id text,p_owner_id uuid,p_project_id uuid,p_provider text,p_operation text
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
  SELECT jsonb_build_object(
    'id',o.id,'runId',o.run_id,'jobId',o.job_id,'ownerId',o.owner_id,'projectId',o.project_id,
    'nodeId',o.node_id,'provider',o.provider,'model',o.model,'operation',o.operation,
    'idempotencyKey',o.idempotency_key,'requestHash',o.request_hash,'maximumUsd',o.maximum_usd,
    'state',o.state,'providerRequestId',o.provider_request_id,'usage',o.usage,'result',o.result,
    'lastErrorCode',o.last_error_code,'createdAt',o.created_at,'updatedAt',o.updated_at,'completedAt',o.completed_at
  )
  FROM executive_visuals.workflow_provider_operations o
  WHERE o.run_id=p_run_id AND o.node_id=p_node_id AND o.owner_id=p_owner_id
    AND o.project_id=p_project_id AND o.provider=p_provider AND o.operation=p_operation;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.begin_workflow_provider_operation_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.mark_workflow_provider_operation_submitting_v1(uuid,uuid,uuid,text)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.record_workflow_provider_operation_submission_v1(uuid,uuid,uuid,text,jsonb)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.complete_workflow_provider_operation_v1(uuid,uuid,uuid,jsonb)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.get_workflow_provider_operation_v1(uuid,text,uuid,uuid,text,text)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;

GRANT EXECUTE ON FUNCTION executive_visuals.begin_workflow_provider_operation_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.mark_workflow_provider_operation_submitting_v1(uuid,uuid,uuid,text)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.record_workflow_provider_operation_submission_v1(uuid,uuid,uuid,text,jsonb)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.complete_workflow_provider_operation_v1(uuid,uuid,uuid,jsonb)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.get_workflow_provider_operation_v1(uuid,text,uuid,uuid,text,text)
  TO executive_visuals_worker_login;

COMMENT ON TABLE executive_visuals.workflow_provider_operations IS
  'Worker-only idempotency journal for synchronous provider operations. Ambiguous submissions are reconciled, never blindly retried.';

COMMIT;

    OR p_result->>'actualAmount' IS NULL THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID' USING ERRCODE='22023';
  END IF;
  BEGIN v_amount:=(p_result->>'actualAmount')::numeric;
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID' USING ERRCODE='22023';
  END;
  IF v_amount<0 THEN RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID' USING ERRCODE='22023'; END IF;

  SELECT * INTO v_row FROM executive_visuals.workflow_provider_operations
  WHERE id=p_operation_id AND owner_id=p_owner_id AND project_id=p_project_id
  FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_result->>'provider'<>v_row.provider OR p_result->>'model'<>v_row.model
    OR p_result->>'operation'<>v_row.operation OR v_amount>v_row.maximum_usd THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_MISMATCH' USING ERRCODE='23514';
  END IF;
  IF v_row.state='completed' THEN RETURN v_row.result=p_result; END IF;
  IF v_row.state<>'submitted' THEN RETURN false; END IF;
  UPDATE executive_visuals.workflow_provider_operations
  SET state='completed',result=p_result,completed_at=clock_timestamp(),updated_at=clock_timestamp()
  WHERE id=p_operation_id AND owner_id=p_owner_id AND project_id=p_project_id AND state='submitted';
  RETURN FOUND;
END;
$function$;

CREATE FUNCTION executive_visuals.get_workflow_provider_operation_v1(
  p_run_id uuid,p_node_id text,p_owner_id uuid,p_project_id uuid,p_provider text,p_operation text
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
  SELECT jsonb_build_object(
    'id',o.id,'runId',o.run_id,'jobId',o.job_id,'ownerId',o.owner_id,'projectId',o.project_id,
    'nodeId',o.node_id,'provider',o.provider,'model',o.model,'operation',o.operation,
    'idempotencyKey',o.idempotency_key,'requestHash',o.request_hash,'maximumUsd',o.maximum_usd,
    'state',o.state,'providerRequestId',o.provider_request_id,'usage',o.usage,'result',o.result,
    'lastErrorCode',o.last_error_code,'createdAt',o.created_at,'updatedAt',o.updated_at,'completedAt',o.completed_at
  )
  FROM executive_visuals.workflow_provider_operations o
  WHERE o.run_id=p_run_id AND o.node_id=p_node_id AND o.owner_id=p_owner_id
    AND o.project_id=p_project_id AND o.provider=p_provider AND o.operation=p_operation;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.begin_workflow_provider_operation_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.mark_workflow_provider_operation_submitting_v1(uuid,uuid,uuid,text)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.record_workflow_provider_operation_submission_v1(uuid,uuid,uuid,text,jsonb)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.complete_workflow_provider_operation_v1(uuid,uuid,uuid,jsonb)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.get_workflow_provider_operation_v1(uuid,text,uuid,uuid,text,text)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;

GRANT EXECUTE ON FUNCTION executive_visuals.begin_workflow_provider_operation_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.mark_workflow_provider_operation_submitting_v1(uuid,uuid,uuid,text)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.record_workflow_provider_operation_submission_v1(uuid,uuid,uuid,text,jsonb)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.complete_workflow_provider_operation_v1(uuid,uuid,uuid,jsonb)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.get_workflow_provider_operation_v1(uuid,text,uuid,uuid,text,text)
  TO executive_visuals_worker_login;

COMMENT ON TABLE executive_visuals.workflow_provider_operations IS
  'Worker-only idempotency journal for synchronous provider operations. Ambiguous submissions are reconciled, never blindly retried.';

COMMIT;

        THEN item.value::numeric<=0 OR item.value::numeric>1000000000 ELSE true END
    )
    OR EXISTS (
      SELECT 1 FROM jsonb_each_text(p_usage) AS item(key,value)
      WHERE item.key IN ('inputTokens','outputTokens','imageCount','characterCount','requestCount')
        AND item.value !~ '^[0-9]+
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_USAGE_INVALID' USING ERRCODE='22023';
  END IF;
  UPDATE executive_visuals.workflow_provider_operations
  SET state='submitted',provider_request_id=p_provider_request_id,usage=p_usage,updated_at=clock_timestamp()
  WHERE id=p_operation_id AND owner_id=p_owner_id AND project_id=p_project_id AND state='submitting';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count=1;
END;
$function$;

CREATE FUNCTION executive_visuals.complete_workflow_provider_operation_v1(
  p_operation_id uuid,p_owner_id uuid,p_project_id uuid,p_result jsonb
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_row executive_visuals.workflow_provider_operations%ROWTYPE; v_amount numeric;
BEGIN
  IF p_operation_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL
    OR p_result IS NULL OR jsonb_typeof(p_result)<>'object' OR octet_length(p_result::text)>65536
    OR p_result->>'submissionState' IS DISTINCT FROM 'completed'
    OR p_result->>'evidenceType' IS DISTINCT FROM 'provider_task_receipt'
    OR p_result->>'currency' IS DISTINCT FROM 'USD'
    OR NULLIF(btrim(p_result->>'provider'),'') IS NULL
    OR NULLIF(btrim(p_result->>'model'),'') IS NULL
    OR NULLIF(btrim(p_result->>'operation'),'') IS NULL
    OR NULLIF(btrim(p_result->>'providerTaskId'),'') IS NULL
    OR NULLIF(btrim(p_result->>'evidenceId'),'') IS NULL
    OR NULLIF(btrim(p_result->>'evidenceReference'),'') IS NULL
    OR NULLIF(btrim(p_result->>'assetId'),'') IS NULL
    OR p_result->>'assetId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    OR p_result->>'actualAmount' IS NULL THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID' USING ERRCODE='22023';
  END IF;
  BEGIN v_amount:=(p_result->>'actualAmount')::numeric;
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID' USING ERRCODE='22023';
  END;
  IF v_amount IS NULL OR v_amount<0 THEN RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID' USING ERRCODE='22023'; END IF;

  SELECT * INTO v_row FROM executive_visuals.workflow_provider_operations
  WHERE id=p_operation_id AND owner_id=p_owner_id AND project_id=p_project_id
  FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_result->>'provider'<>v_row.provider OR p_result->>'model'<>v_row.model
    OR p_result->>'operation'<>v_row.operation OR v_amount>v_row.maximum_usd THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_MISMATCH' USING ERRCODE='23514';
  END IF;
  IF v_row.state='completed' THEN RETURN v_row.result=p_result; END IF;
  IF v_row.state<>'submitted' THEN RETURN false; END IF;
  UPDATE executive_visuals.workflow_provider_operations
  SET state='completed',result=p_result,completed_at=clock_timestamp(),updated_at=clock_timestamp()
  WHERE id=p_operation_id AND owner_id=p_owner_id AND project_id=p_project_id AND state='submitted';
  RETURN FOUND;
END;
$function$;

CREATE FUNCTION executive_visuals.get_workflow_provider_operation_v1(
  p_run_id uuid,p_node_id text,p_owner_id uuid,p_project_id uuid,p_provider text,p_operation text
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
  SELECT jsonb_build_object(
    'id',o.id,'runId',o.run_id,'jobId',o.job_id,'ownerId',o.owner_id,'projectId',o.project_id,
    'nodeId',o.node_id,'provider',o.provider,'model',o.model,'operation',o.operation,
    'idempotencyKey',o.idempotency_key,'requestHash',o.request_hash,'maximumUsd',o.maximum_usd,
    'state',o.state,'providerRequestId',o.provider_request_id,'usage',o.usage,'result',o.result,
    'lastErrorCode',o.last_error_code,'createdAt',o.created_at,'updatedAt',o.updated_at,'completedAt',o.completed_at
  )
  FROM executive_visuals.workflow_provider_operations o
  WHERE o.run_id=p_run_id AND o.node_id=p_node_id AND o.owner_id=p_owner_id
    AND o.project_id=p_project_id AND o.provider=p_provider AND o.operation=p_operation;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.begin_workflow_provider_operation_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.mark_workflow_provider_operation_submitting_v1(uuid,uuid,uuid,text)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.record_workflow_provider_operation_submission_v1(uuid,uuid,uuid,text,jsonb)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.complete_workflow_provider_operation_v1(uuid,uuid,uuid,jsonb)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.get_workflow_provider_operation_v1(uuid,text,uuid,uuid,text,text)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;

GRANT EXECUTE ON FUNCTION executive_visuals.begin_workflow_provider_operation_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.mark_workflow_provider_operation_submitting_v1(uuid,uuid,uuid,text)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.record_workflow_provider_operation_submission_v1(uuid,uuid,uuid,text,jsonb)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.complete_workflow_provider_operation_v1(uuid,uuid,uuid,jsonb)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.get_workflow_provider_operation_v1(uuid,text,uuid,uuid,text,text)
  TO executive_visuals_worker_login;

COMMENT ON TABLE executive_visuals.workflow_provider_operations IS
  'Worker-only idempotency journal for synchronous provider operations. Ambiguous submissions are reconciled, never blindly retried.';

COMMIT;

    OR p_result->>'actualAmount' IS NULL THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID' USING ERRCODE='22023';
  END IF;
  BEGIN v_amount:=(p_result->>'actualAmount')::numeric;
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID' USING ERRCODE='22023';
  END;
  IF v_amount<0 THEN RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID' USING ERRCODE='22023'; END IF;

  SELECT * INTO v_row FROM executive_visuals.workflow_provider_operations
  WHERE id=p_operation_id AND owner_id=p_owner_id AND project_id=p_project_id
  FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_result->>'provider'<>v_row.provider OR p_result->>'model'<>v_row.model
    OR p_result->>'operation'<>v_row.operation OR v_amount>v_row.maximum_usd THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_MISMATCH' USING ERRCODE='23514';
  END IF;
  IF v_row.state='completed' THEN RETURN v_row.result=p_result; END IF;
  IF v_row.state<>'submitted' THEN RETURN false; END IF;
  UPDATE executive_visuals.workflow_provider_operations
  SET state='completed',result=p_result,completed_at=clock_timestamp(),updated_at=clock_timestamp()
  WHERE id=p_operation_id AND owner_id=p_owner_id AND project_id=p_project_id AND state='submitted';
  RETURN FOUND;
END;
$function$;

CREATE FUNCTION executive_visuals.get_workflow_provider_operation_v1(
  p_run_id uuid,p_node_id text,p_owner_id uuid,p_project_id uuid,p_provider text,p_operation text
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
  SELECT jsonb_build_object(
    'id',o.id,'runId',o.run_id,'jobId',o.job_id,'ownerId',o.owner_id,'projectId',o.project_id,
    'nodeId',o.node_id,'provider',o.provider,'model',o.model,'operation',o.operation,
    'idempotencyKey',o.idempotency_key,'requestHash',o.request_hash,'maximumUsd',o.maximum_usd,
    'state',o.state,'providerRequestId',o.provider_request_id,'usage',o.usage,'result',o.result,
    'lastErrorCode',o.last_error_code,'createdAt',o.created_at,'updatedAt',o.updated_at,'completedAt',o.completed_at
  )
  FROM executive_visuals.workflow_provider_operations o
  WHERE o.run_id=p_run_id AND o.node_id=p_node_id AND o.owner_id=p_owner_id
    AND o.project_id=p_project_id AND o.provider=p_provider AND o.operation=p_operation;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.begin_workflow_provider_operation_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.mark_workflow_provider_operation_submitting_v1(uuid,uuid,uuid,text)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.record_workflow_provider_operation_submission_v1(uuid,uuid,uuid,text,jsonb)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.complete_workflow_provider_operation_v1(uuid,uuid,uuid,jsonb)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.get_workflow_provider_operation_v1(uuid,text,uuid,uuid,text,text)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;

GRANT EXECUTE ON FUNCTION executive_visuals.begin_workflow_provider_operation_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.mark_workflow_provider_operation_submitting_v1(uuid,uuid,uuid,text)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.record_workflow_provider_operation_submission_v1(uuid,uuid,uuid,text,jsonb)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.complete_workflow_provider_operation_v1(uuid,uuid,uuid,jsonb)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.get_workflow_provider_operation_v1(uuid,text,uuid,uuid,text,text)
  TO executive_visuals_worker_login;

COMMENT ON TABLE executive_visuals.workflow_provider_operations IS
  'Worker-only idempotency journal for synchronous provider operations. Ambiguous submissions are reconciled, never blindly retried.';

COMMIT;

    ) THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_USAGE_INVALID' USING ERRCODE='22023';
  END IF;
  UPDATE executive_visuals.workflow_provider_operations
  SET state='submitted',provider_request_id=p_provider_request_id,usage=p_usage,updated_at=clock_timestamp()
  WHERE id=p_operation_id AND owner_id=p_owner_id AND project_id=p_project_id AND state='submitting';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count=1;
END;
$function$;

CREATE FUNCTION executive_visuals.complete_workflow_provider_operation_v1(
  p_operation_id uuid,p_owner_id uuid,p_project_id uuid,p_result jsonb
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE v_row executive_visuals.workflow_provider_operations%ROWTYPE; v_amount numeric;
BEGIN
  IF p_operation_id IS NULL OR p_owner_id IS NULL OR p_project_id IS NULL
    OR p_result IS NULL OR jsonb_typeof(p_result)<>'object' OR octet_length(p_result::text)>65536
    OR p_result->>'submissionState' IS DISTINCT FROM 'completed'
    OR p_result->>'evidenceType' IS DISTINCT FROM 'provider_task_receipt'
    OR p_result->>'currency' IS DISTINCT FROM 'USD'
    OR NULLIF(btrim(p_result->>'provider'),'') IS NULL
    OR NULLIF(btrim(p_result->>'model'),'') IS NULL
    OR NULLIF(btrim(p_result->>'operation'),'') IS NULL
    OR NULLIF(btrim(p_result->>'providerTaskId'),'') IS NULL
    OR NULLIF(btrim(p_result->>'evidenceId'),'') IS NULL
    OR NULLIF(btrim(p_result->>'evidenceReference'),'') IS NULL
    OR NULLIF(btrim(p_result->>'assetId'),'') IS NULL
    OR p_result->>'assetId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    OR p_result->>'actualAmount' IS NULL THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID' USING ERRCODE='22023';
  END IF;
  BEGIN v_amount:=(p_result->>'actualAmount')::numeric;
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID' USING ERRCODE='22023';
  END;
  IF v_amount IS NULL OR v_amount<0 THEN RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID' USING ERRCODE='22023'; END IF;

  SELECT * INTO v_row FROM executive_visuals.workflow_provider_operations
  WHERE id=p_operation_id AND owner_id=p_owner_id AND project_id=p_project_id
  FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_result->>'provider'<>v_row.provider OR p_result->>'model'<>v_row.model
    OR p_result->>'operation'<>v_row.operation OR v_amount>v_row.maximum_usd THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_MISMATCH' USING ERRCODE='23514';
  END IF;
  IF v_row.state='completed' THEN RETURN v_row.result=p_result; END IF;
  IF v_row.state<>'submitted' THEN RETURN false; END IF;
  UPDATE executive_visuals.workflow_provider_operations
  SET state='completed',result=p_result,completed_at=clock_timestamp(),updated_at=clock_timestamp()
  WHERE id=p_operation_id AND owner_id=p_owner_id AND project_id=p_project_id AND state='submitted';
  RETURN FOUND;
END;
$function$;

CREATE FUNCTION executive_visuals.get_workflow_provider_operation_v1(
  p_run_id uuid,p_node_id text,p_owner_id uuid,p_project_id uuid,p_provider text,p_operation text
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
  SELECT jsonb_build_object(
    'id',o.id,'runId',o.run_id,'jobId',o.job_id,'ownerId',o.owner_id,'projectId',o.project_id,
    'nodeId',o.node_id,'provider',o.provider,'model',o.model,'operation',o.operation,
    'idempotencyKey',o.idempotency_key,'requestHash',o.request_hash,'maximumUsd',o.maximum_usd,
    'state',o.state,'providerRequestId',o.provider_request_id,'usage',o.usage,'result',o.result,
    'lastErrorCode',o.last_error_code,'createdAt',o.created_at,'updatedAt',o.updated_at,'completedAt',o.completed_at
  )
  FROM executive_visuals.workflow_provider_operations o
  WHERE o.run_id=p_run_id AND o.node_id=p_node_id AND o.owner_id=p_owner_id
    AND o.project_id=p_project_id AND o.provider=p_provider AND o.operation=p_operation;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.begin_workflow_provider_operation_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.mark_workflow_provider_operation_submitting_v1(uuid,uuid,uuid,text)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.record_workflow_provider_operation_submission_v1(uuid,uuid,uuid,text,jsonb)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.complete_workflow_provider_operation_v1(uuid,uuid,uuid,jsonb)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.get_workflow_provider_operation_v1(uuid,text,uuid,uuid,text,text)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;

GRANT EXECUTE ON FUNCTION executive_visuals.begin_workflow_provider_operation_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.mark_workflow_provider_operation_submitting_v1(uuid,uuid,uuid,text)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.record_workflow_provider_operation_submission_v1(uuid,uuid,uuid,text,jsonb)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.complete_workflow_provider_operation_v1(uuid,uuid,uuid,jsonb)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.get_workflow_provider_operation_v1(uuid,text,uuid,uuid,text,text)
  TO executive_visuals_worker_login;

COMMENT ON TABLE executive_visuals.workflow_provider_operations IS
  'Worker-only idempotency journal for synchronous provider operations. Ambiguous submissions are reconciled, never blindly retried.';

COMMIT;

    OR p_result->>'actualAmount' IS NULL THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID' USING ERRCODE='22023';
  END IF;
  BEGIN v_amount:=(p_result->>'actualAmount')::numeric;
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID' USING ERRCODE='22023';
  END;
  IF v_amount<0 THEN RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_INVALID' USING ERRCODE='22023'; END IF;

  SELECT * INTO v_row FROM executive_visuals.workflow_provider_operations
  WHERE id=p_operation_id AND owner_id=p_owner_id AND project_id=p_project_id
  FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_result->>'provider'<>v_row.provider OR p_result->>'model'<>v_row.model
    OR p_result->>'operation'<>v_row.operation OR v_amount>v_row.maximum_usd THEN
    RAISE EXCEPTION 'WORKFLOW_PROVIDER_OPERATION_RESULT_MISMATCH' USING ERRCODE='23514';
  END IF;
  IF v_row.state='completed' THEN RETURN v_row.result=p_result; END IF;
  IF v_row.state<>'submitted' THEN RETURN false; END IF;
  UPDATE executive_visuals.workflow_provider_operations
  SET state='completed',result=p_result,completed_at=clock_timestamp(),updated_at=clock_timestamp()
  WHERE id=p_operation_id AND owner_id=p_owner_id AND project_id=p_project_id AND state='submitted';
  RETURN FOUND;
END;
$function$;

CREATE FUNCTION executive_visuals.get_workflow_provider_operation_v1(
  p_run_id uuid,p_node_id text,p_owner_id uuid,p_project_id uuid,p_provider text,p_operation text
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
  SELECT jsonb_build_object(
    'id',o.id,'runId',o.run_id,'jobId',o.job_id,'ownerId',o.owner_id,'projectId',o.project_id,
    'nodeId',o.node_id,'provider',o.provider,'model',o.model,'operation',o.operation,
    'idempotencyKey',o.idempotency_key,'requestHash',o.request_hash,'maximumUsd',o.maximum_usd,
    'state',o.state,'providerRequestId',o.provider_request_id,'usage',o.usage,'result',o.result,
    'lastErrorCode',o.last_error_code,'createdAt',o.created_at,'updatedAt',o.updated_at,'completedAt',o.completed_at
  )
  FROM executive_visuals.workflow_provider_operations o
  WHERE o.run_id=p_run_id AND o.node_id=p_node_id AND o.owner_id=p_owner_id
    AND o.project_id=p_project_id AND o.provider=p_provider AND o.operation=p_operation;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.begin_workflow_provider_operation_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.mark_workflow_provider_operation_submitting_v1(uuid,uuid,uuid,text)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.record_workflow_provider_operation_submission_v1(uuid,uuid,uuid,text,jsonb)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.complete_workflow_provider_operation_v1(uuid,uuid,uuid,jsonb)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
REVOKE ALL ON FUNCTION executive_visuals.get_workflow_provider_operation_v1(uuid,text,uuid,uuid,text,text)
  FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;

GRANT EXECUTE ON FUNCTION executive_visuals.begin_workflow_provider_operation_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,text,numeric)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.mark_workflow_provider_operation_submitting_v1(uuid,uuid,uuid,text)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.record_workflow_provider_operation_submission_v1(uuid,uuid,uuid,text,jsonb)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.complete_workflow_provider_operation_v1(uuid,uuid,uuid,jsonb)
  TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.get_workflow_provider_operation_v1(uuid,text,uuid,uuid,text,text)
  TO executive_visuals_worker_login;

COMMENT ON TABLE executive_visuals.workflow_provider_operations IS
  'Worker-only idempotency journal for synchronous provider operations. Ambiguous submissions are reconciled, never blindly retried.';

COMMIT;
