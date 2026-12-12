-- Real PostgreSQL integration test for Batch 204/206 operator-approved task reconciliation.
-- Runs only against the disposable CI database; all fixtures are rolled back.
begin;

insert into executive_visuals.workflow_assets(
 id,owner_id,project_id,object_path,media_type,byte_size,sha256,original_name,metadata
) values(
 'f1000006-1000-4000-8000-000000000006',
 'f1000001-1000-4000-8000-000000000001',
 'f1000002-1000-4000-8000-000000000002',
 'f1000001-1000-4000-8000-000000000001/f1000002-1000-4000-8000-000000000002/f1000006-1000-4000-8000-000000000006/source.mp4',
 'video/mp4',1024,repeat('a',64),'source.mp4','{}'::jsonb
);

insert into executive_visuals.jobs(
 id,owner_id,project_id,job_type,status,input,lease_owner,lease_token,lease_expires_at
) values(
 'f1000003-1000-4000-8000-000000000003',
 'f1000001-1000-4000-8000-000000000001',
 'f1000002-1000-4000-8000-000000000002',
 'video.transform','processing','{}'::jsonb,'worker-batch206',
 'f100000c-1000-4000-8000-00000000000c',clock_timestamp()+interval '10 minutes'
);

insert into executive_visuals.video_transformation_plans(
 id,owner_id,project_id,source_asset_id,operation,prompt,duration_seconds,reference_asset_ids,
 preservation,rights_confirmed,subject_consent_confirmed,request_hash,idempotency_key,status,
 estimated_cost_micros,approved_budget_micros,currency,adapter_id,capability,approval_id,approved_at
) values(
 'f1000004-1000-4000-8000-000000000004',
 'f1000001-1000-4000-8000-000000000001',
 'f1000002-1000-4000-8000-000000000002',
 'f1000006-1000-4000-8000-000000000006',
 'object_replace','Replace the red car with a blue car',5,'[]'::jsonb,'["timing"]'::jsonb,
 true,false,repeat('a',64),'batch206-recovery-test','approved',
 100,200,'USD','runway:aleph2','object_replace',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',clock_timestamp()
);

insert into executive_visuals.video_transformation_tasks(
 id,plan_id,job_id,owner_id,project_id,request_hash,adapter_id,provider,model,state,
 estimated_cost_micros,approved_budget_micros,currency
) values(
 'f1000005-1000-4000-8000-000000000005',
 'f1000004-1000-4000-8000-000000000004',
 'f1000003-1000-4000-8000-000000000003',
 'f1000001-1000-4000-8000-000000000001',
 'f1000002-1000-4000-8000-000000000002',
 repeat('a',64),'runway:aleph2','runway','aleph2','submission_unknown',100,200,'USD'
);

insert into executive_visuals.video_transformation_submission_receipts(
 id,job_id,task_id,owner_id,project_id,provider,model,usage_tag,idempotency_key,state
) values(
 'f1000007-1000-4000-8000-000000000007',
 'f1000003-1000-4000-8000-000000000003',
 'f1000005-1000-4000-8000-000000000005',
 'f1000001-1000-4000-8000-000000000001',
 'f1000002-1000-4000-8000-000000000002',
 'runway','aleph2','evjob:f1000003-1000-4000-8000-000000000003',
 'batch206-recovery-idempotency','unknown'
);

insert into executive_visuals.video_transformation_submission_operator_reviews(
 id,receipt_id,job_id,task_id,provider,decision,observed_provider_task_id,opened_by,
 evidence_type,evidence_reference,evidence_sha256,rationale,status,reviewed_by,
 review_evidence_reference,review_evidence_sha256,review_rationale,reviewed_at
) values(
 'f1000008-1000-4000-8000-000000000008',
 'f1000007-1000-4000-8000-000000000007',
 'f1000003-1000-4000-8000-000000000003',
 'f1000005-1000-4000-8000-000000000005',
 'runway','provider_task_found','f100000b-1000-4000-8000-00000000000b',
 'f1000009-1000-4000-8000-000000000009',
 'provider_dashboard','evidence://runway/task/verified',repeat('b',64),
 'Provider dashboard confirms the exact task identifier for this submission.',
 'approved','f100000a-1000-4000-8000-00000000000a',
 'evidence://independent-review/verified',repeat('c',64),
 'Independent reviewer confirmed provider task ID and original job scope.',clock_timestamp()
);

insert into executive_visuals.video_transformation_submission_operator_review_events(
 review_id,actor_id,event_type,evidence_reference,evidence_sha256,rationale
) values
 ('f1000008-1000-4000-8000-000000000008','f1000009-1000-4000-8000-000000000009','opened',
  'evidence://runway/task/verified',repeat('b',64),'Provider dashboard confirms the exact task identifier.'),
 ('f1000008-1000-4000-8000-000000000008','f100000a-1000-4000-8000-00000000000a','approved',
  'evidence://independent-review/verified',repeat('c',64),'Independent reviewer confirmed task identity.');

-- A two-person-approved absence review must remain held; it is not retry authorization.
insert into executive_visuals.jobs(
 id,owner_id,project_id,job_type,status,input,lease_owner,lease_token,lease_expires_at
) values(
 'f2000003-2000-4000-8000-000000000003',
 'f1000001-1000-4000-8000-000000000001',
 'f1000002-1000-4000-8000-000000000002',
 'video.transform','processing','{}'::jsonb,'worker-batch206',
 'f200000c-2000-4000-8000-00000000000c',clock_timestamp()+interval '10 minutes'
);

insert into executive_visuals.video_transformation_plans(
 id,owner_id,project_id,source_asset_id,operation,prompt,duration_seconds,reference_asset_ids,
 preservation,rights_confirmed,subject_consent_confirmed,request_hash,idempotency_key,status,
 estimated_cost_micros,approved_budget_micros,currency,adapter_id,capability,approval_id,approved_at
) values(
 'f2000004-2000-4000-8000-000000000004',
 'f1000001-1000-4000-8000-000000000001',
 'f1000002-1000-4000-8000-000000000002',
 'f1000006-1000-4000-8000-000000000006',
 'object_replace','Replace the red car with a blue car',5,'[]'::jsonb,'["timing"]'::jsonb,
 true,false,repeat('d',64),'batch206-absence-test','approved',
 100,200,'USD','runway:aleph2','object_replace',
 'f200000d-2000-4000-8000-00000000000d',clock_timestamp()
);

insert into executive_visuals.video_transformation_tasks(
 id,plan_id,job_id,owner_id,project_id,request_hash,adapter_id,provider,model,state,
 estimated_cost_micros,approved_budget_micros,currency
) values(
 'f2000005-2000-4000-8000-000000000005',
 'f2000004-2000-4000-8000-000000000004',
 'f2000003-2000-4000-8000-000000000003',
 'f1000001-1000-4000-8000-000000000001',
 'f1000002-1000-4000-8000-000000000002',
 repeat('d',64),'runway:aleph2','runway','aleph2','submission_unknown',100,200,'USD'
);

insert into executive_visuals.video_transformation_submission_receipts(
 id,job_id,task_id,owner_id,project_id,provider,model,usage_tag,idempotency_key,state
) values(
 'f2000007-2000-4000-8000-000000000007',
 'f2000003-2000-4000-8000-000000000003',
 'f2000005-2000-4000-8000-000000000005',
 'f1000001-1000-4000-8000-000000000001',
 'f1000002-1000-4000-8000-000000000002',
 'runway','aleph2','evjob:f2000003-2000-4000-8000-000000000003',
 'batch206-absence-idempotency','unknown'
);

insert into executive_visuals.video_transformation_submission_operator_reviews(
 id,receipt_id,job_id,task_id,provider,decision,observed_provider_task_id,opened_by,
 evidence_type,evidence_reference,evidence_sha256,rationale,status,reviewed_by,
 review_evidence_reference,review_evidence_sha256,review_rationale,reviewed_at
) values(
 'f2000008-2000-4000-8000-000000000008',
 'f2000007-2000-4000-8000-000000000007',
 'f2000003-2000-4000-8000-000000000003',
 'f2000005-2000-4000-8000-000000000005',
 'runway','provider_absence_confirmed',null,
 'f2000009-2000-4000-8000-000000000009',
 'provider_dashboard','evidence://runway/absence/verified',repeat('e',64),
 'Provider account audit confirms no matching task exists for this dispatch.',
 'approved','f200000a-2000-4000-8000-00000000000a',
 'evidence://independent-review/absence',repeat('f',64),
 'Independent reviewer confirms the account, time window and absence evidence.',clock_timestamp()
);

insert into executive_visuals.video_transformation_submission_operator_review_events(
 review_id,actor_id,event_type,evidence_reference,evidence_sha256,rationale
) values
 ('f2000008-2000-4000-8000-000000000008','f2000009-2000-4000-8000-000000000009','opened',
  'evidence://runway/absence/verified',repeat('e',64),'Provider account audit confirms no matching task exists.'),
 ('f2000008-2000-4000-8000-000000000008','f200000a-2000-4000-8000-00000000000a','approved',
  'evidence://independent-review/absence',repeat('f',64),'Independent reviewer confirms the account, time window and absence evidence.');

-- Direct state changes cannot bypass the immutable unknown-receipt guard.
do $$
begin
 begin
  update executive_visuals.video_transformation_submission_receipts
   set state='submitted',provider_task_id='f100000b-1000-4000-8000-00000000000b',
    provider_accepted_at=clock_timestamp()
   where id='f1000007-1000-4000-8000-000000000007';
  raise exception 'BATCH206_UNGUARDED_RECEIPT_TRANSITION_WAS_ALLOWED';
 exception when others then
  if sqlerrm<>'VIDEO_TRANSFORMATION_SUBMISSION_TERMINAL' then raise; end if;
 end;
end $$;

set local role executive_visuals_worker_login;
do $$
declare result record;
begin
 select * into result from executive_visuals.reconcile_approved_video_transformation_submission_v1(
  'f2000003-2000-4000-8000-000000000003',
  'f2000005-2000-4000-8000-000000000005',
  'worker-batch206',
  'f200000c-2000-4000-8000-00000000000c',
  'f1000001-1000-4000-8000-000000000001',
  'f1000002-1000-4000-8000-000000000002'
 );
 if result.reconciled is distinct from false or result.receipt_id is not null
  or result.provider_task_id is not null then
  raise exception 'BATCH206_APPROVED_ABSENCE_MUST_REMAIN_HELD';
 end if;

 select * into result from executive_visuals.reconcile_approved_video_transformation_submission_v1(
  'f1000003-1000-4000-8000-000000000003',
  'f1000005-1000-4000-8000-000000000005',
  'worker-batch206',
  'f100000c-1000-4000-8000-00000000000c',
  'f1000001-1000-4000-8000-000000000001',
  'f1000002-1000-4000-8000-000000000002'
 );
 if result.reconciled is distinct from true or result.replayed is distinct from false
  or result.provider_task_id<>'f100000b-1000-4000-8000-00000000000b'
  or result.provider<>'runway' or result.model<>'aleph2' then
  raise exception 'BATCH206_FIRST_RECONCILIATION_FAILED';
 end if;

 select * into result from executive_visuals.reconcile_approved_video_transformation_submission_v1(
  'f1000003-1000-4000-8000-000000000003',
  'f1000005-1000-4000-8000-000000000005',
  'worker-batch206',
  'f100000c-1000-4000-8000-00000000000c',
  'f1000001-1000-4000-8000-000000000001',
  'f1000002-1000-4000-8000-000000000002'
 );
 if result.reconciled is distinct from true or result.replayed is distinct from true then
  raise exception 'BATCH206_IDEMPOTENT_REPLAY_FAILED';
 end if;
end $$;
reset role;

do $$
declare receipt_state text; receipt_task text; task_state text; task_provider_id text; events integer; absence_receipt_state text; absence_task_state text; absence_provider_task text;
begin
 select state,provider_task_id into receipt_state,receipt_task
  from executive_visuals.video_transformation_submission_receipts
  where id='f1000007-1000-4000-8000-000000000007';
 select state,provider_task_id into task_state,task_provider_id
  from executive_visuals.video_transformation_tasks
  where id='f1000005-1000-4000-8000-000000000005';
 select state into absence_receipt_state from executive_visuals.video_transformation_submission_receipts
  where id='f2000007-2000-4000-8000-000000000007';
 select state,provider_task_id into absence_task_state,absence_provider_task
  from executive_visuals.video_transformation_tasks
  where id='f2000005-2000-4000-8000-000000000005';
 select count(*) into events
  from executive_visuals.video_transformation_submission_operator_review_events
  where review_id='f1000008-1000-4000-8000-000000000008' and event_type='reconciled'
   and worker_id='worker-batch206';
 if absence_receipt_state<>'unknown' or absence_task_state<>'submission_unknown' or absence_provider_task is not null then
  raise exception 'BATCH206_APPROVED_ABSENCE_CHANGED_SUBMISSION_STATE';
 end if;
 if receipt_state<>'submitted' or receipt_task<>'f100000b-1000-4000-8000-00000000000b'
  or task_state<>'submitted' or task_provider_id<>'f100000b-1000-4000-8000-00000000000b'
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
