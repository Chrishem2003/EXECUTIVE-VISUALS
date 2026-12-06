\set ON_ERROR_STOP on

SELECT executive_visuals.grant_generation_credits_v1(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',10000,'workflow-ci-credit-seed',
  '{"source":"disposable-postgres-integration"}'::jsonb
);
SELECT executive_visuals.configure_video_budget_policy_v1(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'runway','model-router','USD',100,10,100,true
) AS workflow_policy_id \gset
SELECT executive_visuals.issue_workflow_provider_budget_approval_v1(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc','runway','model-router','prompt',
  repeat('c',64),'USD',2.5,'workflow-ci-provider-approval',300
) AS workflow_approval_id \gset
SELECT clock_timestamp()+interval '1 hour' AS workflow_quote_expires_at \gset

-- The API can resolve only an exact, unconsumed, unexpired approval that
-- covers the current estimate and remains within its enabled provider policy.
SET ROLE executive_visuals_api_login;
SELECT coalesce(bool_or(approval_id=:'workflow_approval_id'::uuid
  AND approved_max_amount=2.5 AND expires_at>statement_timestamp()),false) AS approval_lookup_valid
FROM executive_visuals.resolve_workflow_provider_budget_approval_v1(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'runway','model-router','prompt',repeat('c',64),'USD',1.5
) \gset
\if :approval_lookup_valid
\else
  \echo 'Exact provider budget approval could not be resolved for its current quote'
  \quit 1
\endif
SELECT count(*)=0 AS approval_lookup_rejects_wrong_request
FROM executive_visuals.resolve_workflow_provider_budget_approval_v1(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'runway','model-router','prompt',repeat('d',64),'USD',1.5
) \gset
\if :approval_lookup_rejects_wrong_request
\else
  \echo 'Provider approval resolver accepted a different request hash'
  \quit 1
\endif
RESET ROLE;

SET ROLE executive_visuals_api_login;
SELECT * FROM executive_visuals.create_workflow_execution_financial_v1(
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  3,repeat('a',64),
  '{"nodes":[{"id":"prompt","kind":"prompt"},{"id":"approval","kind":"approval"}],"edges":[],"runPlan":{"executionOrder":["prompt","approval"]}}'::jsonb,
  '[{"nodeId":"prompt"},{"nodeId":"approval"}]'::jsonb,
  jsonb_build_object('quoteHash',repeat('f',64),'snapshotHash',repeat('a',64),
    'currency','USD','reservedCredits',1000,'expiresAt',:'workflow_quote_expires_at'::timestamptz),
  jsonb_build_array(jsonb_build_object('nodeId','prompt','provider','runway','model','model-router',
    'currency','USD','requestHash',repeat('c',64),'approvalId',:'workflow_approval_id'::uuid,
    'reservedAmount',1.5)),
  3
) \gset
RESET ROLE;

DO $financial_immutability$
DECLARE v_blocked boolean;
BEGIN
  v_blocked:=false;
  BEGIN
    UPDATE executive_visuals.workflow_financial_quotes
      SET quote_hash=repeat('0',64)
      WHERE run_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  EXCEPTION WHEN SQLSTATE '23514' THEN v_blocked:=true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Workflow quote snapshot mutation was not blocked'; END IF;

  v_blocked:=false;
  BEGIN
    UPDATE executive_visuals.workflow_provider_budget_approvals
      SET approval_note='tampered'
      WHERE id=(SELECT id FROM executive_visuals.workflow_provider_budget_approvals
        WHERE owner_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
          AND project_id='cccccccc-cccc-4ccc-8ccc-cccccccccccc'
          AND provider='runway' AND model='model-router' AND node_id='prompt');
  EXCEPTION WHEN SQLSTATE '23514' THEN v_blocked:=true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Provider budget approval mutation was not blocked'; END IF;

  v_blocked:=false;
  BEGIN
    UPDATE executive_visuals.workflow_provider_budget_reservations
      SET reserved_amount=2.0
      WHERE run_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd' AND node_id='prompt';
  EXCEPTION WHEN SQLSTATE '23514' THEN v_blocked:=true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Provider reservation mutation was not blocked'; END IF;
END;
$financial_immutability$;


SELECT job_id AS workflow_job_id FROM executive_visuals.workflow_runs
WHERE id='dddddddd-dddd-4ddd-8ddd-dddddddddddd' \gset

UPDATE executive_visuals.jobs SET status='processing',lease_owner='workflow-ci',
  lease_token='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  lease_expires_at=clock_timestamp()+interval '5 minutes',lease_heartbeat_at=clock_timestamp()
WHERE id=:'workflow_job_id'::uuid AND status='queued';
SELECT (status='processing') AS lease_ready FROM executive_visuals.jobs WHERE id=:'workflow_job_id'::uuid \gset
\if :lease_ready
\else
  \echo 'Workflow queue job did not enter processing state'
  \quit 1
\endif

SET ROLE executive_visuals_worker_login;

SELECT executive_visuals.set_workflow_run_state_v1(:'workflow_job_id'::uuid,'workflow-ci',
  'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','dddddddd-dddd-4ddd-8ddd-dddddddddddd','running',NULL) AS changed \gset
\if :changed
\else
  \echo 'Run start rejected for current lease'
  \quit 1
\endif
SELECT executive_visuals.set_workflow_node_state_v1(:'workflow_job_id'::uuid,'workflow-ci',
  'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  'prompt','pending','running',1,'{"prompt":"hello"}'::jsonb,NULL,NULL) AS changed \gset
\if :changed
\else
  \echo 'Node start rejected for current lease'
  \quit 1
\endif
SELECT executive_visuals.set_workflow_node_state_v1(:'workflow_job_id'::uuid,'workflow-ci',
  'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  'prompt','running','completed',1,NULL,'{"text":"hello"}'::jsonb,NULL) AS changed \gset
\if :changed
\else
  \echo 'Node completion rejected for current lease'
  \quit 1
\endif
SELECT executive_visuals.set_workflow_node_state_v1(:'workflow_job_id'::uuid,'workflow-ci',
  'ffffffff-ffff-4fff-8fff-ffffffffffff','dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  'approval','pending','running',1,NULL,NULL,NULL) AS changed \gset
\if :changed
  \echo 'Stale lease token was incorrectly accepted'
  \quit 1
\endif
SELECT executive_visuals.set_workflow_node_state_v1(:'workflow_job_id'::uuid,'workflow-ci',
  'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  'approval','pending','awaiting_approval',0,NULL,NULL,NULL) AS changed \gset
\if :changed
\else
  \echo 'Approval checkpoint was not persisted'
  \quit 1
\endif
SELECT executive_visuals.set_workflow_run_state_v1(:'workflow_job_id'::uuid,'workflow-ci',
  'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','dddddddd-dddd-4ddd-8ddd-dddddddddddd','awaiting_approval',NULL) AS changed \gset
\if :changed
\else
  \echo 'Approval wait transition rejected'
  \quit 1
\endif
RESET ROLE;

SET ROLE executive_visuals_api_login;
SELECT (
  (executive_visuals.get_workflow_execution_v1(
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  )->'run'->>'status')='awaiting_approval'
  AND jsonb_array_length(executive_visuals.get_workflow_execution_v1(
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  )->'nodes')=2
  AND executive_visuals.get_workflow_execution_v1('dddddddd-dddd-4ddd-8ddd-dddddddddddd','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')->'nodes'->0->>'nodeIndex'='0'
  AND executive_visuals.get_workflow_execution_v1('dddddddd-dddd-4ddd-8ddd-dddddddddddd','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')->'nodes'->1->>'nodeIndex'='1'
  AND jsonb_array_length(executive_visuals.list_workflow_executions_v1(
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  ))=1
) AS read_valid \gset
\if :read_valid
\else
  \echo 'Owner-scoped workflow read did not return persisted checkpoints'
  \quit 1
\endif

SET ROLE executive_visuals_api_login;
SELECT * FROM executive_visuals.create_workflow_execution_financial_v1(
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  3,repeat('a',64),
  '{"nodes":[{"id":"prompt","kind":"prompt"},{"id":"approval","kind":"approval"}],"edges":[],"runPlan":{"executionOrder":["prompt","approval"]}}'::jsonb,
  '[{"nodeId":"prompt"},{"nodeId":"approval"}]'::jsonb,
  jsonb_build_object('quoteHash',repeat('f',64),'snapshotHash',repeat('a',64),
    'currency','USD','reservedCredits',1000,'expiresAt',:'workflow_quote_expires_at'::timestamptz),
  jsonb_build_array(jsonb_build_object('nodeId','prompt','provider','runway','model','model-router',
    'currency','USD','requestHash',repeat('c',64),'approvalId',:'workflow_approval_id'::uuid,
    'reservedAmount',1.5)),
  3
) \gset
RESET ROLE;
\if :replayed
\else
  \echo 'Workflow execution replay was not idempotent'
  \quit 1
\endif
SELECT * FROM executive_visuals.resume_workflow_after_approval_v1(
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'approval','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','approve-request-001',
  '{"approved":true,"approvedBy":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","approvedAt":"2026-11-30T20:00:00Z"}'::jsonb,3
) \gset
\if :replayed
  \echo 'First approval resume unexpectedly replayed'
  \quit 1
\endif
\set resume_job_id :job_id
SELECT * FROM executive_visuals.resume_workflow_after_approval_v1(
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'approval','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','approve-request-001',
  '{"approved":true,"approvedBy":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","approvedAt":"2026-11-30T20:00:00Z"}'::jsonb,3
) \gset
\if :replayed
\else
  \echo 'Approval resume replay was not idempotent'
  \quit 1
\endif
SELECT (:'resume_job_id'::uuid=:'job_id'::uuid) AS replay_same \gset
\if :replay_same
\else
  \echo 'Approval resume replay returned a different queue job'
  \quit 1
\endif
RESET ROLE;

SELECT (
  r.status='queued' AND r.job_id=:'resume_job_id'::uuid
  AND n.status='completed' AND n.output->>'approvalKey'='approve-request-001'
) AS resume_persisted
FROM executive_visuals.workflow_runs r
JOIN executive_visuals.workflow_node_runs n ON n.run_id=r.id AND n.node_id='approval'
WHERE r.id='dddddddd-dddd-4ddd-8ddd-dddddddddddd' \gset
\if :resume_persisted
\else
  \echo 'Approval resume did not atomically persist the new job and approved checkpoint'
  \quit 1
\endif
SELECT (status='blocked' AND lease_token IS NULL) AS previous_job_released FROM executive_visuals.jobs WHERE id=:'workflow_job_id'::uuid \gset
\if :previous_job_released
\else
  \echo 'Approval wait did not atomically block and release the previous queue lease'
  \quit 1
\endif
SELECT (status='queued' AND lease_token IS NULL) AS job_finalized FROM executive_visuals.jobs WHERE id=:'resume_job_id'::uuid \gset
\if :job_finalized
\else
  \echo 'Approval wait did not atomically block and release the queue lease'
  \quit 1
\endif

-- Financial settlement is lease-fenced and idempotent after approval resumes the run.
UPDATE executive_visuals.jobs SET status='processing',lease_owner='workflow-financial-ci',
  lease_token='66666666-6666-4666-8666-666666666666',
  lease_expires_at=clock_timestamp()+interval '5 minutes',lease_heartbeat_at=clock_timestamp()
WHERE id=:'resume_job_id'::uuid AND status='queued';
SET ROLE executive_visuals_worker_login;
SELECT (context->>'quoteHash'=repeat('f',64)
  AND jsonb_array_length(context->'providerBudgetReservations')=1
  AND context->>'state'='reserved'
  AND context->>'jobId'<>context->>'admissionJobId') AS financial_context_ready
FROM (SELECT executive_visuals.get_workflow_financial_settlement_context_v1(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','workflow-financial-ci',
  '66666666-6666-4666-8666-666666666666','dddddddd-dddd-4ddd-8ddd-dddddddddddd') AS context) c \gset
\if :financial_context_ready
\else
  \echo 'Worker financial settlement context was not scoped or lease-fenced'
  \quit 1
\endif
SELECT executive_visuals.set_workflow_run_state_v1(:'resume_job_id'::uuid,'workflow-financial-ci',
  '66666666-6666-4666-8666-666666666666','dddddddd-dddd-4ddd-8ddd-dddddddddddd','running',NULL) AS changed \gset settlement_start_
\if :settlement_start_changed
\else
  \echo 'Financial settlement fixture could not start the resumed workflow'
  \quit 1
\endif
SELECT executive_visuals.set_workflow_node_state_v1(:'resume_job_id'::uuid,'workflow-financial-ci',
  '66666666-6666-4666-8666-666666666666','dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  'prompt','pending','running',1,NULL,NULL,NULL) AS changed \gset settlement_node_start_
\if :settlement_node_start_changed
\else
  \echo 'Financial settlement fixture could not start the provider node'
  \quit 1
\endif
SELECT executive_visuals.set_workflow_node_state_v1(:'resume_job_id'::uuid,'workflow-financial-ci',
  '66666666-6666-4666-8666-666666666666','dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  'prompt','running','completed',1,NULL,'{"providerTaskId":"task-001"}'::jsonb,NULL) AS changed \gset settlement_node_finish_
\if :settlement_node_finish_changed
\else
  \echo 'Financial settlement fixture could not complete the provider node'
  \quit 1
\endif
SELECT * FROM executive_visuals.finalize_workflow_execution_financials_v1(
  :'resume_job_id'::uuid,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','workflow-financial-ci',
  '66666666-6666-4666-8666-666666666666','dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  'completed',600,
  '[{"nodeId":"prompt","provider":"runway","model":"model-router","currency":"USD","actualAmount":1.0,"evidenceType":"provider_task_receipt","evidenceReference":"ci://provider-receipt","evidenceId":"provider-receipt-001","providerTaskId":"task-001"}]'::jsonb,
  '{"render":"ok"}'::jsonb,NULL
) \gset settlement_
\if :settlement_finalized
\else
  \echo 'Workflow financial settlement did not finalize under its lease'
  \quit 1
\endif
SELECT * FROM executive_visuals.finalize_workflow_execution_financials_v1(
  :'resume_job_id'::uuid,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','workflow-financial-ci',
  '66666666-6666-4666-8666-666666666666','dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  'completed',600,
  '[{"nodeId":"prompt","provider":"runway","model":"model-router","currency":"USD","actualAmount":1.0,"evidenceType":"provider_task_receipt","evidenceReference":"ci://provider-receipt","evidenceId":"provider-receipt-001","providerTaskId":"task-001"}]'::jsonb,
  '{"render":"ok"}'::jsonb,NULL
) \gset settlement_replay_
\if :settlement_replay_replayed
\else
  \echo 'Workflow financial settlement replay was not idempotent'
  \quit 1
\endif
RESET ROLE;
SELECT (
  r.status='completed' AND j.status='succeeded' AND j.lease_token IS NULL
  AND q.state='settled' AND q.actual_credits=600 AND q.provider_cost_total=1.0
  AND c.state='settled' AND c.actual_credits=600
  AND p.reserved_amount=0 AND p.spent_amount=1.0
  AND (SELECT count(*) FROM executive_visuals.workflow_provider_cost_ledger l WHERE l.run_id=r.id)=1
  AND (SELECT count(*) FROM executive_visuals.billing_credit_ledger l WHERE l.idempotency_key='workflow-credit-finalize:'||c.id::text)=1
) AS financial_settlement_persisted
FROM executive_visuals.workflow_runs r
JOIN executive_visuals.jobs j ON j.id=r.job_id
JOIN executive_visuals.workflow_financial_quotes q ON q.run_id=r.id
JOIN executive_visuals.billing_credit_reservations c ON c.job_id=q.job_id
JOIN executive_visuals.video_generation_budget_policies p ON p.owner_id=q.owner_id AND p.project_id=q.project_id AND p.provider='runway' AND p.model='model-router'
WHERE r.id='dddddddd-dddd-4ddd-8ddd-dddddddddddd' \gset
\if :financial_settlement_persisted
\else
  \echo 'Workflow financial settlement did not reconcile provider spend, customer credits and terminal state'
  \quit 1
\endif

-- Queued cancellation finalizes the run, queue job and pending checkpoints atomically.
SELECT * FROM executive_visuals.create_workflow_execution_v1(
 '11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222',
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc',
 1,repeat('1',64),
 '{"nodes":[{"id":"queued-node","kind":"prompt"},{"id":"queued-approval","kind":"approval"}],"edges":[]}'::jsonb,
 '[{"nodeId":"queued-node"},{"nodeId":"queued-approval"}]'::jsonb,3
) \gset queued_
SET ROLE executive_visuals_api_login;
SELECT status AS status,cancellation_requested AS requested,replayed AS replayed,reason AS reason
FROM executive_visuals.cancel_workflow_execution_v1(
 :'queued_run_id'::uuid,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 'cccccccc-cccc-4ccc-8ccc-cccccccccccc','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cancel-queued-001'
) \gset queued_cancel_
SELECT (:'queued_cancel_status'='cancelled' AND :'queued_cancel_requested'='f'
  AND :'queued_cancel_reason'='cancelled_before_execution') AS queued_cancel_ok \gset
\if :queued_cancel_ok
\else
  \echo 'Queued workflow cancellation did not finalize atomically'
  \quit 1
\endif
SELECT replayed AS replayed FROM executive_visuals.cancel_workflow_execution_v1(
 :'queued_run_id'::uuid,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 'cccccccc-cccc-4ccc-8ccc-cccccccccccc','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cancel-queued-001'
) \gset queued_replay_
\if :queued_replay_replayed
\else
  \echo 'Queued workflow cancellation replay was not idempotent'
  \quit 1
\endif
RESET ROLE;
SELECT (
 r.status='cancelled' AND j.status='cancelled' AND j.cancel_requested_at IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM executive_visuals.workflow_node_runs n WHERE n.run_id=r.id AND n.status<>'skipped')
) AS queued_cancel_persisted
FROM executive_visuals.workflow_runs r JOIN executive_visuals.jobs j ON j.id=r.job_id
WHERE r.id='11111111-1111-4111-8111-111111111111' \gset
\if :queued_cancel_persisted
\else
  \echo 'Queued workflow cancellation did not persist all terminal states'
  \quit 1
\endif

-- Processing cancellation requests a stop; the active worker must acknowledge
-- its current lease before the run and queue job can become terminal.
SELECT * FROM executive_visuals.create_workflow_execution_v1(
 '33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444',
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc',
 1,repeat('3',64),
 '{"nodes":[{"id":"active-node","kind":"prompt"},{"id":"pending-node","kind":"approval"}],"edges":[]}'::jsonb,
 '[{"nodeId":"active-node"},{"nodeId":"pending-node"}]'::jsonb,3
) \gset active_
RESET ROLE;
UPDATE executive_visuals.jobs SET status='processing',lease_owner='workflow-cancel-ci',
 lease_token='55555555-5555-4555-8555-555555555555',
 lease_expires_at=clock_timestamp()+interval '5 minutes',
 lease_heartbeat_at=clock_timestamp()
WHERE id=:'active_job_id'::uuid AND status='queued';
SET ROLE executive_visuals_worker_login;
SELECT executive_visuals.set_workflow_run_state_v1(:'active_job_id'::uuid,'workflow-cancel-ci',
 '55555555-5555-4555-8555-555555555555','33333333-3333-4333-8333-333333333333','running',NULL) AS changed \gset active_start_
\if :active_start_changed
\else
  \echo 'Processing cancellation fixture could not start its workflow run'
  \quit 1
\endif
SELECT executive_visuals.set_workflow_node_state_v1(:'active_job_id'::uuid,'workflow-cancel-ci',
 '55555555-5555-4555-8555-555555555555','33333333-3333-4333-8333-333333333333',
 'active-node','pending','running',1,NULL,NULL,NULL) AS changed \gset active_node_
\if :active_node_changed
\else
  \echo 'Processing cancellation fixture could not start its active node'
  \quit 1
\endif
RESET ROLE;
SET ROLE executive_visuals_api_login;
SELECT status AS status,cancellation_requested AS requested,reason AS reason
FROM executive_visuals.cancel_workflow_execution_v1(
 '33333333-3333-4333-8333-333333333333','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 'cccccccc-cccc-4ccc-8ccc-cccccccccccc','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cancel-active-001'
) \gset active_cancel_
SELECT (:'active_cancel_status'='cancellation_requested' AND :'active_cancel_requested'='t'
 AND :'active_cancel_reason'='cancellation_requested') AS active_cancel_ok \gset
\if :active_cancel_ok
\else
  \echo 'Processing workflow cancellation did not request a worker stop'
  \quit 1
\endif
RESET ROLE;
SELECT (
 j.status='processing' AND j.cancel_requested_at IS NOT NULL AND r.status='running'
 AND EXISTS(SELECT 1 FROM executive_visuals.workflow_node_runs n WHERE n.run_id=r.id AND n.node_id='active-node' AND n.status='running')
 AND EXISTS(SELECT 1 FROM executive_visuals.workflow_node_runs n WHERE n.run_id=r.id AND n.node_id='pending-node' AND n.status='skipped')
) AS active_cancel_waits_for_worker
FROM executive_visuals.workflow_runs r JOIN executive_visuals.jobs j ON j.id=r.job_id
WHERE r.id='33333333-3333-4333-8333-333333333333' \gset
\if :active_cancel_waits_for_worker
\else
  \echo 'Processing cancellation did not preserve the active lease while skipping pending work'
  \quit 1
\endif
SET ROLE executive_visuals_worker_login;
SELECT executive_visuals.set_workflow_node_state_v1(:'active_job_id'::uuid,'workflow-cancel-ci',
 '55555555-5555-4555-8555-555555555555','33333333-3333-4333-8333-333333333333',
 'active-node','running','skipped',1,NULL,NULL,
 '{"code":"WORKFLOW_CANCELLED","message":"Worker acknowledged cancellation."}'::jsonb) AS changed \gset active_skip_
\if :active_skip_changed
\else
  \echo 'Active node could not be skipped under its current lease'
  \quit 1
\endif
SELECT executive_visuals.set_workflow_run_state_v1(:'active_job_id'::uuid,'workflow-cancel-ci',
 '55555555-5555-4555-8555-555555555555','33333333-3333-4333-8333-333333333333','cancelled',NULL) AS changed \gset active_finish_
\if :active_finish_changed
\else
  \echo 'Worker could not atomically finalize cancellation'
  \quit 1
\endif
RESET ROLE;
SELECT (
 r.status='cancelled' AND j.status='cancelled' AND j.lease_token IS NULL
 AND NOT EXISTS(SELECT 1 FROM executive_visuals.workflow_node_runs n WHERE n.run_id=r.id AND n.status<>'skipped')
) AS active_cancel_persisted
FROM executive_visuals.workflow_runs r JOIN executive_visuals.jobs j ON j.id=r.job_id
WHERE r.id='33333333-3333-4333-8333-333333333333' \gset
\if :active_cancel_persisted
\else
  \echo 'Worker-acknowledged cancellation did not finalize all durable states'
  \quit 1
\endif

SELECT (
  has_function_privilege('executive_visuals_api_login',
    'executive_visuals.resolve_workflow_provider_budget_approval_v1(uuid,uuid,text,text,text,text,text,numeric)','EXECUTE')
  AND NOT has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.resolve_workflow_provider_budget_approval_v1(uuid,uuid,text,text,text,text,text,numeric)','EXECUTE')
  AND has_function_privilege('executive_visuals_api_login',
    'executive_visuals.create_workflow_execution_financial_v1(uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb,jsonb,jsonb,integer)','EXECUTE')
  AND NOT has_function_privilege('executive_visuals_api_login',
    'executive_visuals.create_workflow_execution_v1(uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb,integer)','EXECUTE')
  AND has_function_privilege('executive_visuals_api_login',
    'executive_visuals.get_workflow_execution_v1(uuid,uuid)','EXECUTE')
  AND has_function_privilege('executive_visuals_api_login',
    'executive_visuals.list_workflow_executions_v1(uuid,uuid)','EXECUTE')
  AND has_function_privilege('executive_visuals_api_login',
    'executive_visuals.resume_workflow_after_approval_v1(uuid,uuid,text,uuid,text,jsonb,integer)','EXECUTE')
  AND has_function_privilege('executive_visuals_api_login',
    'executive_visuals.cancel_workflow_execution_v1(uuid,uuid,uuid,uuid,text)','EXECUTE')
  AND NOT has_function_privilege('executive_visuals_api_login',
    'executive_visuals.finalize_workflow_execution_financials_v1(uuid,uuid,text,uuid,uuid,text,bigint,jsonb,jsonb,jsonb)','EXECUTE')
  AND NOT has_function_privilege('executive_visuals_api_login',
    'executive_visuals.get_workflow_financial_settlement_context_v1(uuid,text,uuid,uuid)','EXECUTE')
  AND NOT has_function_privilege('executive_visuals_api_login',
    'executive_visuals.get_workflow_financial_settlement_context_v1(uuid,text,uuid,uuid)','EXECUTE')
  AND NOT has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.cancel_workflow_execution_v1(uuid,uuid,uuid,uuid,text)','EXECUTE')
  AND NOT has_function_privilege('executive_visuals_api_login',
    'executive_visuals.set_workflow_run_state_v1(uuid,text,uuid,uuid,text,jsonb)','EXECUTE')
  AND NOT has_function_privilege('executive_visuals_api_login',
    'executive_visuals.set_workflow_node_state_v1(uuid,text,uuid,uuid,text,text,text,integer,jsonb,jsonb,jsonb)','EXECUTE')
  AND has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.set_workflow_run_state_v1(uuid,text,uuid,uuid,text,jsonb)','EXECUTE')
  AND has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.set_workflow_node_state_v1(uuid,text,uuid,uuid,text,text,text,integer,jsonb,jsonb,jsonb)','EXECUTE')
  AND has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.finalize_workflow_execution_financials_v1(uuid,uuid,text,uuid,uuid,text,bigint,jsonb,jsonb,jsonb)','EXECUTE')
  AND has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.get_workflow_financial_settlement_context_v1(uuid,text,uuid,uuid)','EXECUTE')
  AND NOT has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.create_workflow_execution_financial_v1(uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb,jsonb,jsonb,integer)','EXECUTE')
  AND NOT has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.create_workflow_execution_v1(uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb,integer)','EXECUTE')
  AND NOT has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.get_workflow_execution_v1(uuid,uuid)','EXECUTE')
  AND NOT has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.list_workflow_executions_v1(uuid,uuid)','EXECUTE')
  AND NOT has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.resume_workflow_after_approval_v1(uuid,uuid,text,uuid,text,jsonb,integer)','EXECUTE')
) AS grants_valid \gset
\if :grants_valid
\else
  \echo 'Workflow API/worker role grants are incorrect'
  \quit 1
\endif
\echo 'Neon durable workflow execution integration checks passed.'
