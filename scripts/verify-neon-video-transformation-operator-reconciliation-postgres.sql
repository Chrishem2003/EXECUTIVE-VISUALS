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

insert into executive_visuals.video_transformation_submission_operator_review_evidence(
 id,receipt_id,actor_id,purpose,object_path,content_type,byte_size,sha256
) values(
 'f1000013-1000-4000-8000-000000000013',
 'f1000007-1000-4000-8000-000000000007',
 'f1000009-1000-4000-8000-000000000009','opening',
 'f1000009-1000-4000-8000-000000000009/operator-reviews/f1000007-1000-4000-8000-000000000007/f1000013-1000-4000-8000-000000000013.png',
 'image/png',32,repeat('b',64)
);
insert into executive_visuals.video_transformation_submission_operator_reviews(
 id,receipt_id,job_id,task_id,provider,decision,observed_provider_task_id,opened_by,
 evidence_type,evidence_reference,evidence_sha256,rationale
) values(
 'f1000008-1000-4000-8000-000000000008',
 'f1000007-1000-4000-8000-000000000007',
 'f1000003-1000-4000-8000-000000000003',
 'f1000005-1000-4000-8000-000000000005',
 'runway','provider_task_found','f100000b-1000-4000-8000-00000000000b',
 'f1000009-1000-4000-8000-000000000009',
 'provider_dashboard','neon-evidence://f1000013-1000-4000-8000-000000000013',repeat('b',64),
 'Provider dashboard confirms the exact task identifier for this submission.'
);
insert into executive_visuals.video_transformation_submission_operator_review_evidence(
 id,receipt_id,review_id,actor_id,purpose,object_path,content_type,byte_size,sha256
) values(
 'f1000014-1000-4000-8000-000000000014',
 'f1000007-1000-4000-8000-000000000007',
 'f1000008-1000-4000-8000-000000000008',
 'f100000a-1000-4000-8000-00000000000a','decision',
 'f100000a-1000-4000-8000-00000000000a/operator-reviews/f1000007-1000-4000-8000-000000000007/f1000014-1000-4000-8000-000000000014.png',
 'image/png',32,repeat('c',64)
);
update executive_visuals.video_transformation_submission_operator_reviews
 set status='approved',reviewed_by='f100000a-1000-4000-8000-00000000000a',
  review_evidence_reference='neon-evidence://f1000014-1000-4000-8000-000000000014',
  review_evidence_sha256=repeat('c',64),
  review_rationale='Independent reviewer confirmed provider task ID and original job scope.',
  reviewed_at=clock_timestamp()
 where id='f1000008-1000-4000-8000-000000000008';

insert into executive_visuals.video_transformation_submission_operator_review_events(
 review_id,actor_id,event_type,evidence_reference,evidence_sha256,rationale
) values
 ('f1000008-1000-4000-8000-000000000008','f1000009-1000-4000-8000-000000000009','opened',
  'neon-evidence://f1000013-1000-4000-8000-000000000013',repeat('b',64),'Provider dashboard confirms the exact task identifier.'),
 ('f1000008-1000-4000-8000-000000000008','f100000a-1000-4000-8000-00000000000a','approved',
  'neon-evidence://f1000014-1000-4000-8000-000000000014',repeat('c',64),'Independent reviewer confirmed task identity.');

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

-- Give the absence case a real customer-credit reservation so the RPC must release
-- the existing hold exactly once, restore the balance and free the budget reservation.
insert into executive_visuals.billing_credit_accounts(owner_id)
 values('f1000001-1000-4000-8000-000000000001') on conflict(owner_id) do nothing;
insert into executive_visuals.billing_credit_ledger(owner_id,amount,event_type,idempotency_key,description)
 values('f1000001-1000-4000-8000-000000000001',1000,'grant','batch207-credit-grant','Disposable CI test credit grant');
insert into executive_visuals.video_generation_budget_policies(
 id,owner_id,project_id,provider,model,currency,spend_limit_amount,max_per_job_amount,
 reserved_amount,spent_amount,rolling_24h_request_limit,enabled
) values(
 'f2000010-2000-4000-8000-000000000010',
 'f1000001-1000-4000-8000-000000000001',
 'f1000002-1000-4000-8000-000000000002',
 'runway','aleph2','USD',10,1,0.0002,0,10,true
);
insert into executive_visuals.billing_credit_reservations(
 id,owner_id,job_id,idempotency_key,reserved_credits
) values(
 'f2000011-2000-4000-8000-000000000011',
 'f1000001-1000-4000-8000-000000000001',
 'f2000003-2000-4000-8000-000000000003',
 'video-transformation:f2000003-2000-4000-8000-000000000003',100
);
insert into executive_visuals.billing_credit_ledger(
 owner_id,amount,event_type,reference_id,idempotency_key,description
) values(
 'f1000001-1000-4000-8000-000000000001',-100,'generation_reserve',
 'f2000003-2000-4000-8000-000000000003',
 'credit-reserve:video-transformation:f2000003-2000-4000-8000-000000000003',
 'Disposable CI test customer-credit reservation'
);
insert into executive_visuals.video_transformation_financial_reservations(
 id,job_id,task_id,plan_id,owner_id,project_id,adapter_id,provider,model,currency,
 reserved_amount_micros,policy_id,reserved_amount,credit_reservation_id,reserved_credits,
 idempotency_key,quote_evidence
) values(
 'f2000012-2000-4000-8000-000000000012',
 'f2000003-2000-4000-8000-000000000003',
 'f2000005-2000-4000-8000-000000000005',
 'f2000004-2000-4000-8000-000000000004',
 'f1000001-1000-4000-8000-000000000001',
 'f1000002-1000-4000-8000-000000000002',
 'runway:aleph2','runway','aleph2','USD',200,
 'f2000010-2000-4000-8000-000000000010',0.0002,
 'f2000011-2000-4000-8000-000000000011',100,
 'video-transformation:f2000003-2000-4000-8000-000000000003',
 '{"currency":"USD","policyVersion":"neon-customer-credit-v1","creditsPerUsd":500000,"providerCostBudgetMicros":200,"reservedCustomerCredits":100}'::jsonb
);
insert into executive_visuals.video_generation_usage_reservations(job_id,owner_id,provider,model,capability)
 values('f2000003-2000-4000-8000-000000000003',
 'f1000001-1000-4000-8000-000000000001','runway','aleph2','video.transform');

set local role executive_visuals_api_login;
do $batch208_review_open$
declare candidate_count integer; opened record; same_actor record; approved record;
 opening_evidence record; decision_evidence record;
begin
 select count(*) into candidate_count
  from executive_visuals.list_video_transformation_submission_operator_review_candidates_v1(50)
  where receipt_id='f2000007-2000-4000-8000-000000000007';
 if candidate_count<>1 then raise exception 'BATCH208_AMBIGUOUS_SUBMISSION_CANDIDATE_MISSING'; end if;

 begin
  select * into opened from executive_visuals.open_video_transformation_submission_operator_review_v1(
   'f2000007-2000-4000-8000-000000000007','f2000009-2000-4000-8000-000000000009',
   'provider_absence_confirmed',null,'provider_dashboard','neon-evidence://missing-opening',repeat('e',64),
   'This opening must fail because the referenced evidence has not been uploaded.'
  );
  raise exception 'BATCH209_OPENING_WITHOUT_UPLOADED_EVIDENCE_WAS_ALLOWED';
 exception when others then
  if sqlerrm<>'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_OPENING_REQUIRED' then raise; end if;
 end;

 select * into opening_evidence from executive_visuals.register_video_transformation_submission_operator_review_evidence_v1(
  'f2000013-2000-4000-8000-000000000013',
  'f2000007-2000-4000-8000-000000000007',null,
  'f2000009-2000-4000-8000-000000000009','opening',
  'f2000009-2000-4000-8000-000000000009/operator-reviews/f2000007-2000-4000-8000-000000000007/f2000013-2000-4000-8000-000000000013.png',
  'image/png',32,repeat('e',64)
 );
 select * into opened from executive_visuals.open_video_transformation_submission_operator_review_v1(
  'f2000007-2000-4000-8000-000000000007',
  'f2000009-2000-4000-8000-000000000009',
  'provider_absence_confirmed',null,'provider_dashboard',
  opening_evidence.evidence_reference,opening_evidence.sha256,
  'Provider account audit confirms no matching task exists for this dispatch.'
 );
 if opened.status<>'pending' or opened.replayed is distinct from false then
  raise exception 'BATCH208_OPERATOR_REVIEW_OPEN_FAILED';
 end if;

 begin
  select * into same_actor from executive_visuals.decide_video_transformation_submission_operator_review_v1(
   opened.review_id,'f2000009-2000-4000-8000-000000000009','approved',
   'evidence://same-actor/approval',repeat('f',64),
   'The original reviewer must not approve their own absence determination.'
  );
  raise exception 'BATCH208_TWO_PERSON_APPROVAL_WAS_ALLOWED';
 exception when others then
  if sqlerrm<>'VIDEO_TRANSFORMATION_OPERATOR_TWO_PERSON_APPROVAL_REQUIRED' then raise; end if;
 end;

 begin
  select * into same_actor from executive_visuals.decide_video_transformation_submission_operator_review_v1(
   opened.review_id,'f200000a-2000-4000-8000-00000000000a','approved',
   'neon-evidence://missing-decision',repeat('f',64),
   'This decision must fail because its independent evidence has not been uploaded.'
  );
  raise exception 'BATCH209_DECISION_WITHOUT_UPLOADED_EVIDENCE_WAS_ALLOWED';
 exception when others then
  if sqlerrm<>'VIDEO_TRANSFORMATION_OPERATOR_EVIDENCE_DECISION_REQUIRED' then raise; end if;
 end;

 select * into decision_evidence from executive_visuals.register_video_transformation_submission_operator_review_evidence_v1(
  'f2000014-2000-4000-8000-000000000014',
  'f2000007-2000-4000-8000-000000000007',opened.review_id,
  'f200000a-2000-4000-8000-00000000000a','decision',
  'f200000a-2000-4000-8000-00000000000a/operator-reviews/f2000007-2000-4000-8000-000000000007/f2000014-2000-4000-8000-000000000014.png',
  'image/png',32,repeat('f',64)
 );
 select * into approved from executive_visuals.decide_video_transformation_submission_operator_review_v1(
  opened.review_id,'f200000a-2000-4000-8000-00000000000a','approved',
  decision_evidence.evidence_reference,decision_evidence.sha256,
  'Independent reviewer confirms the account, time window and absence evidence.'
 );
 if approved.status<>'approved' or approved.replayed is distinct from false then
  raise exception 'BATCH208_INDEPENDENT_REVIEW_APPROVAL_FAILED';
 end if;
end $batch208_review_open$;
reset role;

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
do $batch207_first$
declare result record;
begin
 select * into result from executive_visuals.resolve_approved_video_transformation_provider_absence_v1(
  'f2000003-2000-4000-8000-000000000003',
  'f2000005-2000-4000-8000-000000000005',
  'worker-batch206',
  'f200000c-2000-4000-8000-00000000000c',
  'f1000001-1000-4000-8000-000000000001',
  'f1000002-1000-4000-8000-000000000002'
 );
 if result.resolved is distinct from true or result.released is distinct from true
  or result.release_id is null or result.replayed is distinct from false then
  raise exception 'BATCH207_APPROVED_ABSENCE_RELEASE_FAILED';
 end if;
end $batch207_first$;

-- Simulate a legitimate lease handoff as the database owner, then replay as the new worker.
reset role;
update executive_visuals.jobs set lease_owner='worker-batch207',
 lease_token='f200000d-2000-4000-8000-00000000000d',
 lease_expires_at=clock_timestamp()+interval '10 minutes'
 where id='f2000003-2000-4000-8000-000000000003';
set local role executive_visuals_worker_login;
do $batch207$
declare replay_result record;
begin
 select * into replay_result from executive_visuals.resolve_approved_video_transformation_provider_absence_v1(
  'f2000003-2000-4000-8000-000000000003',
  'f2000005-2000-4000-8000-000000000005',
  'worker-batch207',
  'f200000d-2000-4000-8000-00000000000d',
  'f1000001-1000-4000-8000-000000000001',
  'f1000002-1000-4000-8000-000000000002'
 );
 if replay_result.resolved is distinct from true or replay_result.released is distinct from true
  or replay_result.release_id is null
  or replay_result.replayed is distinct from true then
  raise exception 'BATCH207_APPROVED_ABSENCE_RELEASE_REPLAY_FAILED';
 end if;
end $batch207$;



do $$
declare result record;
begin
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

set local role executive_visuals_api_login;
do $batch208_candidates$
declare candidate_count integer;
begin
 select count(*) into candidate_count
  from executive_visuals.list_video_transformation_submission_operator_review_candidates_v1(50);
 if candidate_count<>0 then raise exception 'BATCH208_REVIEWED_RECEIPTS_MUST_NOT_APPEAR_AS_CANDIDATES'; end if;
end $batch208_candidates$;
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
 if (select state from executive_visuals.video_transformation_submission_receipts
  where id='f2000007-2000-4000-8000-000000000007')<>'rejected'
  or (select state from executive_visuals.video_transformation_tasks
  where id='f2000005-2000-4000-8000-000000000005')<>'failed'
  or (select error_code from executive_visuals.video_transformation_tasks
  where id='f2000005-2000-4000-8000-000000000005')<>'PROVIDER_TASK_ABSENCE_CONFIRMED'
  or (select provider_task_id from executive_visuals.video_transformation_tasks
  where id='f2000005-2000-4000-8000-000000000005') is not null then
  raise exception 'BATCH207_ABSENCE_TERMINAL_STATE_INVALID';
 end if;
 if (select state from executive_visuals.video_transformation_financial_reservations
  where job_id='f2000003-2000-4000-8000-000000000003')<>'released'
  or (select state from executive_visuals.billing_credit_reservations
  where job_id='f2000003-2000-4000-8000-000000000003')<>'released'
  or (select reserved_amount from executive_visuals.video_generation_budget_policies
  where id='f2000010-2000-4000-8000-000000000010')<>0
  or (select count(*) from executive_visuals.video_generation_usage_reservations
  where job_id='f2000003-2000-4000-8000-000000000003')<>0
  or (select count(*) from executive_visuals.video_transformation_settlement_receipts
  where job_id='f2000003-2000-4000-8000-000000000003' and action='released')<>1
  or (select count(*) from executive_visuals.billing_credit_ledger
  where owner_id='f1000001-1000-4000-8000-000000000001'
   and idempotency_key='credit-release:f2000011-2000-4000-8000-000000000011')<>1 then
  raise exception 'BATCH207_CREDIT_RELEASE_LEDGER_INVALID';
 end if;
 if (select coalesce(sum(amount),0) from executive_visuals.billing_credit_ledger
  where owner_id='f1000001-1000-4000-8000-000000000001')<>1000 then
  raise exception 'BATCH207_CUSTOMER_CREDIT_BALANCE_NOT_RESTORED';
 end if;
 if (select count(*) from executive_visuals.video_transformation_submission_operator_review_events
  where review_id=(select id from executive_visuals.video_transformation_submission_operator_reviews where receipt_id='f2000007-2000-4000-8000-000000000007') and event_type='absence_resolved'
   and worker_id='worker-batch206')<>1 then
  raise exception 'BATCH207_ABSENCE_AUDIT_EVENT_MISSING';
 end if;
 if has_function_privilege('executive_visuals_api_login',
  'executive_visuals.resolve_approved_video_transformation_provider_absence_v1(uuid,uuid,text,uuid,uuid,uuid)','EXECUTE')
  or not has_function_privilege('executive_visuals_worker_login',
  'executive_visuals.resolve_approved_video_transformation_provider_absence_v1(uuid,uuid,text,uuid,uuid,uuid)','EXECUTE') then
  raise exception 'BATCH207_ABSENCE_RPC_ROLE_GRANTS_INVALID';
 end if;
 select count(*) into events
  from executive_visuals.video_transformation_submission_operator_review_events
  where review_id='f1000008-1000-4000-8000-000000000008' and event_type='reconciled'
   and worker_id='worker-batch206';
 if absence_receipt_state<>'rejected' or absence_task_state<>'failed' or absence_provider_task is not null then
  raise exception 'BATCH207_APPROVED_ABSENCE_TERMINAL_STATE_INVALID';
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


do $$
declare invalid_functions text;
begin
 select string_agg(p.proname,',') into invalid_functions
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='executive_visuals'
  and p.proname in ('resolve_approved_video_transformation_provider_absence_v1',
                    'get_video_transformation_operator_absence_readiness_v1')
  and (p.proconfig is null or not exists(
    select 1 from unnest(p.proconfig) setting
    where setting like 'search_path=pg_catalog%pg_temp'
  ));
 if invalid_functions is not null then
  raise exception 'BATCH207_SECURITY_DEFINER_SEARCH_PATH_NOT_PINNED: %',invalid_functions;
 end if;
 if exists(
  select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
  where n.nspname='executive_visuals'
   and p.proname in ('resolve_approved_video_transformation_provider_absence_v1',
                     'get_video_transformation_operator_absence_readiness_v1')
   and acl.grantee=0 and acl.privilege_type='EXECUTE'
 ) then
  raise exception 'BATCH207_PUBLIC_EXECUTE_MUST_REMAIN_REVOKED';
 end if;
end $$;

do $batch208$
declare review_rpc_count integer; unsafe_review_rpcs text;
begin
 select count(*) into review_rpc_count from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='executive_visuals' and p.proname in (
   'open_video_transformation_submission_operator_review_v1',
   'decide_video_transformation_submission_operator_review_v1',
   'list_video_transformation_submission_operator_reviews_v1',
   'list_video_transformation_submission_operator_review_candidates_v1'
  );
 if review_rpc_count<>4 then raise exception 'BATCH208_OPERATOR_REVIEW_RPC_COUNT_INVALID'; end if;
 select string_agg(p.proname,',') into unsafe_review_rpcs
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='executive_visuals' and p.proname in (
   'open_video_transformation_submission_operator_review_v1',
   'decide_video_transformation_submission_operator_review_v1',
   'list_video_transformation_submission_operator_reviews_v1',
   'list_video_transformation_submission_operator_review_candidates_v1'
  ) and (
   not exists(select 1 from unnest(coalesce(p.proconfig,array[]::text[])) setting
    where setting like 'search_path=pg_catalog%pg_temp')
   or not has_function_privilege('executive_visuals_api_login',p.oid,'EXECUTE')
   or has_function_privilege('executive_visuals_worker_login',p.oid,'EXECUTE')
   or exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
    where acl.grantee=0 and acl.privilege_type='EXECUTE')
  );
 if unsafe_review_rpcs is not null then
  raise exception 'BATCH208_OPERATOR_REVIEW_RPC_SECURITY_INVALID: %',unsafe_review_rpcs;
 end if;
end $batch208$;

rollback;
