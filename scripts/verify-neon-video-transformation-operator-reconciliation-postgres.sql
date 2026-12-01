-- Real PostgreSQL integration test for Batch 204/206 operator-approved task reconciliation.
-- Runs only against the disposable CI database; all fixtures are rolled back.
begin;

insert into executive_visuals.workflow_assets(
 id,owner_id,project_id,object_path,media_type,byte_size,sha256,original_name,metadata
) values(
 '66666666-6666-4666-8666-666666666666',
 '11111111-1111-4111-8111-111111111111',
 '22222222-2222-4222-8222-222222222222',
 '11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/66666666-6666-4666-8666-666666666666/source.mp4',
 'video/mp4',1024,repeat('a',64),'source.mp4','{}'::jsonb
);

insert into executive_visuals.jobs(
 id,owner_id,project_id,job_type,status,input,lease_owner,lease_token,lease_expires_at
) values(
 '33333333-3333-4333-8333-333333333333',
 '11111111-1111-4111-8111-111111111111',
 '22222222-2222-4222-8222-222222222222',
 'video.transform','processing','{}'::jsonb,'worker-batch206',
 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',clock_timestamp()+interval '10 minutes'
);

insert into executive_visuals.video_transformation_plans(
 id,owner_id,project_id,source_asset_id,operation,prompt,duration_seconds,reference_asset_ids,
 preservation,rights_confirmed,subject_consent_confirmed,request_hash,idempotency_key,status,
 estimated_cost_micros,approved_budget_micros,currency,adapter_id,capability,approval_id,approved_at
) values(
 '44444444-4444-4444-8444-444444444444',
 '11111111-1111-4111-8111-111111111111',
 '22222222-2222-4222-8222-222222222222',
 '66666666-6666-4666-8666-666666666666',
 'object_replace','Replace the red car with a blue car',5,'[]'::jsonb,'["timing"]'::jsonb,
 true,false,repeat('a',64),'batch206-recovery-test','approved',
 100,200,'USD','runway:aleph2','object_replace',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',clock_timestamp()
);

insert into executive_visuals.video_transformation_tasks(
 id,plan_id,job_id,owner_id,project_id,request_hash,adapter_id,provider,model,state,
 estimated_cost_micros,approved_budget_micros,currency
) values(
 '55555555-5555-4555-8555-555555555555',
 '44444444-4444-4444-8444-444444444444',
 '33333333-3333-4333-8333-333333333333',
 '11111111-1111-4111-8111-111111111111',
 '22222222-2222-4222-8222-222222222222',
 repeat('a',64),'runway:aleph2','runway','aleph2','submission_unknown',100,200,'USD'
);

insert into executive_visuals.video_transformation_submission_receipts(
 id,job_id,task_id,owner_id,project_id,provider,model,usage_tag,idempotency_key,state
) values(
 '77777777-7777-4777-8777-777777777777',
 '33333333-3333-4333-8333-333333333333',
 '55555555-5555-4555-8555-555555555555',
 '11111111-1111-4111-8111-111111111111',
 '22222222-2222-4222-8222-222222222222',
 'runway','aleph2','evjob:33333333-3333-4333-8333-333333333333',
 'batch206-recovery-idempotency','unknown'
);

insert into executive_visuals.video_transformation_submission_operator_reviews(
 id,receipt_id,job_id,task_id,provider,decision,observed_provider_task_id,opened_by,
 evidence_type,evidence_reference,evidence_sha256,rationale,status,reviewed_by,
 review_evidence_reference,review_evidence_sha256,review_rationale,reviewed_at
) values(
 '88888888-8888-4888-8888-888888888888',
 '77777777-7777-4777-8777-777777777777',
 '33333333-3333-4333-8333-333333333333',
 '55555555-5555-4555-8555-555555555555',
 'runway','provider_task_found','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
 '99999999-9999-4999-8999-999999999999',
 'provider_dashboard','evidence://runway/task/verified',repeat('b',64),
 'Provider dashboard confirms the exact task identifier for this submission.',
 'approved','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 'evidence://independent-review/verified',repeat('c',64),
 'Independent reviewer confirmed provider task ID and original job scope.',clock_timestamp()
);

insert into executive_visuals.video_transformation_submission_operator_review_events(
 review_id,actor_id,event_type,evidence_reference,evidence_sha256,rationale
) values
 ('88888888-8888-4888-8888-888888888888','99999999-9999-4999-8999-999999999999','opened',
  'evidence://runway/task/verified',repeat('b',64),'Provider dashboard confirms the exact task identifier.'),
 ('88888888-8888-4888-8888-888888888888','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','approved',
  'evidence://independent-review/verified',repeat('c',64),'Independent reviewer confirmed task identity.');

-- Direct state changes cannot bypass the immutable unknown-receipt guard.
do $
begin
 begin
  update executive_visuals.video_transformation_submission_receipts
   set state='submitted',provider_task_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    provider_accepted_at=clock_timestamp()
   where id='77777777-7777-4777-8777-777777777777';
  raise exception 'BATCH206_UNGUARDED_RECEIPT_TRANSITION_WAS_ALLOWED';
 exception when others then
  if sqlerrm<>'VIDEO_TRANSFORMATION_SUBMISSION_TERMINAL' then raise; end if;
 end;
end $;

set local role executive_visuals_worker_login;
do $$
declare result record;
begin
 select * into result from executive_visuals.reconcile_approved_video_transformation_submission_v1(
  '33333333-3333-4333-8333-333333333333',
  '55555555-5555-4555-8555-555555555555',
  'worker-batch206',
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222'
 );
 if result.reconciled is distinct from true or result.replayed is distinct from false
  or result.provider_task_id<>'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  or result.provider<>'runway' or result.model<>'aleph2' then
  raise exception 'BATCH206_FIRST_RECONCILIATION_FAILED';
 end if;

 select * into result from executive_visuals.reconcile_approved_video_transformation_submission_v1(
  '33333333-3333-4333-8333-333333333333',
  '55555555-5555-4555-8555-555555555555',
  'worker-batch206',
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222'
 );
 if result.reconciled is distinct from true or result.replayed is distinct from true then
  raise exception 'BATCH206_IDEMPOTENT_REPLAY_FAILED';
 end if;
end $$;
reset role;

do $$
declare receipt_state text; receipt_task text; task_state text; task_provider_id text; events integer;
begin
 select state,provider_task_id into receipt_state,receipt_task
  from executive_visuals.video_transformation_submission_receipts
  where id='77777777-7777-4777-8777-777777777777';
 select state,provider_task_id into task_state,task_provider_id
  from executive_visuals.video_transformation_tasks
  where id='55555555-5555-4555-8555-555555555555';
 select count(*) into events
  from executive_visuals.video_transformation_submission_operator_review_events
  where review_id='88888888-8888-4888-8888-888888888888' and event_type='reconciled'
   and worker_id='worker-batch206';
 if receipt_state<>'submitted' or receipt_task<>'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  or task_state<>'submitted' or task_provider_id<>'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  or events<>1 then
  raise exception 'BATCH206_DURABLE_RECONCILIATION_STATE_INVALID';
 end if;
 if has_function_privilege('executive_visuals_api_login',
  'executive_visuals.reconcile_approved_video_transformation_submission_v1(uuid,uuid,text,uuid,uuid,uuid)','EXECUTE') then
  raise exception 'BATCH206_API_ROLE_MUST_NOT_RECONCILE';
 end if;
 if not has_function_privilege('executive_visuals_worker_login',
  'executive_visuals.reconcile_approved_video_transformation_submission_v1(uuid,uuid,text,uuid,uuid,uuid)','EXECUTE') then
  raise exception 'BATCH206_WORKER_ROLE_RECONCILIATION_GRANT_MISSING';
 end if;
end $$;

rollback;
