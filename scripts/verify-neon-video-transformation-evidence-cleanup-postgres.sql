-- Real PostgreSQL integration test for Batch 213 durable operator-evidence cleanup.
-- Runs only against the disposable CI database; all fixtures are rolled back.
begin;

do $function$
declare
 actor uuid := 'f3000001-3000-4000-8000-000000000001';
 receipt uuid := 'f3000002-3000-4000-8000-000000000002';
 evidence uuid := 'f3000003-3000-4000-8000-000000000003';
 cleanup_one uuid := 'f3000004-3000-4000-8000-000000000004';
 cleanup_two uuid := 'f3000005-3000-4000-8000-000000000005';
 cleanup_three uuid := 'f3000006-3000-4000-8000-000000000006';
 path_one text;
 path_two text;
 path_three text;
 first_receipt record;
 replay_receipt record;
 claimed record;
 state_value text;
 recovered_count integer;
 event_count integer;
begin
 path_one:=actor::text||'/operator-reviews/'||receipt::text||'/'||evidence::text||'.png';
 path_two:=actor::text||'/operator-reviews/'||receipt::text||'/'||'f3000007-3000-4000-8000-000000000007.pdf';
 path_three:=actor::text||'/operator-reviews/'||receipt::text||'/'||'f3000008-3000-4000-8000-000000000008.txt';

 if not has_function_privilege('executive_visuals_api_login','executive_visuals.enqueue_video_transform_operator_evidence_cleanup_v1(uuid,uuid,text,text)','EXECUTE')
  or has_function_privilege('executive_visuals_worker_login','executive_visuals.enqueue_video_transform_operator_evidence_cleanup_v1(uuid,uuid,text,text)','EXECUTE') then
  raise exception 'API enqueue least-privilege grants are invalid';
 end if;
 if not has_function_privilege('executive_visuals_worker_login','executive_visuals.claim_video_transform_operator_evidence_cleanup_v1(text,integer)','EXECUTE')
  or not has_function_privilege('executive_visuals_worker_login','executive_visuals.complete_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid)','EXECUTE')
  or not has_function_privilege('executive_visuals_worker_login','executive_visuals.fail_video_transform_operator_evidence_cleanup_v1(uuid,text,uuid,text,integer)','EXECUTE')
  or not has_function_privilege('executive_visuals_worker_login','executive_visuals.recover_video_transform_operator_evidence_cleanup_v1(integer)','EXECUTE') then
  raise exception 'Worker cleanup RPC grants are incomplete';
 end if;
 if has_function_privilege('executive_visuals_api_login','executive_visuals.claim_video_transform_operator_evidence_cleanup_v1(text,integer)','EXECUTE')
  or has_table_privilege('executive_visuals_api_login','executive_visuals.video_transformation_operator_evidence_cleanup','SELECT')
  or has_table_privilege('executive_visuals_worker_login','executive_visuals.video_transformation_operator_evidence_cleanup','SELECT') then
  raise exception 'Cleanup queue direct access or worker/API role isolation is invalid';
 end if;

 select * into first_receipt from executive_visuals.enqueue_video_transform_operator_evidence_cleanup_v1(cleanup_one,actor,path_one,'NEON_STORAGE_HTTP_503');
 select * into replay_receipt from executive_visuals.enqueue_video_transform_operator_evidence_cleanup_v1(cleanup_two,actor,path_one,'REPLAYED_ENQUEUE');
 if first_receipt.cleanup_id<>replay_receipt.cleanup_id or first_receipt.state<>'pending' then
  raise exception 'Cleanup enqueue is not idempotent by object path';
 end if;

 select * into claimed from executive_visuals.claim_video_transform_operator_evidence_cleanup_v1('ci-evidence-cleaner',60);
 if claimed.cleanup_id<>first_receipt.cleanup_id or claimed.attempts<>1 or claimed.lease_token is null then
  raise exception 'Cleanup claim did not return the expected fenced lease';
 end if;
 if executive_visuals.complete_video_transform_operator_evidence_cleanup_v1(claimed.cleanup_id,'ci-evidence-cleaner',gen_random_uuid()) then
  raise exception 'A mismatched cleanup lease token completed work';
 end if;
 if not executive_visuals.complete_video_transform_operator_evidence_cleanup_v1(claimed.cleanup_id,'ci-evidence-cleaner',claimed.lease_token) then
  raise exception 'A valid cleanup lease could not complete';
 end if;
 if executive_visuals.complete_video_transform_operator_evidence_cleanup_v1(claimed.cleanup_id,'ci-evidence-cleaner',claimed.lease_token) then
  raise exception 'A cleanup lease completed twice';
 end if;
 select count(*) into event_count from executive_visuals.video_transformation_operator_evidence_cleanup_events
  where cleanup_id=first_receipt.cleanup_id and event_type in ('enqueued','claimed','deleted');
 if event_count<>3 then raise exception 'Cleanup attempt journal is incomplete'; end if;

 select * into first_receipt from executive_visuals.enqueue_video_transform_operator_evidence_cleanup_v1(cleanup_three,actor,path_two,'TEST_RETRY_LIMIT');
 update executive_visuals.video_transformation_operator_evidence_cleanup set max_attempts=1 where id=first_receipt.cleanup_id;
 select * into claimed from executive_visuals.claim_video_transform_operator_evidence_cleanup_v1('ci-evidence-cleaner',60);
 if claimed.cleanup_id<>first_receipt.cleanup_id then raise exception 'Retry fixture was not claimed'; end if;
 state_value:=executive_visuals.fail_video_transform_operator_evidence_cleanup_v1(
  claimed.cleanup_id,'ci-evidence-cleaner',claimed.lease_token,'NEON_STORAGE_HTTP_503',30);
 if state_value<>'dead_letter' then raise exception 'Exhausted cleanup attempts did not dead-letter'; end if;

 select * into first_receipt from executive_visuals.enqueue_video_transform_operator_evidence_cleanup_v1(
  'f3000009-3000-4000-8000-000000000009',actor,path_three,'TEST_EXPIRED_LEASE');
 select * into claimed from executive_visuals.claim_video_transform_operator_evidence_cleanup_v1('ci-evidence-cleaner',60);
 if claimed.cleanup_id<>first_receipt.cleanup_id then raise exception 'Lease recovery fixture was not claimed'; end if;
 update executive_visuals.video_transformation_operator_evidence_cleanup
  set lease_expires_at=clock_timestamp()-interval '1 second' where id=claimed.cleanup_id;
 recovered_count:=executive_visuals.recover_video_transform_operator_evidence_cleanup_v1(10);
 if recovered_count<>1 then raise exception 'Expired cleanup lease was not recovered'; end if;
 select * into claimed from executive_visuals.claim_video_transform_operator_evidence_cleanup_v1('ci-evidence-cleaner',60);
 if claimed.cleanup_id<>first_receipt.cleanup_id then raise exception 'Recovered cleanup task was not claimable'; end if;
 if not executive_visuals.complete_video_transform_operator_evidence_cleanup_v1(claimed.cleanup_id,'ci-evidence-cleaner',claimed.lease_token) then
  raise exception 'Recovered cleanup task did not complete with its new lease';
 end if;

 begin
  perform * from executive_visuals.enqueue_video_transform_operator_evidence_cleanup_v1(
   'f3000010-3000-4000-8000-000000000010','f3000011-3000-4000-8000-000000000011',path_three,'CROSS_ACTOR_PATH');
  raise exception 'Expected cross-actor cleanup path rejection';
 exception when others then
  if sqlerrm='Expected cross-actor cleanup path rejection' then raise; end if;
 end;
end;
$function$;

rollback;
