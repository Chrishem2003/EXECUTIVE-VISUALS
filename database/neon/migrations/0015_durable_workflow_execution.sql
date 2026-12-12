BEGIN;

-- These are non-login capability roles. Runtime login identities receive
-- membership through the deployment-specific Neon role setup; passwords are
-- never created or changed by application migrations.
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='executive_visuals_api_login') THEN
    CREATE ROLE executive_visuals_api_login NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='executive_visuals_worker_login') THEN
    CREATE ROLE executive_visuals_worker_login NOLOGIN;
  END IF;
END;
$roles$;
GRANT USAGE ON SCHEMA executive_visuals TO executive_visuals_api_login,executive_visuals_worker_login;

-- Execution records live beside the actual Neon queue. Supabase remains the
-- canonical project/workflow-definition store; the API copies an immutable
-- validated graph snapshot into this database when it starts a run.

CREATE TABLE executive_visuals.workflow_runs (
  id uuid PRIMARY KEY,
  workflow_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  project_id uuid,
  workflow_revision integer NOT NULL CHECK (workflow_revision > 0),
  snapshot_hash text NOT NULL CHECK (snapshot_hash ~ '^[a-f0-9]{64}$'),
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object' AND octet_length(snapshot::text) <= 1048576),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','awaiting_approval','completed','partial','failed','blocked','cancelled')),
  job_id uuid NOT NULL UNIQUE REFERENCES executive_visuals.jobs(id) ON DELETE CASCADE,
  error jsonb CHECK (error IS NULL OR jsonb_typeof(error) = 'object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz
);
CREATE INDEX ev_workflow_runs_owner_created ON executive_visuals.workflow_runs(owner_id, created_at DESC);
CREATE INDEX ev_workflow_runs_workflow_created ON executive_visuals.workflow_runs(workflow_id, created_at DESC);
CREATE INDEX ev_workflow_runs_project_created ON executive_visuals.workflow_runs(project_id, created_at DESC) WHERE project_id IS NOT NULL;

CREATE TABLE executive_visuals.workflow_node_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES executive_visuals.workflow_runs(id) ON DELETE CASCADE,
  node_id text NOT NULL CHECK (char_length(node_id) BETWEEN 1 AND 256),
  node_index integer NOT NULL CHECK (node_index >= 0 AND node_index < 500),
  status text NOT NULL CHECK (status IN ('pending','running','completed','failed','blocked','awaiting_approval','skipped')),
  attempt integer NOT NULL DEFAULT 0 CHECK (attempt >= 0 AND attempt <= 1000),
  input jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(input) = 'object'),
  output jsonb CHECK (output IS NULL OR jsonb_typeof(output) = 'object'),
  error jsonb CHECK (error IS NULL OR jsonb_typeof(error) = 'object'),
  started_at timestamptz,
  completed_at timestamptz,
  UNIQUE(run_id,node_id),
  UNIQUE(run_id,node_index)
);
CREATE INDEX ev_workflow_node_runs_run ON executive_visuals.workflow_node_runs(run_id,node_id);

CREATE OR REPLACE FUNCTION executive_visuals.create_workflow_execution_v1(
  p_run_id uuid,
  p_workflow_id uuid,
  p_owner_id uuid,
  p_project_id uuid,
  p_workflow_revision integer,
  p_snapshot_hash text,
  p_snapshot jsonb,
  p_nodes jsonb,
  p_max_attempts integer DEFAULT 3
)
RETURNS TABLE(run_id uuid, job_id uuid, status text, replayed boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
DECLARE
  v_enqueue record;
  v_existing executive_visuals.workflow_runs%ROWTYPE;
  v_node record;
  v_count integer;
  v_idempotency_key text;
  v_input jsonb;
BEGIN
  IF p_run_id IS NULL OR p_workflow_id IS NULL OR p_owner_id IS NULL
    OR (p_project_id IS NOT NULL AND p_project_id = '00000000-0000-0000-0000-000000000000'::uuid)
    OR p_workflow_revision IS NULL OR p_workflow_revision < 1
    OR p_snapshot_hash IS NULL OR p_snapshot_hash !~ '^[a-f0-9]{64}$'
    OR p_snapshot IS NULL OR jsonb_typeof(p_snapshot) <> 'object'
    OR jsonb_typeof(p_snapshot->'nodes') IS DISTINCT FROM 'array' OR jsonb_typeof(p_snapshot->'edges') IS DISTINCT FROM 'array'
    OR octet_length(p_snapshot::text) > 1048576
    OR p_nodes IS NULL OR jsonb_typeof(p_nodes) <> 'array'
    OR jsonb_array_length(p_nodes) < 1 OR jsonb_array_length(p_nodes) > 500
    OR p_max_attempts IS NULL OR p_max_attempts NOT BETWEEN 1 AND 10 THEN
    RAISE EXCEPTION 'WORKFLOW_EXECUTION_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_nodes) AS item(value)
    WHERE jsonb_typeof(item.value) <> 'object'
      OR coalesce(item.value->>'nodeId','') = '' OR char_length(btrim(item.value->>'nodeId')) = 0
      OR char_length(item.value->>'nodeId') > 256
      OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_snapshot->'nodes') AS graph_node(value)
        WHERE graph_node.value->>'id'=item.value->>'nodeId')
      OR coalesce(item.value->>'status','pending') NOT IN ('pending','skipped')
      OR (item.value ? 'output' AND item.value->'output' <> 'null'::jsonb AND jsonb_typeof(item.value->'output') <> 'object')
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_EXECUTION_NODES_INVALID' USING ERRCODE = '22023';
  END IF;
  SELECT count(DISTINCT item.value->>'nodeId') INTO v_count FROM jsonb_array_elements(p_nodes) AS item(value);
  IF v_count <> jsonb_array_length(p_nodes) THEN
    RAISE EXCEPTION 'WORKFLOW_EXECUTION_NODE_DUPLICATE' USING ERRCODE = '22023';
  END IF;

  v_idempotency_key := 'workflow-run:' || p_run_id::text;
  v_input := jsonb_build_object('runId',p_run_id,'workflowId',p_workflow_id,'snapshotHash',p_snapshot_hash);
  SELECT * INTO v_enqueue FROM executive_visuals.enqueue_job_v1(
    p_owner_id,p_project_id,'workflow.execute',v_input,v_idempotency_key,p_max_attempts
  );
  IF v_enqueue.job_id IS NULL OR v_enqueue.status IS NULL THEN
    RAISE EXCEPTION 'WORKFLOW_EXECUTION_QUEUE_RECEIPT_INVALID' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO executive_visuals.workflow_runs(
    id,workflow_id,owner_id,project_id,workflow_revision,snapshot_hash,snapshot,status,job_id
  ) VALUES (
    p_run_id,p_workflow_id,p_owner_id,p_project_id,p_workflow_revision,p_snapshot_hash,p_snapshot,'queued',v_enqueue.job_id
  ) ON CONFLICT (id) DO NOTHING;

  SELECT * INTO v_existing FROM executive_visuals.workflow_runs WHERE id=p_run_id FOR UPDATE;
  IF NOT FOUND OR v_existing.workflow_id<>p_workflow_id OR v_existing.owner_id<>p_owner_id
    OR v_existing.project_id IS DISTINCT FROM p_project_id
    OR v_existing.workflow_revision<>p_workflow_revision
    OR v_existing.snapshot_hash<>p_snapshot_hash OR v_existing.snapshot<>p_snapshot THEN
    RAISE EXCEPTION 'WORKFLOW_EXECUTION_IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505';
  END IF;
  IF v_existing.job_id<>v_enqueue.job_id THEN
    RAISE EXCEPTION 'WORKFLOW_EXECUTION_JOB_IDENTITY_CONFLICT' USING ERRCODE = '23505';
  END IF;

  IF NOT v_enqueue.replayed THEN
    FOR v_node IN SELECT item.value,item.ordinality FROM jsonb_array_elements(p_nodes) WITH ORDINALITY AS item(value,ordinality)
    LOOP
      INSERT INTO executive_visuals.workflow_node_runs(run_id,node_id,node_index,status,output)
      VALUES (
        p_run_id,v_node.value->>'nodeId',(v_node.ordinality-1)::integer,coalesce(v_node.value->>'status','pending'),
        CASE WHEN v_node.value ? 'output' AND v_node.value->'output'<>'null'::jsonb THEN v_node.value->'output' ELSE NULL END
      );
    END LOOP;
    INSERT INTO executive_visuals.job_events(job_id,owner_id,event_type,event_data)
    VALUES (v_enqueue.job_id,p_owner_id,'workflow.execution.created',
      jsonb_build_object('runId',p_run_id,'workflowId',p_workflow_id,'revision',p_workflow_revision,'snapshotHash',p_snapshot_hash,'nodeCount',jsonb_array_length(p_nodes)));
  ELSE
    SELECT count(*) INTO v_count FROM executive_visuals.workflow_node_runs AS existing_node WHERE existing_node.run_id=p_run_id;
    IF v_count<>jsonb_array_length(p_nodes) THEN
      RAISE EXCEPTION 'WORKFLOW_EXECUTION_REPLAY_NODE_MISMATCH' USING ERRCODE = '23505';
    END IF;
  END IF;

  RETURN QUERY SELECT v_existing.id,v_existing.job_id,v_existing.status,v_enqueue.replayed;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.get_workflow_execution_v1(p_run_id uuid,p_owner_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
  SELECT jsonb_build_object(
    'run',jsonb_build_object(
      'id',r.id,'workflowId',r.workflow_id,'ownerId',r.owner_id,'projectId',r.project_id,
      'revision',r.workflow_revision,'snapshotHash',r.snapshot_hash,'snapshot',r.snapshot,
      'status',r.status,'jobId',r.job_id,'error',r.error,'createdAt',r.created_at,
      'updatedAt',r.updated_at,'completedAt',r.completed_at
    ),
    'nodes',coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'nodeId',n.node_id,'nodeIndex',n.node_index,'status',n.status,'attempt',n.attempt,'input',n.input,
        'output',n.output,'error',n.error,'startedAt',n.started_at,'completedAt',n.completed_at
      ) ORDER BY n.node_index)
      FROM executive_visuals.workflow_node_runs n WHERE n.run_id=r.id
    ),'[]'::jsonb)
  )
  FROM executive_visuals.workflow_runs r
  WHERE r.id=p_run_id AND r.owner_id=p_owner_id;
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
  SELECT * INTO v_run FROM executive_visuals.workflow_runs
  WHERE id=p_run_id AND job_id=p_job_id AND owner_id=v_job.owner_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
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

CREATE OR REPLACE FUNCTION executive_visuals.set_workflow_node_state_v1(
  p_job_id uuid,p_worker_id text,p_lease_token uuid,p_run_id uuid,p_node_id text,
  p_expected_status text,p_status text,p_attempt integer,
  p_input jsonb DEFAULT NULL,p_output jsonb DEFAULT NULL,p_error jsonb DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
DECLARE v_job executive_visuals.jobs%ROWTYPE; v_run executive_visuals.workflow_runs%ROWTYPE;
  v_node executive_visuals.workflow_node_runs%ROWTYPE;
BEGIN
  IF p_job_id IS NULL OR p_lease_token IS NULL OR p_run_id IS NULL
    OR p_worker_id IS NULL OR char_length(btrim(p_worker_id)) NOT BETWEEN 1 AND 128
    OR p_node_id IS NULL OR char_length(btrim(p_node_id)) NOT BETWEEN 1 AND 256
    OR p_expected_status IS NULL OR p_expected_status NOT IN ('pending','running','completed','failed','blocked','awaiting_approval','skipped')
    OR p_status IS NULL OR p_status NOT IN ('pending','running','completed','failed','blocked','awaiting_approval','skipped')
    OR p_attempt IS NULL OR p_attempt NOT BETWEEN 0 AND 1000
    OR (p_input IS NOT NULL AND jsonb_typeof(p_input)<>'object')
    OR (p_output IS NOT NULL AND jsonb_typeof(p_output)<>'object')
    OR (p_error IS NOT NULL AND jsonb_typeof(p_error)<>'object') THEN
    RAISE EXCEPTION 'WORKFLOW_NODE_STATE_INPUT_INVALID' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_job FROM executive_visuals.jobs
  WHERE id=p_job_id AND status='processing' AND lease_owner=p_worker_id
    AND lease_token=p_lease_token AND lease_expires_at>clock_timestamp()
  FOR UPDATE;
  IF NOT FOUND OR v_job.job_type<>'workflow.execute'
    OR v_job.input->>'runId' IS DISTINCT FROM p_run_id::text THEN RETURN false; END IF;
  SELECT * INTO v_run FROM executive_visuals.workflow_runs
  WHERE id=p_run_id AND job_id=p_job_id AND owner_id=v_job.owner_id
    AND status IN ('queued','running','blocked','awaiting_approval') FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO v_node FROM executive_visuals.workflow_node_runs
  WHERE run_id=p_run_id AND node_id=p_node_id FOR UPDATE;
  IF NOT FOUND OR v_node.status<>p_expected_status OR p_attempt<v_node.attempt THEN RETURN false; END IF;
  IF NOT (
    (p_expected_status='pending' AND p_status IN ('running','skipped','blocked','failed','awaiting_approval'))
    OR (p_expected_status='running' AND p_status IN ('completed','failed','blocked','awaiting_approval','skipped','running'))
    OR (p_expected_status='blocked' AND p_status IN ('running','failed','skipped'))
    OR (p_expected_status='awaiting_approval' AND p_status IN ('running','blocked','skipped'))
    OR (p_expected_status='failed' AND p_status IN ('running','failed'))
    OR p_expected_status=p_status
  ) THEN RAISE EXCEPTION 'WORKFLOW_NODE_STATE_TRANSITION_INVALID' USING ERRCODE='22023'; END IF;
  UPDATE executive_visuals.workflow_node_runs SET status=p_status,attempt=p_attempt,
    input=coalesce(p_input,input),output=p_output,error=p_error,
    started_at=CASE WHEN p_status='running' THEN coalesce(started_at,clock_timestamp()) ELSE started_at END,
    completed_at=CASE WHEN p_status IN ('completed','failed','blocked','skipped') THEN clock_timestamp() ELSE NULL END
  WHERE run_id=p_run_id AND node_id=p_node_id AND status=p_expected_status;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO executive_visuals.job_events(job_id,owner_id,event_type,event_data)
  VALUES(p_job_id,v_job.owner_id,'workflow.node.status',
    jsonb_build_object('runId',p_run_id,'nodeId',p_node_id,'fromStatus',p_expected_status,'toStatus',p_status,'attempt',p_attempt));
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.list_workflow_executions_v1(
  p_workflow_id uuid,p_owner_id uuid
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id',r.id,'workflowId',r.workflow_id,'ownerId',r.owner_id,'projectId',r.project_id,
    'revision',r.workflow_revision,'snapshotHash',r.snapshot_hash,'snapshot',r.snapshot,
    'status',r.status,'jobId',r.job_id,'error',r.error,'createdAt',r.created_at,
    'updatedAt',r.updated_at,'completedAt',r.completed_at
  ) ORDER BY r.created_at DESC),'[]'::jsonb)
  FROM (
    SELECT * FROM executive_visuals.workflow_runs
    WHERE workflow_id=p_workflow_id AND owner_id=p_owner_id
    ORDER BY created_at DESC LIMIT 50
  ) r;
$function$;

CREATE OR REPLACE FUNCTION executive_visuals.resume_workflow_after_approval_v1(
  p_run_id uuid,p_owner_id uuid,p_node_id text,p_approver_id uuid,
  p_approval_key text,p_approval_output jsonb,p_max_attempts integer DEFAULT 3
)
RETURNS TABLE(job_id uuid,status text,replayed boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals, pg_temp
AS $function$
DECLARE
  v_run executive_visuals.workflow_runs%ROWTYPE;
  v_node executive_visuals.workflow_node_runs%ROWTYPE;
  v_enqueue record;
  v_input jsonb;
  v_key text;
  v_expected_index integer;
BEGIN
  IF p_run_id IS NULL OR p_owner_id IS NULL OR p_approver_id IS NULL
    OR p_node_id IS NULL OR char_length(btrim(p_node_id)) NOT BETWEEN 1 AND 256
    OR p_approval_key IS NULL OR char_length(p_approval_key) NOT BETWEEN 8 AND 180
    OR p_approval_output IS NULL OR jsonb_typeof(p_approval_output)<>'object'
    OR octet_length(p_approval_output::text)>65536
    OR p_approval_output->>'approved' IS DISTINCT FROM 'true'
    OR p_approval_output->>'approvedBy' IS DISTINCT FROM p_approver_id::text
    OR p_max_attempts IS NULL OR p_max_attempts NOT BETWEEN 1 AND 10 THEN
    RAISE EXCEPTION 'WORKFLOW_APPROVAL_INPUT_INVALID' USING ERRCODE='22023';
  END IF;

  SELECT * INTO v_run FROM executive_visuals.workflow_runs
  WHERE id=p_run_id AND owner_id=p_owner_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT * INTO v_node FROM executive_visuals.workflow_node_runs
  WHERE run_id=p_run_id AND node_id=p_node_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  -- Repeat the API's immutable-snapshot checks inside the database boundary.
  -- Direct RPC access cannot turn an arbitrary node into an approval gate or
  -- use full-graph indexes for a partial run.
  IF jsonb_typeof(v_run.snapshot->'nodes') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'WORKFLOW_APPROVAL_SNAPSHOT_INVALID' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_run.snapshot->'nodes') graph_node(value)
    WHERE graph_node.value->>'id'=p_node_id AND graph_node.value->>'kind'='approval'
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_APPROVAL_NODE_KIND_INVALID' USING ERRCODE='22023';
  END IF;
  v_expected_index:=NULL;
  IF v_run.snapshot ? 'runPlan'
    AND jsonb_typeof(v_run.snapshot->'runPlan') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'WORKFLOW_APPROVAL_RUN_PLAN_INVALID' USING ERRCODE='22023';
  END IF;
  IF jsonb_typeof(v_run.snapshot->'runPlan')='object'
    AND (v_run.snapshot->'runPlan' ? 'includedNodeIds') THEN
    IF jsonb_typeof(v_run.snapshot->'runPlan'->'includedNodeIds') IS DISTINCT FROM 'array'
      OR jsonb_array_length(v_run.snapshot->'runPlan'->'includedNodeIds') NOT BETWEEN 1 AND 500
      OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_run.snapshot->'runPlan'->'includedNodeIds') item(value)
        WHERE jsonb_typeof(item.value) IS DISTINCT FROM 'string'
      )
      OR EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(v_run.snapshot->'runPlan'->'includedNodeIds') item(value)
        GROUP BY item.value HAVING count(*)>1
      )
      OR EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(v_run.snapshot->'runPlan'->'includedNodeIds') item(value)
        WHERE NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(v_run.snapshot->'nodes') graph_node(value)
          WHERE graph_node.value->>'id'=item.value
        )
      ) THEN
      RAISE EXCEPTION 'WORKFLOW_APPROVAL_RUN_PLAN_INVALID' USING ERRCODE='22023';
    END IF;
    SELECT (item.ordinality-1)::integer INTO v_expected_index
    FROM jsonb_array_elements_text(v_run.snapshot->'runPlan'->'includedNodeIds')
      WITH ORDINALITY item(value,ordinality)
    WHERE item.value=p_node_id;
  ELSE
    SELECT (item.ordinality-1)::integer INTO v_expected_index
    FROM jsonb_array_elements(v_run.snapshot->'nodes') WITH ORDINALITY item(value,ordinality)
    WHERE item.value->>'id'=p_node_id;
  END IF;
  IF v_expected_index IS NULL OR v_node.node_index<>v_expected_index THEN
    RAISE EXCEPTION 'WORKFLOW_APPROVAL_CHECKPOINT_INVALID' USING ERRCODE='40001';
  END IF;

  -- A lost response may replay only for the same approver and checkpoint.
  IF v_run.status='queued' AND v_node.status='completed'
    AND v_node.output->>'approvalKey'=p_approval_key
    AND v_node.output->>'approvedBy'=p_approver_id::text THEN
    RETURN QUERY SELECT v_run.job_id,v_run.status,true;
    RETURN;
  END IF;
  IF v_run.status<>'awaiting_approval' OR v_node.status<>'awaiting_approval' THEN
    RAISE EXCEPTION 'WORKFLOW_APPROVAL_NOT_PENDING' USING ERRCODE='40001';
  END IF;

  v_key:='workflow-resume:'||p_run_id::text||':'||md5(p_node_id||':'||p_approval_key);
  v_input:=jsonb_build_object('runId',p_run_id,'workflowId',v_run.workflow_id,
    'snapshotHash',v_run.snapshot_hash,'resumeNodeId',p_node_id);
  SELECT * INTO v_enqueue FROM executive_visuals.enqueue_job_v1(
    p_owner_id,v_run.project_id,'workflow.execute',v_input,v_key,p_max_attempts
  );
  IF v_enqueue.job_id IS NULL OR v_enqueue.status IS NULL THEN
    RAISE EXCEPTION 'WORKFLOW_APPROVAL_QUEUE_RECEIPT_INVALID' USING ERRCODE='P0001';
  END IF;

  UPDATE executive_visuals.workflow_node_runs AS approval_node SET status='completed',
    output=p_approval_output||jsonb_build_object('approvalKey',p_approval_key),
    error=NULL,completed_at=clock_timestamp()
  WHERE approval_node.run_id=p_run_id AND approval_node.node_id=p_node_id AND approval_node.status='awaiting_approval';
  IF NOT FOUND THEN RAISE EXCEPTION 'WORKFLOW_APPROVAL_RACE' USING ERRCODE='40001'; END IF;

  UPDATE executive_visuals.workflow_runs AS approval_run SET status='queued',job_id=v_enqueue.job_id,
    error=NULL,updated_at=clock_timestamp(),completed_at=NULL
  WHERE approval_run.id=p_run_id AND approval_run.owner_id=p_owner_id AND approval_run.status='awaiting_approval';
  IF NOT FOUND THEN RAISE EXCEPTION 'WORKFLOW_APPROVAL_RACE' USING ERRCODE='40001'; END IF;

  INSERT INTO executive_visuals.job_events(job_id,owner_id,event_type,event_data)
  VALUES(v_enqueue.job_id,p_owner_id,'workflow.execution.resumed',
    jsonb_build_object('runId',p_run_id,'nodeId',p_node_id,'approvedBy',p_approver_id,
      'approvalKey',p_approval_key,'previousJobId',v_run.job_id));

  RETURN QUERY SELECT v_enqueue.job_id,'queued'::text,v_enqueue.replayed;
END;
$function$;

-- API role can create/read executions; worker role alone can mutate leased state.
REVOKE ALL ON FUNCTION executive_visuals.create_workflow_execution_v1(uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.get_workflow_execution_v1(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.list_workflow_executions_v1(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.resume_workflow_after_approval_v1(uuid,uuid,text,uuid,text,jsonb,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.set_workflow_run_state_v1(uuid,text,uuid,uuid,text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION executive_visuals.set_workflow_node_state_v1(uuid,text,uuid,uuid,text,text,text,integer,jsonb,jsonb,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION executive_visuals.create_workflow_execution_v1(uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb,integer) TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.get_workflow_execution_v1(uuid,uuid) TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.list_workflow_executions_v1(uuid,uuid) TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.resume_workflow_after_approval_v1(uuid,uuid,text,uuid,text,jsonb,integer) TO executive_visuals_api_login;
GRANT EXECUTE ON FUNCTION executive_visuals.set_workflow_run_state_v1(uuid,text,uuid,uuid,text,jsonb) TO executive_visuals_worker_login;
GRANT EXECUTE ON FUNCTION executive_visuals.set_workflow_node_state_v1(uuid,text,uuid,uuid,text,text,text,integer,jsonb,jsonb,jsonb) TO executive_visuals_worker_login;

COMMIT;
