-- Disposable PostgreSQL integration test for atomic video admission.
-- Run after Neon migrations 0001-0006 and 0038; never run against production.
\set ON_ERROR_STOP on
do $atomic_video_enqueue$
declare
 v_owner_id uuid:='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 v_project_id uuid:='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
 v_request_hash text:='cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';
 v_failed_hash text:='dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd';
 v_approval_id uuid; v_failed_approval uuid; v_limited_approval uuid; v_first_result record; v_replay_result record;
 v_limited_hash text:='eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
 v_limit_jobs_before integer; v_limit_jobs_after integer;
 v_job_count integer; v_budget_count integer; v_credit_count integer; v_ledger_count integer;
 v_jobs_before integer; v_jobs_after integer;
begin
 perform * from executive_visuals.grant_generation_credits_v1(
  v_owner_id,1000,'ci-atomic-video-enqueue-credit-grant',
  '{"source":"disposable-atomic-enqueue-test"}'::jsonb
 );
 perform executive_visuals.configure_video_budget_policy_v1(
  v_owner_id,v_project_id,'runway','gen4.5','USD',20,5,20,true
 );
 v_approval_id:=executive_visuals.issue_video_budget_approval_v1(
  v_owner_id,v_project_id,'runway','gen4.5',v_request_hash,'USD',4,
  'Atomic enqueue integration test',300
 );
 select * into v_first_result from executive_visuals.enqueue_video_generation_job_v1(
  v_owner_id,v_project_id,'ci-video-request-1',
  jsonb_build_object('provider','runway','model','gen4.5','requestHash',v_request_hash,'prompt','CI atomic enqueue'),
  v_approval_id,4,150,2,3
 );
 if v_first_result.job_id is null or v_first_result.idempotent_replay then
  raise exception 'first atomic enqueue did not create a fresh job';
 end if;
 select count(*) into v_job_count from executive_visuals.jobs where id=v_first_result.job_id and status='queued';
 select count(*) into v_budget_count from executive_visuals.video_generation_budget_reservations where job_id=v_first_result.job_id and state='reserved';
 select count(*) into v_credit_count from executive_visuals.billing_credit_reservations where job_id=v_first_result.job_id and state='reserved';
 select count(*) into v_ledger_count from executive_visuals.billing_credit_ledger where reference_id=v_first_result.job_id and event_type='generation_reserve';
 if v_job_count<>1 or v_budget_count<>1 or v_credit_count<>1 or v_ledger_count<>1 then
  raise exception 'atomic enqueue did not persist exactly one job, budget, credit reservation and ledger event';
 end if;
 -- The owner already has one active job. A second request under a one-job
 -- plan must roll back the newly inserted queue row before any reservation.
 v_limited_approval:=executive_visuals.issue_video_budget_approval_v1(
  v_owner_id,v_project_id,'runway','gen4.5',v_limited_hash,'USD',4,
  'Concurrency ceiling integration test',300
 );
 select count(*) into v_limit_jobs_before from executive_visuals.jobs
  where owner_id=v_owner_id and idempotency_key='ci-video-request-over-limit';
 begin
  perform * from executive_visuals.enqueue_video_generation_job_v1(
   v_owner_id,v_project_id,'ci-video-request-over-limit',
   jsonb_build_object('provider','runway','model','gen4.5','requestHash',v_limited_hash,'prompt','must exceed plan limit'),
   v_limited_approval,4,100,2,1
  );
  raise exception 'subscription concurrency limit unexpectedly admitted a second job';
 exception when others then
  if sqlerrm<>'SUBSCRIPTION_LIMIT_EXCEEDED' then raise; end if;
 end;
 select count(*) into v_limit_jobs_after from executive_visuals.jobs
  where owner_id=v_owner_id and idempotency_key='ci-video-request-over-limit';
 if v_limit_jobs_before<>v_limit_jobs_after or v_limit_jobs_after<>0 then
  raise exception 'concurrency denial did not roll back the queue row';
 end if;


 select * into v_replay_result from executive_visuals.enqueue_video_generation_job_v1(
  v_owner_id,v_project_id,'ci-video-request-1',
  jsonb_build_object('provider','runway','model','gen4.5','requestHash',v_request_hash,'prompt','CI atomic enqueue'),
  v_approval_id,4,150,2
 );
 select count(*) into v_ledger_count from executive_visuals.billing_credit_ledger where reference_id=v_replay_result.job_id and event_type='generation_reserve';
 if v_replay_result.job_id<>v_first_result.job_id or not v_replay_result.idempotent_replay or v_ledger_count<>1 then
  raise exception 'atomic enqueue replay created duplicate reservations or changed the job';
 end if;

 begin
  perform * from executive_visuals.enqueue_video_generation_job_v1(
   v_owner_id,v_project_id,'ci-video-request-1',
   jsonb_build_object('provider','runway','model','gen4.5','requestHash',v_request_hash,'prompt','CI atomic enqueue'),
   v_approval_id,4,151,2,3
  );
  raise exception 'changed reservation unexpectedly replayed';
 exception when others then
  if sqlerrm<>'VIDEO_FINANCIAL_RESERVATION_CONFLICT' then raise; end if;
 end;

 v_failed_approval:=executive_visuals.issue_video_budget_approval_v1(
  v_owner_id,v_project_id,'runway','gen4.5',v_failed_hash,'USD',4,
  'Atomic rollback integration test',300
 );
 select count(*) into v_jobs_before from executive_visuals.jobs where owner_id=v_owner_id and idempotency_key='ci-video-request-insufficient-credits';
 begin
  perform * from executive_visuals.enqueue_video_generation_job_v1(
   v_owner_id,v_project_id,'ci-video-request-insufficient-credits',
   jsonb_build_object('provider','runway','model','gen4.5','requestHash',v_failed_hash,'prompt','must rollback'),
   v_failed_approval,4,5000,2,3
  );
  raise exception 'insufficient credit reservation unexpectedly succeeded';
 exception when others then
  if sqlerrm<>'BILLING_INSUFFICIENT_CREDITS' then raise; end if;
 end;
 select count(*) into v_jobs_after from executive_visuals.jobs j where j.owner_id=v_owner_id and j.idempotency_key='ci-video-request-insufficient-credits';
 if v_jobs_before<>v_jobs_after or v_jobs_after<>0 then raise exception 'failed financial reservation left a queue job behind'; end if;
end $atomic_video_enqueue$;
select 'NEON_ATOMIC_VIDEO_ENQUEUE_POSTGRES_INTEGRATION_OK' as result;

-- Replay lifecycle regression: a queued job cannot replay a released reservation.
do $replay_lifecycle_guard$
declare caught boolean:=false;
begin
 update executive_visuals.billing_credit_reservations
  set state='released',actual_credits=0,
      evidence='{"provider":"runway","evidenceType":"verified_no_submission","evidenceId":"ci-fake-release","evidenceReference":"ci-fake-proof"}'::jsonb
  where job_id=(select id from executive_visuals.jobs where owner_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and idempotency_key='ci-video-request-1');
 begin
  perform * from executive_visuals.enqueue_video_generation_job_v1(
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
   'ci-video-request-1',
   '{"provider":"runway","model":"gen4.5","requestHash":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","prompt":"CI atomic enqueue"}'::jsonb,
   (select id from executive_visuals.video_generation_budget_approvals where owner_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and request_hash='cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc' order by created_at desc limit 1),
   4,150,2
  );
  raise exception 'queued job accepted replay after its credits were released';
 exception when others then
  if sqlerrm='VIDEO_FINANCIAL_REPLAY_LIFECYCLE_CONFLICT' then caught:=true;
  elsif sqlerrm='queued job accepted replay after its credits were released' then raise;
  else raise;
  end if;
 end;
 if not caught then raise exception 'released-reservation replay was not rejected'; end if;
 update executive_visuals.billing_credit_reservations
  set state='reserved',actual_credits=null,evidence='{}'::jsonb,settled_at=null
  where job_id=(select id from executive_visuals.jobs where owner_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and idempotency_key='ci-video-request-1');
end
$replay_lifecycle_guard$;

-- A terminal-success job must not replay while either reservation is still active.
do $terminal_replay_guard$
declare caught boolean:=false;
begin
 update executive_visuals.jobs set status='succeeded'
  where owner_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and idempotency_key='ci-video-request-1';
 begin
  perform * from executive_visuals.enqueue_video_generation_job_v1(
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
   'ci-video-request-1',
   '{"provider":"runway","model":"gen4.5","requestHash":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","prompt":"CI atomic enqueue"}'::jsonb,
   (select id from executive_visuals.video_generation_budget_approvals where owner_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and request_hash='cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc' order by created_at desc limit 1),
   4,150,2
  );
  raise exception 'succeeded job accepted replay with unsettled reservations';
 exception when others then
  if sqlerrm='VIDEO_FINANCIAL_REPLAY_LIFECYCLE_CONFLICT' then caught:=true;
  elsif sqlerrm='succeeded job accepted replay with unsettled reservations' then raise;
  else raise;
  end if;
 end;
 if not caught then raise exception 'terminal job reservation mismatch was not rejected'; end if;
 update executive_visuals.jobs set status='queued'
  where owner_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and idempotency_key='ci-video-request-1';
end
$terminal_replay_guard$;

select 'NEON_FINANCIAL_REPLAY_LIFECYCLE_GUARD_OK' as result;
