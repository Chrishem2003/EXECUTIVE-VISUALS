\set ON_ERROR_STOP on

SELECT * FROM executive_visuals.create_workflow_execution_v1(
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  3,repeat('a',64),
  '{"nodes":[{"id":"prompt","kind":"prompt"},{"id":"approval","kind":"approval"}],"edges":[],"runPlan":{"executionOrder":["prompt","approval"]}}'::jsonb,
  '[{"nodeId":"prompt"},{"nodeId":"approval"}]'::jsonb,3
) \gset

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

SELECT * FROM executive_visuals.create_workflow_execution_v1(
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  3,repeat('a',64),
  '{"nodes":[{"id":"prompt","kind":"prompt"},{"id":"approval","kind":"approval"}],"edges":[],"runPlan":{"executionOrder":["prompt","approval"]}}'::jsonb,
  '[{"nodeId":"prompt"},{"nodeId":"approval"}]'::jsonb,3
) \gset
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
SELECT (
  has_function_privilege('executive_visuals_api_login',
    'executive_visuals.create_workflow_execution_v1(uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb,integer)','EXECUTE')
  AND has_function_privilege('executive_visuals_api_login',
    'executive_visuals.get_workflow_execution_v1(uuid,uuid)','EXECUTE')
  AND has_function_privilege('executive_visuals_api_login',
    'executive_visuals.list_workflow_executions_v1(uuid,uuid)','EXECUTE')
  AND has_function_privilege('executive_visuals_api_login',
    'executive_visuals.resume_workflow_after_approval_v1(uuid,uuid,text,uuid,text,jsonb,integer)','EXECUTE')
  AND NOT has_function_privilege('executive_visuals_api_login',
    'executive_visuals.set_workflow_run_state_v1(uuid,text,uuid,uuid,text,jsonb)','EXECUTE')
  AND NOT has_function_privilege('executive_visuals_api_login',
    'executive_visuals.set_workflow_node_state_v1(uuid,text,uuid,uuid,text,text,text,integer,jsonb,jsonb,jsonb)','EXECUTE')
  AND has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.set_workflow_run_state_v1(uuid,text,uuid,uuid,text,jsonb)','EXECUTE')
  AND has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.set_workflow_node_state_v1(uuid,text,uuid,uuid,text,text,text,integer,jsonb,jsonb,jsonb)','EXECUTE')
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
