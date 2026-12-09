\set ON_ERROR_STOP on
INSERT INTO auth.users(id) VALUES
('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

-- Happy path: run and node state transitions are lease-fenced and terminal
-- queue completion commits with the workflow run.
INSERT INTO executive_visuals.jobs(
  id,owner_id,job_type,status,input,lease_owner,lease_token,lease_expires_at
) VALUES (
  '11111111-1111-4111-8111-111111111111',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'workflow.execute','processing',
  '{"runId":"22222222-2222-4222-8222-222222222222"}'::jsonb,
  'worker-a','33333333-3333-4333-8333-333333333333',clock_timestamp()+interval '10 minutes'
);
INSERT INTO executive_visuals.workflow_runs(id,job_id,owner_id,status)
VALUES (
  '22222222-2222-4222-8222-222222222222',
  '11111111-1111-4111-8111-111111111111',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','queued'
);
INSERT INTO executive_visuals.workflow_node_runs(id,run_id,node_id,status)
VALUES (
  '44444444-4444-4444-8444-444444444444',
  '22222222-2222-4222-8222-222222222222','render-shot-1','pending'
);

SET ROLE service_role;
DO $$
DECLARE ok boolean;
BEGIN
  ok := executive_visuals.set_workflow_run_state_v1(
    '11111111-1111-4111-8111-111111111111','worker-a',
    '33333333-3333-4333-8333-333333333333',
    '22222222-2222-4222-8222-222222222222','running',NULL
  );
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'workflow run start was not accepted'; END IF;

  ok := executive_visuals.set_workflow_node_state_v1(
    '11111111-1111-4111-8111-111111111111','worker-a',
    '33333333-3333-4333-8333-333333333333',
    '22222222-2222-4222-8222-222222222222','render-shot-1',
    'pending','running',1,'{"prompt":"fixture"}'::jsonb,NULL,NULL
  );
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'workflow node start was not accepted'; END IF;

  ok := executive_visuals.set_workflow_node_state_v1(
    '11111111-1111-4111-8111-111111111111','worker-a',
    '33333333-3333-4333-8333-333333333333',
    '22222222-2222-4222-8222-222222222222','render-shot-1',
    'running','completed',1,NULL,'{"assetId":"asset-fixture"}'::jsonb,NULL
  );
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'workflow node completion was not accepted'; END IF;

  -- Compare-and-set rejects a stale expected state without mutating the row.
  ok := executive_visuals.set_workflow_node_state_v1(
    '11111111-1111-4111-8111-111111111111','worker-a',
    '33333333-3333-4333-8333-333333333333',
    '22222222-2222-4222-8222-222222222222','render-shot-1',
    'pending','running',2,NULL,NULL,NULL
  );
  IF ok IS DISTINCT FROM false THEN RAISE EXCEPTION 'stale node state was not rejected'; END IF;

  ok := executive_visuals.set_workflow_run_state_v1(
    '11111111-1111-4111-8111-111111111111','worker-a',
    '33333333-3333-4333-8333-333333333333',
    '22222222-2222-4222-8222-222222222222','completed',NULL
  );
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'workflow run completion was not accepted'; END IF;

  -- Terminal runs reject any late node write, even with the old lease token.
  ok := executive_visuals.set_workflow_node_state_v1(
    '11111111-1111-4111-8111-111111111111','worker-a',
    '33333333-3333-4333-8333-333333333333',
    '22222222-2222-4222-8222-222222222222','render-shot-1',
    'completed','completed',1,NULL,'{"late":true}'::jsonb,NULL
  );
  IF ok IS DISTINCT FROM false THEN RAISE EXCEPTION 'late node write was not rejected'; END IF;
END $$;
RESET ROLE;

DO $$
DECLARE
  j executive_visuals.jobs%ROWTYPE;
  r executive_visuals.workflow_runs%ROWTYPE;
  n executive_visuals.workflow_node_runs%ROWTYPE;
  event_count integer;
BEGIN
  SELECT * INTO j FROM executive_visuals.jobs WHERE id='11111111-1111-4111-8111-111111111111';
  SELECT * INTO r FROM executive_visuals.workflow_runs WHERE id='22222222-2222-4222-8222-222222222222';
  SELECT * INTO n FROM executive_visuals.workflow_node_runs WHERE id='44444444-4444-4444-8444-444444444444';
  SELECT count(*) INTO event_count FROM executive_visuals.job_events WHERE job_id=j.id;
  IF j.status <> 'succeeded' OR j.progress <> 100 OR j.lease_token IS NOT NULL
    OR j.lease_owner IS NOT NULL OR j.completed_at IS NULL THEN
    RAISE EXCEPTION 'terminal queue job was not finalized atomically: %', row_to_json(j);
  END IF;
  IF r.status <> 'completed' OR r.completed_at IS NULL THEN
    RAISE EXCEPTION 'workflow run was not finalized';
  END IF;
  IF n.status <> 'completed' OR n.attempt <> 1 OR n.output->>'assetId' <> 'asset-fixture' THEN
    RAISE EXCEPTION 'workflow node output was not persisted';
  END IF;
  IF event_count <> 5 THEN RAISE EXCEPTION 'expected 5 atomic job events, got %',event_count; END IF;
END $$;


-- A live worker may extend only its own current lease. The same function
-- rejects a wrong worker, a wrong token, and an already expired lease.
INSERT INTO executive_visuals.jobs(
  id,owner_id,job_type,status,input,lease_owner,lease_token,lease_expires_at
) VALUES (
  '88888888-8888-4888-8888-888888888888',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'workflow.execute','processing',
  '{"runId":"99999999-9999-4999-8999-999999999999"}'::jsonb,
  'heartbeat-worker','aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',clock_timestamp()+interval '30 seconds'
);
SET ROLE service_role;
DO $
DECLARE
  ok boolean;
  before_expiry timestamptz;
  after_expiry timestamptz;
  heartbeat_at timestamptz;
BEGIN
  SELECT lease_expires_at INTO before_expiry FROM executive_visuals.jobs
  WHERE id='88888888-8888-4888-8888-888888888888';
  ok := executive_visuals.heartbeat_workflow_lease_v1(
    '88888888-8888-4888-8888-888888888888','heartbeat-worker',
    'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    '99999999-9999-4999-8999-999999999999',180
  );
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'current lease heartbeat was rejected'; END IF;
  SELECT lease_expires_at,lease_heartbeat_at INTO after_expiry,heartbeat_at
  FROM executive_visuals.jobs WHERE id='88888888-8888-4888-8888-888888888888';
  IF after_expiry <= before_expiry OR heartbeat_at IS NULL THEN
    RAISE EXCEPTION 'lease expiry/heartbeat timestamp was not extended';
  END IF;
  ok := executive_visuals.heartbeat_workflow_lease_v1(
    '88888888-8888-4888-8888-888888888888','wrong-worker',
    'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    '99999999-9999-4999-8999-999999999999',180
  );
  IF ok IS DISTINCT FROM false THEN RAISE EXCEPTION 'wrong worker heartbeat was accepted'; END IF;
  ok := executive_visuals.heartbeat_workflow_lease_v1(
    '88888888-8888-4888-8888-888888888888','heartbeat-worker',
    'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    '99999999-9999-4999-8999-999999999999',180
  );
  IF ok IS DISTINCT FROM false THEN RAISE EXCEPTION 'wrong token heartbeat was accepted'; END IF;
END $;
RESET ROLE;

-- Expired lease and wrong worker must not change a workflow run.
INSERT INTO executive_visuals.jobs(
  id,owner_id,job_type,status,input,lease_owner,lease_token,lease_expires_at
) VALUES (
  '55555555-5555-4555-8555-555555555555',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'workflow.execute','processing',
  '{"runId":"66666666-6666-4666-8666-666666666666"}'::jsonb,
  'worker-b','77777777-7777-4777-8777-777777777777',clock_timestamp()-interval '1 second'
);
INSERT INTO executive_visuals.workflow_runs(id,job_id,owner_id,status)
VALUES (
  '66666666-6666-4666-8666-666666666666',
  '55555555-5555-4555-8555-555555555555',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','queued'
);
SET ROLE service_role;
DO $$
DECLARE ok boolean;
BEGIN
  ok := executive_visuals.set_workflow_run_state_v1(
    '55555555-5555-4555-8555-555555555555','worker-b',
    '77777777-7777-4777-8777-777777777777',
    '66666666-6666-4666-8666-666666666666','running',NULL
  );
  IF ok IS DISTINCT FROM false THEN RAISE EXCEPTION 'expired lease was accepted'; END IF;

  ok := executive_visuals.set_workflow_run_state_v1(
    '55555555-5555-4555-8555-555555555555','wrong-worker',
    '77777777-7777-4777-8777-777777777777',
    '66666666-6666-4666-8666-666666666666','running',NULL
  );
  IF ok IS DISTINCT FROM false THEN RAISE EXCEPTION 'wrong worker was accepted'; END IF;

  ok := executive_visuals.heartbeat_workflow_lease_v1(
    '55555555-5555-4555-8555-555555555555','worker-b',
    '77777777-7777-4777-8777-777777777777',
    '66666666-6666-4666-8666-666666666666',180
  );
  IF ok IS DISTINCT FROM false THEN RAISE EXCEPTION 'expired lease heartbeat was accepted'; END IF;
END $;
RESET ROLE;

DO $$
BEGIN
  IF has_function_privilege('anon','executive_visuals.set_workflow_run_state_v1(uuid,text,uuid,uuid,text,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'anon unexpectedly has workflow run RPC permission';
  END IF;
  IF has_function_privilege('authenticated','executive_visuals.set_workflow_node_state_v1(uuid,text,uuid,uuid,text,text,text,integer,jsonb,jsonb,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'authenticated unexpectedly has workflow node RPC permission';
  END IF;
  IF NOT has_function_privilege('service_role','executive_visuals.set_workflow_run_state_v1(uuid,text,uuid,uuid,text,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'service_role is missing workflow run RPC permission';
  END IF;
  IF has_function_privilege('anon','executive_visuals.heartbeat_workflow_lease_v1(uuid,text,uuid,uuid,integer)','EXECUTE')
    OR has_function_privilege('authenticated','executive_visuals.heartbeat_workflow_lease_v1(uuid,text,uuid,uuid,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'untrusted role unexpectedly has workflow heartbeat RPC permission';
  END IF;
  IF NOT has_function_privilege('service_role','executive_visuals.heartbeat_workflow_lease_v1(uuid,text,uuid,uuid,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'service_role is missing workflow heartbeat RPC permission';
  END IF;
END $$;

\echo 'Lease-fenced workflow PostgreSQL integration checks passed.'
