\set ON_ERROR_STOP on
INSERT INTO auth.users(id) VALUES
('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
('cccccccc-cccc-4ccc-8ccc-cccccccccccc');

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
END $$;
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
END $$;


-- Atomic cancellation invalidates the worker lease, skips unfinished nodes,
-- writes one auditable event pair and is replay-safe for the same request ID.
INSERT INTO executive_visuals.jobs(
  id,owner_id,job_type,status,input,lease_owner,lease_token,lease_expires_at
) VALUES (
  '88888888-8888-4888-8888-888888888888',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'workflow.execute','processing',
  '{"runId":"99999999-9999-4999-8999-999999999999"}'::jsonb,
  'worker-c','dddddddd-dddd-4ddd-8ddd-dddddddddddd',clock_timestamp()+interval '10 minutes'
);
INSERT INTO executive_visuals.workflow_runs(id,job_id,owner_id,status)
VALUES (
  '99999999-9999-4999-8999-999999999999',
  '88888888-8888-4888-8888-888888888888',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','running'
);
INSERT INTO executive_visuals.workflow_node_runs(id,run_id,node_id,status,attempt)
VALUES (
  'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  '99999999-9999-4999-8999-999999999999','render-shot-c','running',1
);
SET ROLE service_role;
DO $batch183$
DECLARE ok boolean; denied boolean := false;
BEGIN
  BEGIN
    PERFORM executive_visuals.cancel_workflow_run_v1(
      '99999999-9999-4999-8999-999999999999',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      '18181818-1818-4818-8818-181818181818',
      '{}'::jsonb
    );
  EXCEPTION WHEN insufficient_privilege THEN denied := true;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'non-owner was allowed to cancel a personal workflow'; END IF;

  ok := executive_visuals.cancel_workflow_run_v1(
    '99999999-9999-4999-8999-999999999999',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'ffffffff-ffff-4fff-8fff-ffffffffffff',
    '{"message":"Owner requested stop"}'::jsonb
  );
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'personal workflow cancellation was not accepted'; END IF;

  ok := executive_visuals.cancel_workflow_run_v1(
    '99999999-9999-4999-8999-999999999999',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'ffffffff-ffff-4fff-8fff-ffffffffffff',
    '{"message":"Owner requested stop"}'::jsonb
  );
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'same cancellation request did not replay'; END IF;

  ok := executive_visuals.set_workflow_run_state_v1(
    '88888888-8888-4888-8888-888888888888','worker-c',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    '99999999-9999-4999-8999-999999999999','running',NULL
  );
  IF ok IS DISTINCT FROM false THEN RAISE EXCEPTION 'stale worker lease wrote after cancellation'; END IF;
END $batch183$;
RESET ROLE;

DO $$
DECLARE j executive_visuals.jobs%ROWTYPE; r executive_visuals.workflow_runs%ROWTYPE;
  n executive_visuals.workflow_node_runs%ROWTYPE; events integer;
BEGIN
  SELECT * INTO j FROM executive_visuals.jobs WHERE id='88888888-8888-4888-8888-888888888888';
  SELECT * INTO r FROM executive_visuals.workflow_runs WHERE id='99999999-9999-4999-8999-999999999999';
  SELECT * INTO n FROM executive_visuals.workflow_node_runs WHERE id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  SELECT count(*) INTO events FROM executive_visuals.job_events WHERE job_id=j.id AND event_type IN ('workflow.run.cancelled','job.cancelled');
  IF j.status <> 'cancelled' OR j.lease_token IS NOT NULL OR j.lease_owner IS NOT NULL OR j.completed_at IS NULL THEN
    RAISE EXCEPTION 'cancelled job lease was not invalidated';
  END IF;
  IF r.status <> 'cancelled' OR r.completed_at IS NULL THEN RAISE EXCEPTION 'workflow run was not cancelled'; END IF;
  IF n.status <> 'skipped' OR n.completed_at IS NULL THEN RAISE EXCEPTION 'active workflow node was not stopped'; END IF;
  IF events <> 2 THEN RAISE EXCEPTION 'expected exactly two cancellation events, got %',events; END IF;
END $$;

-- Project editor cancellation is allowed; viewer cancellation is denied.
INSERT INTO executive_visuals.projects(id,owner_id)
VALUES ('12121212-1212-4212-8212-121212121212','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
INSERT INTO executive_visuals.project_members(project_id,member_id,role) VALUES
('12121212-1212-4212-8212-121212121212','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','editor'),
('12121212-1212-4212-8212-121212121212','cccccccc-cccc-4ccc-8ccc-cccccccccccc','viewer');
INSERT INTO executive_visuals.jobs(
  id,owner_id,project_id,job_type,status,input,lease_owner,lease_token,lease_expires_at
) VALUES (
  '13131313-1313-4313-8313-131313131313',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  '12121212-1212-4212-8212-121212121212',
  'workflow.execute','queued',
  '{"runId":"14141414-1414-4414-8414-141414141414"}'::jsonb,
  'worker-d','15151515-1515-4515-8515-151515151515',clock_timestamp()+interval '10 minutes'
);
INSERT INTO executive_visuals.workflow_runs(id,job_id,owner_id,project_id,status)
VALUES (
  '14141414-1414-4414-8414-141414141414',
  '13131313-1313-4313-8313-131313131313',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  '12121212-1212-4212-8212-121212121212','queued'
);
SET ROLE service_role;
DO $batch183$
DECLARE denied boolean := false; ok boolean;
BEGIN
  BEGIN
    PERFORM executive_visuals.cancel_workflow_run_v1(
      '14141414-1414-4414-8414-141414141414',
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      '16161616-1616-4616-8616-161616161616',
      '{}'::jsonb
    );
  EXCEPTION WHEN insufficient_privilege THEN denied := true;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'project viewer was allowed to cancel workflow'; END IF;

  ok := executive_visuals.cancel_workflow_run_v1(
    '14141414-1414-4414-8414-141414141414',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    '17171717-1717-4717-8717-171717171717',
    '{}'::jsonb
  );
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'project editor cancellation was not accepted'; END IF;

  ok := executive_visuals.cancel_workflow_run_v1(
    '14141414-1414-4414-8414-141414141414',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    '17171717-1717-4717-8717-171717171717',
    '{}'::jsonb
  );
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'project editor cancellation replay was not accepted'; END IF;
END $batch183$;
RESET ROLE;


-- Human approval completes its checkpoint and atomically requeues the durable
-- workflow job. The old worker lease must become unusable in the same commit.
INSERT INTO executive_visuals.jobs(
  id,owner_id,project_id,job_type,status,input,lease_owner,lease_token,lease_expires_at,lease_heartbeat_at
) VALUES
(
  '34343434-3434-4434-8434-343434343434',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  '12121212-1212-4212-8212-121212121212',
  'workflow.execute','processing',
  '{"runId":"33333333-3333-4333-8333-333333333333"}'::jsonb,
  'approval-worker','35353535-3535-4535-8535-353535353535',
  clock_timestamp()+interval '10 minutes',clock_timestamp()
),
(
  '37373737-3737-4737-8737-373737373737',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  '12121212-1212-4212-8212-121212121212',
  'workflow.execute','processing',
  '{"runId":"36363636-3636-4636-8636-363636363636"}'::jsonb,
  'approval-worker-2','38383838-3838-4838-8838-383838383838',
  clock_timestamp()+interval '10 minutes',clock_timestamp()
);
INSERT INTO executive_visuals.workflow_runs(id,job_id,owner_id,project_id,status)
VALUES
(
  '33333333-3333-4333-8333-333333333333',
  '34343434-3434-4434-8434-343434343434',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  '12121212-1212-4212-8212-121212121212','awaiting_approval'
),
(
  '36363636-3636-4636-8636-363636363636',
  '37373737-3737-4737-8737-373737373737',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  '12121212-1212-4212-8212-121212121212','awaiting_approval'
);
INSERT INTO executive_visuals.workflow_node_runs(id,run_id,node_id,status,attempt)
VALUES
(
  '39393939-3939-4939-8939-393939393939',
  '33333333-3333-4333-8333-333333333333','human-approval-checkpoint','awaiting_approval',1
),
(
  '41414141-4141-4141-8141-414141414141',
  '36363636-3636-4636-8636-363636363636','human-approval-checkpoint-2','awaiting_approval',1
);
SET ROLE service_role;
DO $batch184$
DECLARE denied boolean := false; ok boolean;
BEGIN
  BEGIN
    PERFORM executive_visuals.approve_workflow_node_v1(
      '33333333-3333-4333-8333-333333333333',
      'human-approval-checkpoint',
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      '42424242-4242-4242-8242-424242424242'
    );
  EXCEPTION WHEN insufficient_privilege THEN denied := true;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'project viewer was allowed to approve workflow'; END IF;

  ok := executive_visuals.approve_workflow_node_v1(
    '33333333-3333-4333-8333-333333333333',
    'human-approval-checkpoint',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    '43434343-4343-4343-8343-434343434343'
  );
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'project editor approval was not accepted'; END IF;

  ok := executive_visuals.approve_workflow_node_v1(
    '33333333-3333-4333-8333-333333333333',
    'human-approval-checkpoint',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    '43434343-4343-4343-8343-434343434343'
  );
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'same approval request did not replay'; END IF;

  BEGIN
    PERFORM executive_visuals.approve_workflow_node_v1(
      '36363636-3636-4636-8636-363636363636',
      'human-approval-checkpoint-2',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      '43434343-4343-4343-8343-434343434343'
    );
    RAISE EXCEPTION 'workflow approval idempotency conflict was not rejected';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  ok := executive_visuals.set_workflow_run_state_v1(
    '34343434-3434-4434-8434-343434343434','approval-worker',
    '35353535-3535-4535-8535-353535353535',
    '33333333-3333-4333-8333-333333333333','running',NULL
  );
  IF ok IS DISTINCT FROM false THEN RAISE EXCEPTION 'approval did not invalidate the previous worker lease'; END IF;
END $batch184$;
RESET ROLE;

DO $batch184$
DECLARE j executive_visuals.jobs%ROWTYPE; r executive_visuals.workflow_runs%ROWTYPE;
  n executive_visuals.workflow_node_runs%ROWTYPE; events integer;
BEGIN
  SELECT * INTO j FROM executive_visuals.jobs WHERE id='34343434-3434-4434-8434-343434343434';
  SELECT * INTO r FROM executive_visuals.workflow_runs WHERE id='33333333-3333-4333-8333-333333333333';
  SELECT * INTO n FROM executive_visuals.workflow_node_runs WHERE id='39393939-3939-4939-8939-393939393939';
  SELECT count(*) INTO events FROM executive_visuals.job_events
    WHERE job_id=j.id AND event_type IN ('workflow.run.approved','job.requeued');
  IF j.status <> 'queued' OR j.lease_token IS NOT NULL OR j.lease_owner IS NOT NULL
    OR j.lease_expires_at IS NOT NULL OR j.lease_heartbeat_at IS NOT NULL OR j.completed_at IS NOT NULL THEN
    RAISE EXCEPTION 'approval did not atomically requeue and clear the old worker lease';
  END IF;
  IF r.status <> 'queued' OR r.completed_at IS NOT NULL OR r.error IS NOT NULL THEN
    RAISE EXCEPTION 'approved workflow run was not made queue-ready';
  END IF;
  IF n.status <> 'completed' OR n.completed_at IS NULL OR n.output->>'approved' <> 'true'
    OR n.output->>'actorId' <> 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' THEN
    RAISE EXCEPTION 'approval node did not record the approval receipt';
  END IF;
  IF events <> 2 THEN RAISE EXCEPTION 'expected exactly two approval/requeue events, got %',events; END IF;
END $batch184$;


-- Personal workflows are approvable only by their owner.
INSERT INTO executive_visuals.jobs(
  id,owner_id,job_type,status,input,lease_owner,lease_token,lease_expires_at
) VALUES (
  '45454545-4545-4545-8545-454545454545',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'workflow.execute','processing',
  '{"runId":"44444444-4444-4444-8444-444444444444"}'::jsonb,
  'personal-approval-worker','47474747-4747-4747-8747-474747474747',
  clock_timestamp()+interval '10 minutes'
);
INSERT INTO executive_visuals.workflow_runs(id,job_id,owner_id,status)
VALUES (
  '44444444-4444-4444-8444-444444444444',
  '45454545-4545-4545-8545-454545454545',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','awaiting_approval'
);
INSERT INTO executive_visuals.workflow_node_runs(id,run_id,node_id,status,attempt)
VALUES (
  '46464646-4646-4646-8646-464646464646',
  '44444444-4444-4444-8444-444444444444','personal-approval-checkpoint','awaiting_approval',0
);
SET ROLE service_role;
DO $batch184$
DECLARE ok boolean;
BEGIN
  ok := executive_visuals.approve_workflow_node_v1(
    '44444444-4444-4444-8444-444444444444',
    'personal-approval-checkpoint',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '48484848-4848-4848-8848-484848484848'
  );
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'personal workflow owner approval was not accepted'; END IF;
END $batch184$;
RESET ROLE;
DO $batch184$
DECLARE j executive_visuals.jobs%ROWTYPE; r executive_visuals.workflow_runs%ROWTYPE;
  n executive_visuals.workflow_node_runs%ROWTYPE;
BEGIN
  SELECT * INTO j FROM executive_visuals.jobs WHERE id='45454545-4545-4545-8545-454545454545';
  SELECT * INTO r FROM executive_visuals.workflow_runs WHERE id='44444444-4444-4444-8444-444444444444';
  SELECT * INTO n FROM executive_visuals.workflow_node_runs WHERE id='46464646-4646-4646-8646-464646464646';
  IF j.status <> 'queued' OR j.lease_token IS NOT NULL OR r.status <> 'queued'
    OR n.status <> 'completed' OR n.output->>'approved' <> 'true' THEN
    RAISE EXCEPTION 'personal workflow owner approval did not atomically resume the run';
  END IF;
END $batch184$;

\echo 'Lease-fenced workflow PostgreSQL integration checks passed.'
