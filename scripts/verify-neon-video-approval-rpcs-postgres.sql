\set ON_ERROR_STOP on
do $$
declare
 fn regprocedure;
begin
 fn:=to_regprocedure('executive_visuals.register_video_generation_approval_v1(uuid,uuid,uuid,text,text,jsonb,text,bigint,bigint,text[])');
 if fn is null then raise exception 'NEON_APPROVAL_REGISTER_RPC_MISSING'; end if;
 if to_regprocedure('executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid)') is null then raise exception 'NEON_APPROVAL_GET_RPC_MISSING'; end if;
 if to_regprocedure('executive_visuals.get_video_generation_approval_for_enqueue_v1(uuid,uuid)') is null then raise exception 'NEON_APPROVAL_ENQUEUE_READ_RPC_MISSING'; end if;
 if to_regprocedure('executive_visuals.enqueue_approved_video_generation_v1(uuid,uuid,jsonb,integer)') is null then raise exception 'NEON_APPROVAL_ENQUEUE_RPC_MISSING'; end if;
 if not has_function_privilege('executive_visuals_api_login',fn,'execute') then raise exception 'NEON_API_CANNOT_REGISTER_APPROVAL'; end if;
 if has_function_privilege('public',fn,'execute') then raise exception 'NEON_APPROVAL_REGISTER_PUBLIC_EXECUTE'; end if;
 if not has_function_privilege('executive_visuals_worker_login',
   'executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid)','execute') then
   raise exception 'NEON_WORKER_CANNOT_READ_APPROVED_SHOT_SNAPSHOT';
 end if;
 if has_function_privilege('public',
   'executive_visuals.get_video_generation_approval_v1(uuid,uuid,uuid)','execute') then
   raise exception 'NEON_APPROVAL_SNAPSHOT_PUBLIC_EXECUTE';
 end if;
 if has_table_privilege('executive_visuals_worker_login','executive_visuals.video_generation_approvals','select')
    or has_table_privilege('executive_visuals_worker_login','executive_visuals.video_generation_approval_shots','select') then
   raise exception 'NEON_WORKER_HAS_DIRECT_APPROVAL_TABLE_READ';
 end if;
 if has_table_privilege('executive_visuals_api_login','executive_visuals.video_generation_approvals','select')
    or has_table_privilege('executive_visuals_api_login','executive_visuals.video_generation_approvals','insert')
    or has_table_privilege('executive_visuals_api_login','executive_visuals.video_generation_approval_shots','select')
    or has_table_privilege('executive_visuals_api_login','executive_visuals.video_generation_approval_shots','insert')
    or has_table_privilege('executive_visuals_api_login','executive_visuals.video_generation_budget_approvals','insert')
    or has_table_privilege('executive_visuals_api_login','executive_visuals.jobs','select') then
   raise exception 'NEON_API_HAS_DIRECT_APPROVAL_OR_QUEUE_TABLE_ACCESS';
 end if;
 if (select prosecdef from pg_proc where oid=fn) is not true then raise exception 'NEON_APPROVAL_REGISTER_NOT_SECURITY_DEFINER'; end if;
 if (select proconfig from pg_proc where oid=fn) is null
    or not exists(select 1 from pg_proc p, unnest(p.proconfig) cfg where p.oid=fn and cfg in ('search_path=','search_path=""')) then
   raise exception 'NEON_APPROVAL_REGISTER_SEARCH_PATH_NOT_EMPTY';
 end if;
end $$;

-- Execute owner-scoped registration and read RPCs under the actual API login.
begin;
set local role executive_visuals_api_login;
select * from executive_visuals.register_video_generation_approval_v1(
 'a1111111-1111-4111-8111-111111111111'::uuid,
 'a2222222-2222-4222-8222-222222222222'::uuid,
 'a3333333-3333-4333-8333-333333333333'::uuid,
 'ci-approval-rpc-001','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
 '{"shots":[{"provider":"runway","model":"gen4.5","estimatedCostMicros":1000,"approvedMaxAmountMicros":1500}]}',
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
 if (select jsonb_array_length(shots) from executive_visuals.get_video_generation_approval_for_enqueue_v1(
  'a1111111-1111-4111-8111-111111111111'::uuid,
  'a2222222-2222-4222-8222-222222222222'::uuid))<>1 then
  raise exception 'NEON_APPROVAL_SHOT_LEDGER_READ_FAILED';
 end if;
end $$;
reset role;
set local role executive_visuals_worker_login;
do $$
begin
 if (select count(*) from executive_visuals.get_video_generation_approval_v1(
  'a1111111-1111-4111-8111-111111111111'::uuid,
  'a2222222-2222-4222-8222-222222222222'::uuid,
  'a3333333-3333-4333-8333-333333333333'::uuid))<>1 then
  raise exception 'NEON_WORKER_APPROVED_SNAPSHOT_READ_FAILED';
 end if;
 if (select count(*) from executive_visuals.get_video_generation_approval_v1(
  'a1111111-1111-4111-8111-111111111111'::uuid,
  'a4444444-4444-4444-8444-444444444444'::uuid,
  'a3333333-3333-4333-8333-333333333333'::uuid))<>0 then
  raise exception 'NEON_WORKER_CROSS_TENANT_SNAPSHOT_LEAK';
 end if;
end $$;
reset role;
rollback;

select 'NEON_VIDEO_APPROVAL_SCOPED_RPCS_OK' as verification;
