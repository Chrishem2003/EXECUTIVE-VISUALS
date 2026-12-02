-- Batch 242: append-only workflow-node usage metering, fenced to the active worker lease.
-- This records provider-reported usage separately from node outputs. It does NOT
-- settle customer credits or claim provider-cost completeness.
BEGIN;

CREATE TABLE executive_visuals.workflow_usage_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES executive_visuals.jobs(id) ON DELETE RESTRICT,
  run_id uuid NOT NULL REFERENCES executive_visuals.workflow_runs(id) ON DELETE RESTRICT,
  node_id text NOT NULL CHECK (char_length(node_id) BETWEEN 1 AND 256),
  owner_id uuid NOT NULL,
  project_id uuid,
  provider text NOT NULL CHECK (char_length(provider) BETWEEN 1 AND 100),
  model text NOT NULL CHECK (char_length(model) BETWEEN 1 AND 160),
  capability text NOT NULL CHECK (char_length(capability) BETWEEN 1 AND 120),
  prompt_tokens bigint CHECK (prompt_tokens IS NULL OR prompt_tokens BETWEEN 0 AND 1000000000000),
  completion_tokens bigint CHECK (completion_tokens IS NULL OR completion_tokens BETWEEN 0 AND 1000000000000),
  total_tokens bigint CHECK (total_tokens IS NULL OR total_tokens BETWEEN 0 AND 1000000000000),
  input_characters bigint CHECK (input_characters IS NULL OR input_characters BETWEEN 0 AND 1000000000000),
  output_characters bigint CHECK (output_characters IS NULL OR output_characters BETWEEN 0 AND 1000000000000),
  duration_ms bigint CHECK (duration_ms IS NULL OR duration_ms BETWEEN 0 AND 86400000),
  estimated_cost_micros bigint CHECK (estimated_cost_micros IS NULL OR estimated_cost_micros BETWEEN 0 AND 1000000000000),
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  pricing_revision text CHECK (pricing_revision IS NULL OR char_length(pricing_revision) BETWEEN 1 AND 120),
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(evidence)='object' AND octet_length(evidence::text)<=4000),
  idempotency_key text NOT NULL UNIQUE CHECK (char_length(idempotency_key) BETWEEN 8 AND 220),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (estimated_cost_micros IS NULL OR currency IS NOT NULL),
  CHECK (prompt_tokens IS NULL OR completion_tokens IS NULL OR total_tokens IS NULL OR total_tokens=prompt_tokens+completion_tokens)
);
CREATE INDEX ev_workflow_usage_owner_created ON executive_visuals.workflow_usage_events(owner_id,created_at DESC);
CREATE INDEX ev_workflow_usage_run_node ON executive_visuals.workflow_usage_events(run_id,node_id,created_at);

CREATE OR REPLACE FUNCTION executive_visuals.reject_workflow_usage_mutation_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
BEGIN
  RAISE EXCEPTION 'WORKFLOW_USAGE_LEDGER_IS_APPEND_ONLY' USING ERRCODE='55000';
END;
$function$;
DROP TRIGGER IF EXISTS ev_workflow_usage_immutable ON executive_visuals.workflow_usage_events;
CREATE TRIGGER ev_workflow_usage_immutable
  BEFORE UPDATE OR DELETE ON executive_visuals.workflow_usage_events
  FOR EACH ROW EXECUTE FUNCTION executive_visuals.reject_workflow_usage_mutation_v1();

CREATE OR REPLACE FUNCTION executive_visuals.record_workflow_usage_v1(
  p_job_id uuid,p_worker_id text,p_lease_token uuid,p_run_id uuid,p_node_id text,
  p_idempotency_key text,p_usage jsonb
)
RETURNS TABLE(event_id uuid,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,executive_visuals,pg_temp
AS $function$
DECLARE
  v_job executive_visuals.jobs%ROWTYPE;
  v_run executive_visuals.workflow_runs%ROWTYPE;
  v_node executive_visuals.workflow_node_runs%ROWTYPE;
  v_existing executive_visuals.workflow_usage_events%ROWTYPE;
  v_event_id uuid;
  v_prompt bigint;v_completion bigint;v_total bigint;v_input bigint;v_output bigint;
  v_duration bigint;v_cost bigint;v_currency text;v_pricing text;
  v_provider text;v_model text;v_capability text;v_evidence jsonb;
BEGIN
  IF p_job_id IS NULL OR p_lease_token IS NULL OR p_run_id IS NULL
    OR p_worker_id IS NULL OR char_length(btrim(p_worker_id)) NOT BETWEEN 1 AND 128
    OR p_node_id IS NULL OR char_length(btrim(p_node_id)) NOT BETWEEN 1 AND 256
    OR p_idempotency_key IS NULL OR char_length(p_idempotency_key) NOT BETWEEN 8 AND 220
    OR p_usage IS NULL OR jsonb_typeof(p_usage)<>'object' OR octet_length(p_usage::text)>8000 THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_ARGUMENTS_INVALID' USING ERRCODE='22023';
  END IF;
  v_provider:=p_usage->>'provider';v_model:=p_usage->>'model';v_capability:=p_usage->>'capability';
  IF v_provider IS NULL OR char_length(btrim(v_provider)) NOT BETWEEN 1 AND 100
    OR v_model IS NULL OR char_length(btrim(v_model)) NOT BETWEEN 1 AND 160
    OR v_capability IS NULL OR char_length(btrim(v_capability)) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_IDENTITY_INVALID' USING ERRCODE='22023';
  END IF;
  IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_usage) AS usage_keys(key)
    WHERE usage_keys.key NOT IN ('provider','model','capability','promptTokens','completionTokens','totalTokens',
      'inputCharacters','outputCharacters','durationMs','estimatedCostMicros','currency','pricingRevision','evidence')) THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_FIELD_NOT_ALLOWED' USING ERRCODE='22023';
  END IF;
  IF EXISTS(SELECT 1 FROM unnest(ARRAY['promptTokens','completionTokens','totalTokens','inputCharacters','outputCharacters','durationMs','estimatedCostMicros']) AS metrics(key)
    WHERE p_usage ? metrics.key AND (p_usage->>metrics.key !~ '^[0-9]{1,13}) THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_METRIC_INVALID' USING ERRCODE='22023';
  END IF;
  v_prompt:=NULLIF(p_usage->>'promptTokens','')::bigint;
  v_completion:=NULLIF(p_usage->>'completionTokens','')::bigint;
  v_total:=NULLIF(p_usage->>'totalTokens','')::bigint;
  v_input:=NULLIF(p_usage->>'inputCharacters','')::bigint;
  v_output:=NULLIF(p_usage->>'outputCharacters','')::bigint;
  v_duration:=NULLIF(p_usage->>'durationMs','')::bigint;
  v_cost:=NULLIF(p_usage->>'estimatedCostMicros','')::bigint;
  v_currency:=NULLIF(p_usage->>'currency','');
  v_pricing:=NULLIF(p_usage->>'pricingRevision','');
  v_evidence:=coalesce(p_usage->'evidence','{}'::jsonb);
  IF jsonb_typeof(v_evidence)<>'object' OR octet_length(v_evidence::text)>4000 THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_EVIDENCE_INVALID' USING ERRCODE='22023';
  END IF;
  IF EXISTS(SELECT 1 FROM jsonb_object_keys(v_evidence) AS evidence_keys(key)
      WHERE evidence_keys.key NOT IN ('evidenceType','evidenceId','evidenceReference','providerTaskId','usageId'))
    OR EXISTS(SELECT 1 FROM jsonb_each(v_evidence) AS evidence_fields(key,value)
      WHERE jsonb_typeof(evidence_fields.value)<>'string'
        OR char_length(evidence_fields.value #>> '{}') NOT BETWEEN 1 AND 1000) THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_EVIDENCE_INVALID' USING ERRCODE='22023';
  END IF;
  IF (v_currency IS NOT NULL AND v_currency !~ '^[A-Z]{3}$')
    OR (v_cost IS NOT NULL AND v_currency IS NULL)
    OR (v_pricing IS NOT NULL AND char_length(v_pricing) NOT BETWEEN 1 AND 120)
    OR (v_prompt IS NOT NULL AND v_prompt>1000000000000)
    OR (v_completion IS NOT NULL AND v_completion>1000000000000)
    OR (v_total IS NOT NULL AND v_total>1000000000000)
    OR (v_input IS NOT NULL AND v_input>1000000000000)
    OR (v_output IS NOT NULL AND v_output>1000000000000)
    OR (v_duration IS NOT NULL AND v_duration>86400000)
    OR (v_cost IS NOT NULL AND v_cost>1000000000000)
    OR (v_prompt IS NOT NULL AND v_completion IS NOT NULL AND v_total IS NOT NULL AND v_total<>v_prompt+v_completion) THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_METRIC_INVALID' USING ERRCODE='22023';
  END IF;

  SELECT * INTO v_job FROM executive_visuals.jobs
  WHERE id=p_job_id AND status='processing' AND lease_owner=p_worker_id
    AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp()
  FOR UPDATE;
  IF NOT FOUND OR v_job.job_type<>'workflow.execute'
    OR v_job.input->>'runId' IS DISTINCT FROM p_run_id::text THEN RETURN; END IF;
  SELECT * INTO v_run FROM executive_visuals.workflow_runs
  WHERE id=p_run_id AND job_id=p_job_id AND owner_id=v_job.owner_id
    AND project_id IS NOT DISTINCT FROM v_job.project_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO v_node FROM executive_visuals.workflow_node_runs
  WHERE run_id=p_run_id AND node_id=p_node_id AND status='running' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO executive_visuals.workflow_usage_events(
    job_id,run_id,node_id,owner_id,project_id,provider,model,capability,
    prompt_tokens,completion_tokens,total_tokens,input_characters,output_characters,
    duration_ms,estimated_cost_micros,currency,pricing_revision,evidence,idempotency_key
  ) VALUES(
    p_job_id,p_run_id,p_node_id,v_job.owner_id,v_job.project_id,v_provider,v_model,v_capability,
    v_prompt,v_completion,v_total,v_input,v_output,v_duration,v_cost,v_currency,v_pricing,v_evidence,p_idempotency_key
  ) ON CONFLICT(idempotency_key) DO NOTHING RETURNING id INTO v_event_id;
  IF v_event_id IS NOT NULL THEN RETURN QUERY SELECT v_event_id,false; RETURN; END IF;

  SELECT * INTO v_existing FROM executive_visuals.workflow_usage_events WHERE idempotency_key=p_idempotency_key;
  IF NOT FOUND OR v_existing.job_id<>p_job_id OR v_existing.run_id<>p_run_id
    OR v_existing.node_id<>p_node_id OR v_existing.owner_id<>v_job.owner_id
    OR v_existing.project_id IS DISTINCT FROM v_job.project_id
    OR v_existing.provider<>v_provider OR v_existing.model<>v_model OR v_existing.capability<>v_capability
    OR v_existing.prompt_tokens IS DISTINCT FROM v_prompt OR v_existing.completion_tokens IS DISTINCT FROM v_completion
    OR v_existing.total_tokens IS DISTINCT FROM v_total OR v_existing.input_characters IS DISTINCT FROM v_input
    OR v_existing.output_characters IS DISTINCT FROM v_output OR v_existing.duration_ms IS DISTINCT FROM v_duration
    OR v_existing.estimated_cost_micros IS DISTINCT FROM v_cost OR v_existing.currency IS DISTINCT FROM v_currency
    OR v_existing.pricing_revision IS DISTINCT FROM v_pricing OR v_existing.evidence<>v_evidence THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
  END IF;
  RETURN QUERY SELECT v_existing.id,true;
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb) FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb) TO executive_visuals_worker_login;
REVOKE ALL ON TABLE executive_visuals.workflow_usage_events FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;

COMMENT ON TABLE executive_visuals.workflow_usage_events IS
  'Append-only, lease-fenced provider usage metrics for durable workflow nodes; excludes raw prompts and credentials.';
COMMENT ON FUNCTION executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb) IS
  'Worker-only idempotent usage receipt. Requires the active non-expired workflow job lease and a running node checkpoint.';

COMMIT;
)) THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_METRIC_INVALID' USING ERRCODE='22023';
  END IF;
  v_prompt:=NULLIF(p_usage->>'promptTokens','')::bigint;
  v_completion:=NULLIF(p_usage->>'completionTokens','')::bigint;
  v_total:=NULLIF(p_usage->>'totalTokens','')::bigint;
  v_input:=NULLIF(p_usage->>'inputCharacters','')::bigint;
  v_output:=NULLIF(p_usage->>'outputCharacters','')::bigint;
  v_duration:=NULLIF(p_usage->>'durationMs','')::bigint;
  v_cost:=NULLIF(p_usage->>'estimatedCostMicros','')::bigint;
  v_currency:=NULLIF(p_usage->>'currency','');
  v_pricing:=NULLIF(p_usage->>'pricingRevision','');
  v_evidence:=coalesce(p_usage->'evidence','{}'::jsonb);
  IF jsonb_typeof(v_evidence)<>'object' OR octet_length(v_evidence::text)>4000
    OR (v_currency IS NOT NULL AND v_currency !~ '^[A-Z]{3}$')
    OR (v_cost IS NOT NULL AND v_currency IS NULL)
    OR (v_pricing IS NOT NULL AND char_length(v_pricing) NOT BETWEEN 1 AND 120)
    OR (v_prompt IS NOT NULL AND v_prompt>1000000000000)
    OR (v_completion IS NOT NULL AND v_completion>1000000000000)
    OR (v_total IS NOT NULL AND v_total>1000000000000)
    OR (v_input IS NOT NULL AND v_input>1000000000000)
    OR (v_output IS NOT NULL AND v_output>1000000000000)
    OR (v_duration IS NOT NULL AND v_duration>86400000)
    OR (v_cost IS NOT NULL AND v_cost>1000000000000)
    OR (v_prompt IS NOT NULL AND v_completion IS NOT NULL AND v_total IS NOT NULL AND v_total<>v_prompt+v_completion) THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_METRIC_INVALID' USING ERRCODE='22023';
  END IF;

  SELECT * INTO v_job FROM executive_visuals.jobs
  WHERE id=p_job_id AND status='processing' AND lease_owner=p_worker_id
    AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp()
  FOR UPDATE;
  IF NOT FOUND OR v_job.job_type<>'workflow.execute'
    OR v_job.input->>'runId' IS DISTINCT FROM p_run_id::text THEN RETURN; END IF;
  SELECT * INTO v_run FROM executive_visuals.workflow_runs
  WHERE id=p_run_id AND job_id=p_job_id AND owner_id=v_job.owner_id
    AND project_id IS NOT DISTINCT FROM v_job.project_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO v_node FROM executive_visuals.workflow_node_runs
  WHERE run_id=p_run_id AND node_id=p_node_id AND status='running' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO executive_visuals.workflow_usage_events(
    job_id,run_id,node_id,owner_id,project_id,provider,model,capability,
    prompt_tokens,completion_tokens,total_tokens,input_characters,output_characters,
    duration_ms,estimated_cost_micros,currency,pricing_revision,evidence,idempotency_key
  ) VALUES(
    p_job_id,p_run_id,p_node_id,v_job.owner_id,v_job.project_id,v_provider,v_model,v_capability,
    v_prompt,v_completion,v_total,v_input,v_output,v_duration,v_cost,v_currency,v_pricing,v_evidence,p_idempotency_key
  ) ON CONFLICT(idempotency_key) DO NOTHING RETURNING id INTO v_event_id;
  IF v_event_id IS NOT NULL THEN RETURN QUERY SELECT v_event_id,false; RETURN; END IF;

  SELECT * INTO v_existing FROM executive_visuals.workflow_usage_events WHERE idempotency_key=p_idempotency_key;
  IF NOT FOUND OR v_existing.job_id<>p_job_id OR v_existing.run_id<>p_run_id
    OR v_existing.node_id<>p_node_id OR v_existing.owner_id<>v_job.owner_id
    OR v_existing.project_id IS DISTINCT FROM v_job.project_id
    OR v_existing.provider<>v_provider OR v_existing.model<>v_model OR v_existing.capability<>v_capability
    OR v_existing.prompt_tokens IS DISTINCT FROM v_prompt OR v_existing.completion_tokens IS DISTINCT FROM v_completion
    OR v_existing.total_tokens IS DISTINCT FROM v_total OR v_existing.input_characters IS DISTINCT FROM v_input
    OR v_existing.output_characters IS DISTINCT FROM v_output OR v_existing.duration_ms IS DISTINCT FROM v_duration
    OR v_existing.estimated_cost_micros IS DISTINCT FROM v_cost OR v_existing.currency IS DISTINCT FROM v_currency
    OR v_existing.pricing_revision IS DISTINCT FROM v_pricing OR v_existing.evidence<>v_evidence THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
  END IF;
  RETURN QUERY SELECT v_existing.id,true;
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb) FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb) TO executive_visuals_worker_login;
REVOKE ALL ON TABLE executive_visuals.workflow_usage_events FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;

COMMIT;
)
    OR (v_cost IS NOT NULL AND v_currency IS NULL)
    OR (v_pricing IS NOT NULL AND char_length(v_pricing) NOT BETWEEN 1 AND 120)
    OR (v_prompt IS NOT NULL AND v_prompt>1000000000000)
    OR (v_completion IS NOT NULL AND v_completion>1000000000000)
    OR (v_total IS NOT NULL AND v_total>1000000000000)
    OR (v_input IS NOT NULL AND v_input>1000000000000)
    OR (v_output IS NOT NULL AND v_output>1000000000000)
    OR (v_duration IS NOT NULL AND v_duration>86400000)
    OR (v_cost IS NOT NULL AND v_cost>1000000000000)
    OR (v_prompt IS NOT NULL AND v_completion IS NOT NULL AND v_total IS NOT NULL AND v_total<>v_prompt+v_completion) THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_METRIC_INVALID' USING ERRCODE='22023';
  END IF;

  SELECT * INTO v_job FROM executive_visuals.jobs
  WHERE id=p_job_id AND status='processing' AND lease_owner=p_worker_id
    AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp()
  FOR UPDATE;
  IF NOT FOUND OR v_job.job_type<>'workflow.execute'
    OR v_job.input->>'runId' IS DISTINCT FROM p_run_id::text THEN RETURN; END IF;
  SELECT * INTO v_run FROM executive_visuals.workflow_runs
  WHERE id=p_run_id AND job_id=p_job_id AND owner_id=v_job.owner_id
    AND project_id IS NOT DISTINCT FROM v_job.project_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO v_node FROM executive_visuals.workflow_node_runs
  WHERE run_id=p_run_id AND node_id=p_node_id AND status='running' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO executive_visuals.workflow_usage_events(
    job_id,run_id,node_id,owner_id,project_id,provider,model,capability,
    prompt_tokens,completion_tokens,total_tokens,input_characters,output_characters,
    duration_ms,estimated_cost_micros,currency,pricing_revision,evidence,idempotency_key
  ) VALUES(
    p_job_id,p_run_id,p_node_id,v_job.owner_id,v_job.project_id,v_provider,v_model,v_capability,
    v_prompt,v_completion,v_total,v_input,v_output,v_duration,v_cost,v_currency,v_pricing,v_evidence,p_idempotency_key
  ) ON CONFLICT(idempotency_key) DO NOTHING RETURNING id INTO v_event_id;
  IF v_event_id IS NOT NULL THEN RETURN QUERY SELECT v_event_id,false; RETURN; END IF;

  SELECT * INTO v_existing FROM executive_visuals.workflow_usage_events WHERE idempotency_key=p_idempotency_key;
  IF NOT FOUND OR v_existing.job_id<>p_job_id OR v_existing.run_id<>p_run_id
    OR v_existing.node_id<>p_node_id OR v_existing.owner_id<>v_job.owner_id
    OR v_existing.project_id IS DISTINCT FROM v_job.project_id
    OR v_existing.provider<>v_provider OR v_existing.model<>v_model OR v_existing.capability<>v_capability
    OR v_existing.prompt_tokens IS DISTINCT FROM v_prompt OR v_existing.completion_tokens IS DISTINCT FROM v_completion
    OR v_existing.total_tokens IS DISTINCT FROM v_total OR v_existing.input_characters IS DISTINCT FROM v_input
    OR v_existing.output_characters IS DISTINCT FROM v_output OR v_existing.duration_ms IS DISTINCT FROM v_duration
    OR v_existing.estimated_cost_micros IS DISTINCT FROM v_cost OR v_existing.currency IS DISTINCT FROM v_currency
    OR v_existing.pricing_revision IS DISTINCT FROM v_pricing OR v_existing.evidence<>v_evidence THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
  END IF;
  RETURN QUERY SELECT v_existing.id,true;
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb) FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb) TO executive_visuals_worker_login;
REVOKE ALL ON TABLE executive_visuals.workflow_usage_events FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;

COMMENT ON TABLE executive_visuals.workflow_usage_events IS
  'Append-only, lease-fenced provider usage metrics for durable workflow nodes; excludes raw prompts and credentials.';
COMMENT ON FUNCTION executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb) IS
  'Worker-only idempotent usage receipt. Requires the active non-expired workflow job lease and a running node checkpoint.';

COMMIT;
)) THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_METRIC_INVALID' USING ERRCODE='22023';
  END IF;
  v_prompt:=NULLIF(p_usage->>'promptTokens','')::bigint;
  v_completion:=NULLIF(p_usage->>'completionTokens','')::bigint;
  v_total:=NULLIF(p_usage->>'totalTokens','')::bigint;
  v_input:=NULLIF(p_usage->>'inputCharacters','')::bigint;
  v_output:=NULLIF(p_usage->>'outputCharacters','')::bigint;
  v_duration:=NULLIF(p_usage->>'durationMs','')::bigint;
  v_cost:=NULLIF(p_usage->>'estimatedCostMicros','')::bigint;
  v_currency:=NULLIF(p_usage->>'currency','');
  v_pricing:=NULLIF(p_usage->>'pricingRevision','');
  v_evidence:=coalesce(p_usage->'evidence','{}'::jsonb);
  IF jsonb_typeof(v_evidence)<>'object' OR octet_length(v_evidence::text)>4000
    OR (v_currency IS NOT NULL AND v_currency !~ '^[A-Z]{3}$')
    OR (v_cost IS NOT NULL AND v_currency IS NULL)
    OR (v_pricing IS NOT NULL AND char_length(v_pricing) NOT BETWEEN 1 AND 120)
    OR (v_prompt IS NOT NULL AND v_prompt>1000000000000)
    OR (v_completion IS NOT NULL AND v_completion>1000000000000)
    OR (v_total IS NOT NULL AND v_total>1000000000000)
    OR (v_input IS NOT NULL AND v_input>1000000000000)
    OR (v_output IS NOT NULL AND v_output>1000000000000)
    OR (v_duration IS NOT NULL AND v_duration>86400000)
    OR (v_cost IS NOT NULL AND v_cost>1000000000000)
    OR (v_prompt IS NOT NULL AND v_completion IS NOT NULL AND v_total IS NOT NULL AND v_total<>v_prompt+v_completion) THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_METRIC_INVALID' USING ERRCODE='22023';
  END IF;

  SELECT * INTO v_job FROM executive_visuals.jobs
  WHERE id=p_job_id AND status='processing' AND lease_owner=p_worker_id
    AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp()
  FOR UPDATE;
  IF NOT FOUND OR v_job.job_type<>'workflow.execute'
    OR v_job.input->>'runId' IS DISTINCT FROM p_run_id::text THEN RETURN; END IF;
  SELECT * INTO v_run FROM executive_visuals.workflow_runs
  WHERE id=p_run_id AND job_id=p_job_id AND owner_id=v_job.owner_id
    AND project_id IS NOT DISTINCT FROM v_job.project_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO v_node FROM executive_visuals.workflow_node_runs
  WHERE run_id=p_run_id AND node_id=p_node_id AND status='running' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO executive_visuals.workflow_usage_events(
    job_id,run_id,node_id,owner_id,project_id,provider,model,capability,
    prompt_tokens,completion_tokens,total_tokens,input_characters,output_characters,
    duration_ms,estimated_cost_micros,currency,pricing_revision,evidence,idempotency_key
  ) VALUES(
    p_job_id,p_run_id,p_node_id,v_job.owner_id,v_job.project_id,v_provider,v_model,v_capability,
    v_prompt,v_completion,v_total,v_input,v_output,v_duration,v_cost,v_currency,v_pricing,v_evidence,p_idempotency_key
  ) ON CONFLICT(idempotency_key) DO NOTHING RETURNING id INTO v_event_id;
  IF v_event_id IS NOT NULL THEN RETURN QUERY SELECT v_event_id,false; RETURN; END IF;

  SELECT * INTO v_existing FROM executive_visuals.workflow_usage_events WHERE idempotency_key=p_idempotency_key;
  IF NOT FOUND OR v_existing.job_id<>p_job_id OR v_existing.run_id<>p_run_id
    OR v_existing.node_id<>p_node_id OR v_existing.owner_id<>v_job.owner_id
    OR v_existing.project_id IS DISTINCT FROM v_job.project_id
    OR v_existing.provider<>v_provider OR v_existing.model<>v_model OR v_existing.capability<>v_capability
    OR v_existing.prompt_tokens IS DISTINCT FROM v_prompt OR v_existing.completion_tokens IS DISTINCT FROM v_completion
    OR v_existing.total_tokens IS DISTINCT FROM v_total OR v_existing.input_characters IS DISTINCT FROM v_input
    OR v_existing.output_characters IS DISTINCT FROM v_output OR v_existing.duration_ms IS DISTINCT FROM v_duration
    OR v_existing.estimated_cost_micros IS DISTINCT FROM v_cost OR v_existing.currency IS DISTINCT FROM v_currency
    OR v_existing.pricing_revision IS DISTINCT FROM v_pricing OR v_existing.evidence<>v_evidence THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
  END IF;
  RETURN QUERY SELECT v_existing.id,true;
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb) FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb) TO executive_visuals_worker_login;
REVOKE ALL ON TABLE executive_visuals.workflow_usage_events FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;

COMMIT;
)
    OR (v_cost IS NOT NULL AND v_currency IS NULL)
    OR (v_pricing IS NOT NULL AND char_length(v_pricing) NOT BETWEEN 1 AND 120)
    OR (v_prompt IS NOT NULL AND v_prompt>1000000000000)
    OR (v_completion IS NOT NULL AND v_completion>1000000000000)
    OR (v_total IS NOT NULL AND v_total>1000000000000)
    OR (v_input IS NOT NULL AND v_input>1000000000000)
    OR (v_output IS NOT NULL AND v_output>1000000000000)
    OR (v_duration IS NOT NULL AND v_duration>86400000)
    OR (v_cost IS NOT NULL AND v_cost>1000000000000)
    OR (v_prompt IS NOT NULL AND v_completion IS NOT NULL AND v_total IS NOT NULL AND v_total<>v_prompt+v_completion) THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_METRIC_INVALID' USING ERRCODE='22023';
  END IF;

  SELECT * INTO v_job FROM executive_visuals.jobs
  WHERE id=p_job_id AND status='processing' AND lease_owner=p_worker_id
    AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp()
  FOR UPDATE;
  IF NOT FOUND OR v_job.job_type<>'workflow.execute'
    OR v_job.input->>'runId' IS DISTINCT FROM p_run_id::text THEN RETURN; END IF;
  SELECT * INTO v_run FROM executive_visuals.workflow_runs
  WHERE id=p_run_id AND job_id=p_job_id AND owner_id=v_job.owner_id
    AND project_id IS NOT DISTINCT FROM v_job.project_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO v_node FROM executive_visuals.workflow_node_runs
  WHERE run_id=p_run_id AND node_id=p_node_id AND status='running' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO executive_visuals.workflow_usage_events(
    job_id,run_id,node_id,owner_id,project_id,provider,model,capability,
    prompt_tokens,completion_tokens,total_tokens,input_characters,output_characters,
    duration_ms,estimated_cost_micros,currency,pricing_revision,evidence,idempotency_key
  ) VALUES(
    p_job_id,p_run_id,p_node_id,v_job.owner_id,v_job.project_id,v_provider,v_model,v_capability,
    v_prompt,v_completion,v_total,v_input,v_output,v_duration,v_cost,v_currency,v_pricing,v_evidence,p_idempotency_key
  ) ON CONFLICT(idempotency_key) DO NOTHING RETURNING id INTO v_event_id;
  IF v_event_id IS NOT NULL THEN RETURN QUERY SELECT v_event_id,false; RETURN; END IF;

  SELECT * INTO v_existing FROM executive_visuals.workflow_usage_events WHERE idempotency_key=p_idempotency_key;
  IF NOT FOUND OR v_existing.job_id<>p_job_id OR v_existing.run_id<>p_run_id
    OR v_existing.node_id<>p_node_id OR v_existing.owner_id<>v_job.owner_id
    OR v_existing.project_id IS DISTINCT FROM v_job.project_id
    OR v_existing.provider<>v_provider OR v_existing.model<>v_model OR v_existing.capability<>v_capability
    OR v_existing.prompt_tokens IS DISTINCT FROM v_prompt OR v_existing.completion_tokens IS DISTINCT FROM v_completion
    OR v_existing.total_tokens IS DISTINCT FROM v_total OR v_existing.input_characters IS DISTINCT FROM v_input
    OR v_existing.output_characters IS DISTINCT FROM v_output OR v_existing.duration_ms IS DISTINCT FROM v_duration
    OR v_existing.estimated_cost_micros IS DISTINCT FROM v_cost OR v_existing.currency IS DISTINCT FROM v_currency
    OR v_existing.pricing_revision IS DISTINCT FROM v_pricing OR v_existing.evidence<>v_evidence THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
  END IF;
  RETURN QUERY SELECT v_existing.id,true;
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb) FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb) TO executive_visuals_worker_login;
REVOKE ALL ON TABLE executive_visuals.workflow_usage_events FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;

COMMENT ON TABLE executive_visuals.workflow_usage_events IS
  'Append-only, lease-fenced provider usage metrics for durable workflow nodes; excludes raw prompts and credentials.';
COMMENT ON FUNCTION executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb) IS
  'Worker-only idempotent usage receipt. Requires the active non-expired workflow job lease and a running node checkpoint.';

COMMIT;
)) THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_METRIC_INVALID' USING ERRCODE='22023';
  END IF;
  v_prompt:=NULLIF(p_usage->>'promptTokens','')::bigint;
  v_completion:=NULLIF(p_usage->>'completionTokens','')::bigint;
  v_total:=NULLIF(p_usage->>'totalTokens','')::bigint;
  v_input:=NULLIF(p_usage->>'inputCharacters','')::bigint;
  v_output:=NULLIF(p_usage->>'outputCharacters','')::bigint;
  v_duration:=NULLIF(p_usage->>'durationMs','')::bigint;
  v_cost:=NULLIF(p_usage->>'estimatedCostMicros','')::bigint;
  v_currency:=NULLIF(p_usage->>'currency','');
  v_pricing:=NULLIF(p_usage->>'pricingRevision','');
  v_evidence:=coalesce(p_usage->'evidence','{}'::jsonb);
  IF jsonb_typeof(v_evidence)<>'object' OR octet_length(v_evidence::text)>4000
    OR (v_currency IS NOT NULL AND v_currency !~ '^[A-Z]{3}$')
    OR (v_cost IS NOT NULL AND v_currency IS NULL)
    OR (v_pricing IS NOT NULL AND char_length(v_pricing) NOT BETWEEN 1 AND 120)
    OR (v_prompt IS NOT NULL AND v_prompt>1000000000000)
    OR (v_completion IS NOT NULL AND v_completion>1000000000000)
    OR (v_total IS NOT NULL AND v_total>1000000000000)
    OR (v_input IS NOT NULL AND v_input>1000000000000)
    OR (v_output IS NOT NULL AND v_output>1000000000000)
    OR (v_duration IS NOT NULL AND v_duration>86400000)
    OR (v_cost IS NOT NULL AND v_cost>1000000000000)
    OR (v_prompt IS NOT NULL AND v_completion IS NOT NULL AND v_total IS NOT NULL AND v_total<>v_prompt+v_completion) THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_METRIC_INVALID' USING ERRCODE='22023';
  END IF;

  SELECT * INTO v_job FROM executive_visuals.jobs
  WHERE id=p_job_id AND status='processing' AND lease_owner=p_worker_id
    AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp()
  FOR UPDATE;
  IF NOT FOUND OR v_job.job_type<>'workflow.execute'
    OR v_job.input->>'runId' IS DISTINCT FROM p_run_id::text THEN RETURN; END IF;
  SELECT * INTO v_run FROM executive_visuals.workflow_runs
  WHERE id=p_run_id AND job_id=p_job_id AND owner_id=v_job.owner_id
    AND project_id IS NOT DISTINCT FROM v_job.project_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO v_node FROM executive_visuals.workflow_node_runs
  WHERE run_id=p_run_id AND node_id=p_node_id AND status='running' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO executive_visuals.workflow_usage_events(
    job_id,run_id,node_id,owner_id,project_id,provider,model,capability,
    prompt_tokens,completion_tokens,total_tokens,input_characters,output_characters,
    duration_ms,estimated_cost_micros,currency,pricing_revision,evidence,idempotency_key
  ) VALUES(
    p_job_id,p_run_id,p_node_id,v_job.owner_id,v_job.project_id,v_provider,v_model,v_capability,
    v_prompt,v_completion,v_total,v_input,v_output,v_duration,v_cost,v_currency,v_pricing,v_evidence,p_idempotency_key
  ) ON CONFLICT(idempotency_key) DO NOTHING RETURNING id INTO v_event_id;
  IF v_event_id IS NOT NULL THEN RETURN QUERY SELECT v_event_id,false; RETURN; END IF;

  SELECT * INTO v_existing FROM executive_visuals.workflow_usage_events WHERE idempotency_key=p_idempotency_key;
  IF NOT FOUND OR v_existing.job_id<>p_job_id OR v_existing.run_id<>p_run_id
    OR v_existing.node_id<>p_node_id OR v_existing.owner_id<>v_job.owner_id
    OR v_existing.project_id IS DISTINCT FROM v_job.project_id
    OR v_existing.provider<>v_provider OR v_existing.model<>v_model OR v_existing.capability<>v_capability
    OR v_existing.prompt_tokens IS DISTINCT FROM v_prompt OR v_existing.completion_tokens IS DISTINCT FROM v_completion
    OR v_existing.total_tokens IS DISTINCT FROM v_total OR v_existing.input_characters IS DISTINCT FROM v_input
    OR v_existing.output_characters IS DISTINCT FROM v_output OR v_existing.duration_ms IS DISTINCT FROM v_duration
    OR v_existing.estimated_cost_micros IS DISTINCT FROM v_cost OR v_existing.currency IS DISTINCT FROM v_currency
    OR v_existing.pricing_revision IS DISTINCT FROM v_pricing OR v_existing.evidence<>v_evidence THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
  END IF;
  RETURN QUERY SELECT v_existing.id,true;
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb) FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb) TO executive_visuals_worker_login;
REVOKE ALL ON TABLE executive_visuals.workflow_usage_events FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;

COMMIT;
)
    OR (v_cost IS NOT NULL AND v_currency IS NULL)
    OR (v_pricing IS NOT NULL AND char_length(v_pricing) NOT BETWEEN 1 AND 120)
    OR (v_prompt IS NOT NULL AND v_prompt>1000000000000)
    OR (v_completion IS NOT NULL AND v_completion>1000000000000)
    OR (v_total IS NOT NULL AND v_total>1000000000000)
    OR (v_input IS NOT NULL AND v_input>1000000000000)
    OR (v_output IS NOT NULL AND v_output>1000000000000)
    OR (v_duration IS NOT NULL AND v_duration>86400000)
    OR (v_cost IS NOT NULL AND v_cost>1000000000000)
    OR (v_prompt IS NOT NULL AND v_completion IS NOT NULL AND v_total IS NOT NULL AND v_total<>v_prompt+v_completion) THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_METRIC_INVALID' USING ERRCODE='22023';
  END IF;

  SELECT * INTO v_job FROM executive_visuals.jobs
  WHERE id=p_job_id AND status='processing' AND lease_owner=p_worker_id
    AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp()
  FOR UPDATE;
  IF NOT FOUND OR v_job.job_type<>'workflow.execute'
    OR v_job.input->>'runId' IS DISTINCT FROM p_run_id::text THEN RETURN; END IF;
  SELECT * INTO v_run FROM executive_visuals.workflow_runs
  WHERE id=p_run_id AND job_id=p_job_id AND owner_id=v_job.owner_id
    AND project_id IS NOT DISTINCT FROM v_job.project_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO v_node FROM executive_visuals.workflow_node_runs
  WHERE run_id=p_run_id AND node_id=p_node_id AND status='running' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO executive_visuals.workflow_usage_events(
    job_id,run_id,node_id,owner_id,project_id,provider,model,capability,
    prompt_tokens,completion_tokens,total_tokens,input_characters,output_characters,
    duration_ms,estimated_cost_micros,currency,pricing_revision,evidence,idempotency_key
  ) VALUES(
    p_job_id,p_run_id,p_node_id,v_job.owner_id,v_job.project_id,v_provider,v_model,v_capability,
    v_prompt,v_completion,v_total,v_input,v_output,v_duration,v_cost,v_currency,v_pricing,v_evidence,p_idempotency_key
  ) ON CONFLICT(idempotency_key) DO NOTHING RETURNING id INTO v_event_id;
  IF v_event_id IS NOT NULL THEN RETURN QUERY SELECT v_event_id,false; RETURN; END IF;

  SELECT * INTO v_existing FROM executive_visuals.workflow_usage_events WHERE idempotency_key=p_idempotency_key;
  IF NOT FOUND OR v_existing.job_id<>p_job_id OR v_existing.run_id<>p_run_id
    OR v_existing.node_id<>p_node_id OR v_existing.owner_id<>v_job.owner_id
    OR v_existing.project_id IS DISTINCT FROM v_job.project_id
    OR v_existing.provider<>v_provider OR v_existing.model<>v_model OR v_existing.capability<>v_capability
    OR v_existing.prompt_tokens IS DISTINCT FROM v_prompt OR v_existing.completion_tokens IS DISTINCT FROM v_completion
    OR v_existing.total_tokens IS DISTINCT FROM v_total OR v_existing.input_characters IS DISTINCT FROM v_input
    OR v_existing.output_characters IS DISTINCT FROM v_output OR v_existing.duration_ms IS DISTINCT FROM v_duration
    OR v_existing.estimated_cost_micros IS DISTINCT FROM v_cost OR v_existing.currency IS DISTINCT FROM v_currency
    OR v_existing.pricing_revision IS DISTINCT FROM v_pricing OR v_existing.evidence<>v_evidence THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
  END IF;
  RETURN QUERY SELECT v_existing.id,true;
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb) FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb) TO executive_visuals_worker_login;
REVOKE ALL ON TABLE executive_visuals.workflow_usage_events FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;

COMMENT ON TABLE executive_visuals.workflow_usage_events IS
  'Append-only, lease-fenced provider usage metrics for durable workflow nodes; excludes raw prompts and credentials.';
COMMENT ON FUNCTION executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb) IS
  'Worker-only idempotent usage receipt. Requires the active non-expired workflow job lease and a running node checkpoint.';

COMMIT;
)) THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_METRIC_INVALID' USING ERRCODE='22023';
  END IF;
  v_prompt:=NULLIF(p_usage->>'promptTokens','')::bigint;
  v_completion:=NULLIF(p_usage->>'completionTokens','')::bigint;
  v_total:=NULLIF(p_usage->>'totalTokens','')::bigint;
  v_input:=NULLIF(p_usage->>'inputCharacters','')::bigint;
  v_output:=NULLIF(p_usage->>'outputCharacters','')::bigint;
  v_duration:=NULLIF(p_usage->>'durationMs','')::bigint;
  v_cost:=NULLIF(p_usage->>'estimatedCostMicros','')::bigint;
  v_currency:=NULLIF(p_usage->>'currency','');
  v_pricing:=NULLIF(p_usage->>'pricingRevision','');
  v_evidence:=coalesce(p_usage->'evidence','{}'::jsonb);
  IF jsonb_typeof(v_evidence)<>'object' OR octet_length(v_evidence::text)>4000
    OR (v_currency IS NOT NULL AND v_currency !~ '^[A-Z]{3}$')
    OR (v_cost IS NOT NULL AND v_currency IS NULL)
    OR (v_pricing IS NOT NULL AND char_length(v_pricing) NOT BETWEEN 1 AND 120)
    OR (v_prompt IS NOT NULL AND v_prompt>1000000000000)
    OR (v_completion IS NOT NULL AND v_completion>1000000000000)
    OR (v_total IS NOT NULL AND v_total>1000000000000)
    OR (v_input IS NOT NULL AND v_input>1000000000000)
    OR (v_output IS NOT NULL AND v_output>1000000000000)
    OR (v_duration IS NOT NULL AND v_duration>86400000)
    OR (v_cost IS NOT NULL AND v_cost>1000000000000)
    OR (v_prompt IS NOT NULL AND v_completion IS NOT NULL AND v_total IS NOT NULL AND v_total<>v_prompt+v_completion) THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_METRIC_INVALID' USING ERRCODE='22023';
  END IF;

  SELECT * INTO v_job FROM executive_visuals.jobs
  WHERE id=p_job_id AND status='processing' AND lease_owner=p_worker_id
    AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp()
  FOR UPDATE;
  IF NOT FOUND OR v_job.job_type<>'workflow.execute'
    OR v_job.input->>'runId' IS DISTINCT FROM p_run_id::text THEN RETURN; END IF;
  SELECT * INTO v_run FROM executive_visuals.workflow_runs
  WHERE id=p_run_id AND job_id=p_job_id AND owner_id=v_job.owner_id
    AND project_id IS NOT DISTINCT FROM v_job.project_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO v_node FROM executive_visuals.workflow_node_runs
  WHERE run_id=p_run_id AND node_id=p_node_id AND status='running' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO executive_visuals.workflow_usage_events(
    job_id,run_id,node_id,owner_id,project_id,provider,model,capability,
    prompt_tokens,completion_tokens,total_tokens,input_characters,output_characters,
    duration_ms,estimated_cost_micros,currency,pricing_revision,evidence,idempotency_key
  ) VALUES(
    p_job_id,p_run_id,p_node_id,v_job.owner_id,v_job.project_id,v_provider,v_model,v_capability,
    v_prompt,v_completion,v_total,v_input,v_output,v_duration,v_cost,v_currency,v_pricing,v_evidence,p_idempotency_key
  ) ON CONFLICT(idempotency_key) DO NOTHING RETURNING id INTO v_event_id;
  IF v_event_id IS NOT NULL THEN RETURN QUERY SELECT v_event_id,false; RETURN; END IF;

  SELECT * INTO v_existing FROM executive_visuals.workflow_usage_events WHERE idempotency_key=p_idempotency_key;
  IF NOT FOUND OR v_existing.job_id<>p_job_id OR v_existing.run_id<>p_run_id
    OR v_existing.node_id<>p_node_id OR v_existing.owner_id<>v_job.owner_id
    OR v_existing.project_id IS DISTINCT FROM v_job.project_id
    OR v_existing.provider<>v_provider OR v_existing.model<>v_model OR v_existing.capability<>v_capability
    OR v_existing.prompt_tokens IS DISTINCT FROM v_prompt OR v_existing.completion_tokens IS DISTINCT FROM v_completion
    OR v_existing.total_tokens IS DISTINCT FROM v_total OR v_existing.input_characters IS DISTINCT FROM v_input
    OR v_existing.output_characters IS DISTINCT FROM v_output OR v_existing.duration_ms IS DISTINCT FROM v_duration
    OR v_existing.estimated_cost_micros IS DISTINCT FROM v_cost OR v_existing.currency IS DISTINCT FROM v_currency
    OR v_existing.pricing_revision IS DISTINCT FROM v_pricing OR v_existing.evidence<>v_evidence THEN
    RAISE EXCEPTION 'WORKFLOW_USAGE_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505';
  END IF;
  RETURN QUERY SELECT v_existing.id,true;
END;
$function$;

REVOKE ALL ON FUNCTION executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb) FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.record_workflow_usage_v1(uuid,text,uuid,uuid,text,text,jsonb) TO executive_visuals_worker_login;
REVOKE ALL ON TABLE executive_visuals.workflow_usage_events FROM PUBLIC,executive_visuals_api_login,executive_visuals_worker_login;

COMMIT;
