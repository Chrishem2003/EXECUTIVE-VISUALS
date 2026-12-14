\set ON_ERROR_STOP on
INSERT INTO auth.users(id) VALUES
('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
('cccccccc-cccc-4ccc-8ccc-cccccccccccc');

INSERT INTO executive_visuals.workflows(
  id,owner_id,project_id,name,revision,graph,graph_hash
) VALUES (
  '11111111-1111-4111-8111-111111111111',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',NULL,'Personal workflow',1,
  '{"nodes":[{"id":"render-1"}],"edges":[]}'::jsonb,repeat('a',64)
);

SET ROLE service_role;
DO $enqueue$
DECLARE first_result record; replay_result record; denied boolean := false; conflict boolean := false;
BEGIN
  SELECT * INTO first_result FROM executive_visuals.create_workflow_run_v1(
    '22222222-2222-4222-8222-222222222222',
    '33333333-3333-4333-8333-333333333333',
    '11111111-1111-4111-8111-111111111111',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',NULL,1,repeat('b',64),
    '{"nodes":[{"id":"render-1"}],"runPlan":{"executionOrder":["render-1"]}}'::jsonb,
    '[{"nodeId":"render-1","status":"pending"},{"nodeId":"not-selected","status":"skipped","output":{"reason":"not selected"}}]'::jsonb
  );
  IF first_result.status <> 'queued' OR first_result.replayed THEN
    RAISE EXCEPTION 'workflow enqueue did not create a new queued run';
  END IF;

  SELECT * INTO replay_result FROM executive_visuals.create_workflow_run_v1(
    '22222222-2222-4222-8222-222222222222',
    '33333333-3333-4333-8333-333333333333',
    '11111111-1111-4111-8111-111111111111',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',NULL,1,repeat('b',64),
    '{"nodes":[{"id":"render-1"}],"runPlan":{"executionOrder":["render-1"]}}'::jsonb,
    '[{"nodeId":"render-1","status":"pending"},{"nodeId":"not-selected","status":"skipped","output":{"reason":"not selected"}}]'::jsonb
  );
  IF replay_result.replayed IS DISTINCT FROM true THEN RAISE EXCEPTION 'workflow enqueue replay was not idempotent'; END IF;

  BEGIN
    PERFORM * FROM executive_visuals.create_workflow_run_v1(
      '22222222-2222-4222-8222-222222222222',
      '33333333-3333-4333-8333-333333333333',
      '11111111-1111-4111-8111-111111111111',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',NULL,1,repeat('c',64),
      '{"nodes":[]}'::jsonb,
      '[{"nodeId":"render-1","status":"pending"}]'::jsonb
    );
  EXCEPTION WHEN unique_violation THEN conflict := true;
  END;
  IF NOT conflict THEN RAISE EXCEPTION 'workflow enqueue idempotency conflict was not rejected'; END IF;

  BEGIN
    PERFORM * FROM executive_visuals.create_workflow_run_v1(
      '44444444-4444-4444-8444-444444444444',
      '55555555-5555-4555-8555-555555555555',
      '11111111-1111-4111-8111-111111111111',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',NULL,1,repeat('d',64),
      '{"nodes":[]}'::jsonb,
      '[{"nodeId":"render-1","status":"pending"}]'::jsonb
    );
  EXCEPTION WHEN insufficient_privilege THEN denied := true;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'non-owner personal workflow enqueue was allowed'; END IF;

  IF executive_visuals.workflow_run_enqueue_readiness_v1() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'workflow enqueue readiness returned false';
  END IF;
END
$enqueue$;

DO $enqueue_assert$
DECLARE jobs_count integer; runs_count integer; nodes_count integer; events_count integer;
BEGIN
  SELECT count(*) INTO jobs_count FROM executive_visuals.jobs WHERE id='33333333-3333-4333-8333-333333333333';
  SELECT count(*) INTO runs_count FROM executive_visuals.workflow_runs WHERE id='22222222-2222-4222-8222-222222222222';
  SELECT count(*) INTO nodes_count FROM executive_visuals.workflow_node_runs WHERE run_id='22222222-2222-4222-8222-222222222222';
  SELECT count(*) INTO events_count FROM executive_visuals.job_events WHERE job_id='33333333-3333-4333-8333-333333333333';
  IF jobs_count <> 1 OR runs_count <> 1 OR nodes_count <> 2 OR events_count <> 1 THEN
    RAISE EXCEPTION 'workflow enqueue was not atomic: jobs %, runs %, nodes %, events %',jobs_count,runs_count,nodes_count,events_count;
  END IF;
  IF has_function_privilege('anon','executive_visuals.create_workflow_run_v1(uuid,uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'anon unexpectedly has workflow enqueue permission';
  END IF;
END
$enqueue_assert$;

INSERT INTO executive_visuals.assets(id,owner_id,project_id,sha256,deleted_at)
VALUES (
  '66666666-6666-4666-8666-666666666666',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',NULL,repeat('e',64),NULL
);

DO $evidence$
DECLARE created record; replayed record; reviewed record; events_count integer; conflict boolean := false;
BEGIN
  SELECT * INTO created FROM executive_visuals.create_evidence_record_v1(
    '77777777-7777-4777-8777-777777777777',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',NULL,
    '66666666-6666-4666-8666-666666666666',repeat('e',64),
    'asset','66666666-6666-4666-8666-666666666666',
    'source_integrity','The source asset hash was verified before use.',
    'sha256','internal:asset-verification',now(),'Initial evidence submission'
  );
  IF created.status <> 'submitted' OR created.owner_id <> 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' THEN
    RAISE EXCEPTION 'evidence record was not created with expected ownership';
  END IF;

  SELECT * INTO replayed FROM executive_visuals.create_evidence_record_v1(
    '77777777-7777-4777-8777-777777777777',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',NULL,
    '66666666-6666-4666-8666-666666666666',repeat('e',64),
    'asset','66666666-6666-4666-8666-666666666666',
    'source_integrity','The source asset hash was verified before use.',
    'sha256','internal:asset-verification',created.observed_at,'Initial evidence submission'
  );
  IF replayed.id IS DISTINCT FROM created.id THEN RAISE EXCEPTION 'evidence replay did not return the original record'; END IF;

  BEGIN
    PERFORM * FROM executive_visuals.create_evidence_record_v1(
      '77777777-7777-4777-8777-777777777777',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',NULL,
      '66666666-6666-4666-8666-666666666666',repeat('e',64),
      'asset','66666666-6666-4666-8666-666666666666',
      'source_integrity','Conflicting evidence claim for the same ID.',
      'sha256','internal:asset-verification',created.observed_at,'Initial evidence submission'
    );
  EXCEPTION WHEN unique_violation THEN conflict := true;
  END;
  IF NOT conflict THEN RAISE EXCEPTION 'evidence idempotency conflict was not rejected'; END IF;

  SELECT * INTO reviewed FROM executive_visuals.review_evidence_record_v1(
    '77777777-7777-4777-8777-777777777777',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'verified','Source checksum and ownership were independently checked.'
  );
  IF reviewed.status <> 'verified' OR reviewed.reviewed_by <> 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' THEN
    RAISE EXCEPTION 'evidence review did not persist reviewer decision';
  END IF;

  SELECT count(*) INTO events_count FROM executive_visuals.evidence_record_events
  WHERE evidence_id='77777777-7777-4777-8777-777777777777';
  IF events_count <> 2 THEN RAISE EXCEPTION 'expected exactly two evidence events, got %',events_count; END IF;
  IF executive_visuals.evidence_ledger_readiness_v1() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'evidence ledger readiness returned false';
  END IF;
END
$evidence$;

RESET ROLE;
\echo 'Durable workflow enqueue and evidence ledger PostgreSQL integration checks passed.'
