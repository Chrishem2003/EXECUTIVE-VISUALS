\set ON_ERROR_STOP on
do $$
declare
 fn regprocedure;
 trigger_fn regprocedure;
begin
 fn:=to_regprocedure('executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[])');
 if fn is null then raise exception 'NEON_APPROVAL_REGISTER_RPC_MISSING'; end if;
 if to_regprocedure('executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid)') is null then raise exception 'NEON_APPROVAL_GET_RPC_MISSING'; end if;
 if to_regprocedure('executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid)') is null then raise exception 'NEON_APPROVAL_ENQUEUE_READ_RPC_MISSING'; end if;
 if to_regprocedure('executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer)') is null then raise exception 'NEON_APPROVAL_ENQUEUE_RPC_MISSING'; end if;
 trigger_fn:=to_regprocedure('executive_visuals.sync_video_approval_shot_job_state_v1()');
 if trigger_fn is null then raise exception 'NEON_APPROVAL_SHOT_STATE_TRIGGER_MISSING'; end if;
 if not has_function_privilege('executive_visuals_api_login',fn,'execute') then raise exception 'NEON_API_CANNOT_REGISTER_APPROVAL'; end if;
 if not has_function_privilege('executive_visuals_api_login',
   'executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid)','execute') then
   raise exception 'NEON_API_CANNOT_READ_SCOPED_APPROVAL';
 end if;
 if has_function_privilege('public',fn,'execute') then raise exception 'NEON_APPROVAL_REGISTER_PUBLIC_EXECUTE'; end if;
 if not has_function_privilege('executive_visuals_api_login',
   'executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid)','execute') then
   raise exception 'NEON_API_CANNOT_READ_SHOT_RECEIPTS';
 end if;
 if has_function_privilege('public',
   'executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid)','execute') then
   raise exception 'NEON_SHOT_RECEIPT_RPC_PUBLIC_EXECUTE';
 end if;
 if has_function_privilege('public',trigger_fn,'execute') then
   raise exception 'NEON_APPROVAL_TRIGGER_PUBLIC_EXECUTE';
 end if;
 if has_table_privilege('executive_visuals_worker_login','executive_visuals.video_generation_approvals','select')
    or has_table_privilege('executive_visuals_worker_login','executive_visuals.video_generation_approval_shots','select')
    or has_table_privilege('executive_visuals_api_login','executive_visuals.video_generation_approvals','select')
    or has_table_privilege('executive_visuals_api_login','executive_visuals.video_generation_approvals','insert')
    or has_table_privilege('executive_visuals_api_login','executive_visuals.video_generation_approval_shots','select')
    or has_table_privilege('executive_visuals_api_login','executive_visuals.video_generation_approval_shots','insert')
    or has_table_privilege('executive_visuals_api_login','executive_visuals.jobs','select') then
   raise exception 'NEON_RUNTIME_HAS_DIRECT_APPROVAL_OR_QUEUE_TABLE_ACCESS';
 end if;
 if (select prosecdef from pg_proc where oid=fn) is not true
    or (select prosecdef from pg_proc where oid=trigger_fn) is not true then
   raise exception 'NEON_APPROVAL_RPC_OR_TRIGGER_NOT_SECURITY_DEFINER';
 end if;
 if not exists(select 1 from pg_proc p,unnest(p.proconfig) cfg where p.oid=trigger_fn and cfg in ('search_path=','search_path=""')) then
   raise exception 'NEON_APPROVAL_TRIGGER_SEARCH_PATH_NOT_EMPTY';
 end if;
end $$;

-- Register the immutable approval through the actual API login.
begin;
set local role executive_visuals_api_login;
select * from executive_visuals.register_video_generation_approval_v1(
 'a1111111-1111-4111-8111-111111111111'::uuid,
 'a2222222-2222-4222-8222-222222222222'::uuid,
 'a3333333-3333-4333-8333-333333333333'::uuid,
 'ci-approval-rpc-001','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
 '{"shots":[{"id":"storyboard-shot-001","storyboardShotId":"storyboard-shot-001","provider":"runway","model":"gen4.5","estimatedCostMicros":1000,"approvedMaxAmountMicros":1500}]}',
 'USD',1000,2000,array['bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb']
);
do $$
begin
 if (select count(*) from executive_visuals.get_video_generation_approval_v1(
  'a1111111-1111-4111-8111-111111111111'::uuid,
  'a2222222-2222-4222-8222-222222222222'::uuid,
  'a3333333-3333-4333-8333-333333333333'::uuid))<>1 then
  raise exception 'NEON_APPROVAL_OWNER_SCOPED_READ_FAILED';
 end if;
 if (select count(*) from executive_visuals.get_video_generation_approval_v1(
  'a1111111-1111-4111-8111-111111111111'::uuid,
  'a4444444-4444-4444-8444-444444444444'::uuid,
  'a3333333-3333-4333-8333-333333333333'::uuid))<>0 then
  raise exception 'NEON_APPROVAL_CROSS_TENANT_READ_LEAK';
 end if;
end $$;
reset role;

-- Simulate the trusted enqueue/link transaction, then exercise the same job-status transitions
-- used by the Neon worker. The trigger must persist private asset IDs and aggregate the parent.
update executive_visuals.video_generation_approvals
 set status='processing'
 where id='a1111111-1111-4111-8111-111111111111'::uuid;
insert into executive_visuals.jobs(
 id,owner_id,project_id,job_type,status,input,idempotency_key
) values(
 'a5555555-5555-4555-8555-555555555555'::uuid,
 'a2222222-2222-4222-8222-222222222222'::uuid,
 'a3333333-3333-4333-8333-333333333333'::uuid,
 'video.generate','queued',
 '{"provider":"runway","model":"gen4.5","requestHash":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","approvalRequestHash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","approvalId":"a1111111-1111-4111-8111-111111111111","shotIndex":0,"storyboardShotId":"storyboard-shot-001","estimated_cost":{"amount":0.0015,"currency":"USD"}}',
 'ci-approved-shot-job-001'
);
update executive_visuals.video_generation_approval_shots
 set job_id='a5555555-5555-4555-8555-555555555555'::uuid
 where approval_id='a1111111-1111-4111-8111-111111111111'::uuid and shot_index=0;
update executive_visuals.jobs
 set status='processing',lease_owner='ci-neon-worker',lease_token='a6666666-6666-4666-8666-666666666666'::uuid,
     lease_expires_at=clock_timestamp()+interval '5 minutes'
 where id='a5555555-5555-4555-8555-555555555555'::uuid;
update executive_visuals.jobs
 set status='succeeded',
     output='{"provider":"runway","model":"gen4.5","providerTaskId":"ci-provider-task-001","assetIds":["b5555555-5555-4555-8555-555555555555"],"actualAmount":0.001,"actualCredits":1,"currency":"USD","costEvidenceReference":"ci-cost-receipt-001"}'::jsonb,
     completed_at=clock_timestamp()
 where id='a5555555-5555-4555-8555-555555555555'::uuid;

-- The API read RPC now returns shot state and private asset references without direct table access.
set local role executive_visuals_api_login;
do $$
declare receipt record;
begin
 select * into receipt from executive_visuals.get_video_generation_approval_for_enqueue_v1(
  'a1111111-1111-4111-8111-111111111111'::uuid,
  'a2222222-2222-4222-8222-222222222222'::uuid);
 if receipt.approval->>'status'<>'completed' then raise exception 'NEON_APPROVAL_PARENT_COMPLETION_NOT_RECORDED'; end if;
 if receipt.shots->0->>'status'<>'succeeded' then raise exception 'NEON_APPROVAL_SHOT_SUCCESS_NOT_RECORDED'; end if;
 if receipt.shots->0->>'storyboard_shot_id'<>'storyboard-shot-001' then raise exception 'NEON_APPROVAL_STORYBOARD_LINEAGE_MISSING'; end if;
 if receipt.shots->0->>'provider_task_id'<>'ci-provider-task-001' then raise exception 'NEON_APPROVAL_PROVIDER_RECEIPT_MISSING'; end if;
 if receipt.shots->0->'output_asset_ids'->>0<>'b5555555-5555-4555-8555-555555555555' then raise exception 'NEON_APPROVAL_PRIVATE_ASSET_RECEIPT_MISSING'; end if;
 if receipt.shots->0->>'cost_evidence_reference'<>'ci-cost-receipt-001' then raise exception 'NEON_APPROVAL_COST_EVIDENCE_MISSING'; end if;
end $$;
reset role;
rollback;

select 'NEON_VIDEO_APPROVAL_SHOT_LIFECYCLE_OK' as verification;
