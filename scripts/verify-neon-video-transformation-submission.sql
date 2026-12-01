\set ON_ERROR_STOP on
DO $$
DECLARE
 fn record;
BEGIN
 IF to_regclass('executive_visuals.video_transformation_submission_receipts') IS NULL
  OR to_regclass('executive_visuals.video_transformation_submission_conflicts') IS NULL
  OR NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='executive_visuals' AND table_name='video_transformation_submission_conflicts' AND column_name='conflicting_task_id')
  OR to_regprocedure('executive_visuals.begin_video_transformation_submission_v1(uuid,uuid,text,uuid,uuid,uuid,text,text,text)') IS NULL
  OR to_regprocedure('executive_visuals.record_video_transformation_provider_receipt_v1(uuid,uuid,text,uuid,uuid,uuid,text,text)') IS NULL
  OR to_regprocedure('executive_visuals.get_video_transformation_submission_receipt_v1(uuid,uuid,text,uuid,uuid,uuid)') IS NULL
  OR to_regprocedure('executive_visuals.mark_video_transformation_submission_unknown_v1(uuid,uuid,text,uuid,uuid,uuid,text)') IS NULL
  OR to_regprocedure('executive_visuals.reject_video_transformation_submission_v1(uuid,uuid,text,uuid,uuid,uuid,text)') IS NULL
  OR to_regprocedure('executive_visuals.get_video_transformation_submission_readiness_v1()') IS NULL THEN
  RAISE EXCEPTION 'BATCH_202_SUBMISSION_SCHEMA_MISSING';
 END IF;
 IF has_table_privilege('executive_visuals_api_login','executive_visuals.video_transformation_submission_receipts','SELECT,INSERT,UPDATE,DELETE')
  OR has_table_privilege('executive_visuals_api_login','executive_visuals.video_transformation_submission_conflicts','SELECT,INSERT,UPDATE,DELETE')
  OR has_table_privilege('executive_visuals_worker_login','executive_visuals.video_transformation_submission_conflicts','SELECT,INSERT,UPDATE,DELETE')
  OR has_table_privilege('executive_visuals_worker_login','executive_visuals.video_transformation_submission_receipts','SELECT,INSERT,UPDATE,DELETE') THEN
  RAISE EXCEPTION 'BATCH_202_SUBMISSION_TABLE_DIRECT_ACCESS_MUST_REMAIN_DENIED';
 END IF;
 IF NOT has_function_privilege('executive_visuals_worker_login',
   'executive_visuals.begin_video_transformation_submission_v1(uuid,uuid,text,uuid,uuid,uuid,text,text,text)','EXECUTE')
  OR NOT has_function_privilege('executive_visuals_worker_login',
   'executive_visuals.record_video_transformation_provider_receipt_v1(uuid,uuid,text,uuid,uuid,uuid,text,text)','EXECUTE')
  OR NOT has_function_privilege('executive_visuals_worker_login',
   'executive_visuals.get_video_transformation_submission_receipt_v1(uuid,uuid,text,uuid,uuid,uuid)','EXECUTE')
  OR NOT has_function_privilege('executive_visuals_worker_login',
   'executive_visuals.mark_video_transformation_submission_unknown_v1(uuid,uuid,text,uuid,uuid,uuid,text)','EXECUTE')
  OR NOT has_function_privilege('executive_visuals_worker_login',
   'executive_visuals.reject_video_transformation_submission_v1(uuid,uuid,text,uuid,uuid,uuid,text)','EXECUTE')
  OR has_function_privilege('executive_visuals_api_login',
   'executive_visuals.begin_video_transformation_submission_v1(uuid,uuid,text,uuid,uuid,uuid,text,text,text)','EXECUTE')
  OR has_function_privilege('executive_visuals_api_login',
   'executive_visuals.record_video_transformation_provider_receipt_v1(uuid,uuid,text,uuid,uuid,uuid,text,text)','EXECUTE')
  OR has_function_privilege('executive_visuals_api_login',
   'executive_visuals.get_video_transformation_submission_receipt_v1(uuid,uuid,text,uuid,uuid,uuid)','EXECUTE') THEN
  RAISE EXCEPTION 'BATCH_202_SUBMISSION_RPC_PRIVILEGE_BOUNDARY_INVALID';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_indexes WHERE schemaname='executive_visuals' AND indexname='ev_transform_submission_provider_task_uq')
  OR NOT EXISTS(SELECT 1 FROM pg_indexes WHERE schemaname='executive_visuals' AND indexname='video_transformation_submission_receipts_job_id_key')
  OR NOT EXISTS(SELECT 1 FROM pg_indexes WHERE schemaname='executive_visuals' AND indexname='video_transformation_submission_receipts_task_id_key') THEN
  RAISE EXCEPTION 'BATCH_202_SUBMISSION_UNIQUENESS_CONSTRAINTS_MISSING';
 END IF;
 FOR fn IN SELECT p.proname,p.proconfig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='executive_visuals' AND p.proname IN (
   'begin_video_transformation_submission_v1','record_video_transformation_provider_receipt_v1',
   'get_video_transformation_submission_receipt_v1','mark_video_transformation_submission_unknown_v1','reject_video_transformation_submission_v1',
   'get_video_transformation_submission_readiness_v1')
 LOOP
  IF fn.proconfig IS NULL OR NOT EXISTS(SELECT 1 FROM unnest(fn.proconfig) setting WHERE setting LIKE 'search_path=pg_catalog%') THEN
   RAISE EXCEPTION 'BATCH_202_SUBMISSION_FUNCTION_SEARCH_PATH_NOT_PINNED: %',fn.proname;
  END IF;
 END LOOP;
 IF position('pg_advisory_xact_lock' in pg_get_functiondef(
   'executive_visuals.record_video_transformation_provider_receipt_v1(uuid,uuid,text,uuid,uuid,uuid,text,text)'::regprocedure))=0
  OR position('pg_advisory_xact_lock' in pg_get_functiondef(
   'executive_visuals.record_video_transformation_provider_receipt_v1(uuid,uuid,text,uuid,uuid,uuid,text,text)'::regprocedure)) >
   position('select * into conflicting' in pg_get_functiondef(
   'executive_visuals.record_video_transformation_provider_receipt_v1(uuid,uuid,text,uuid,uuid,uuid,text,text)'::regprocedure)) THEN
  RAISE EXCEPTION 'BATCH_202_PROVIDER_RECEIPT_CONCURRENCY_GUARD_MISSING';
 END IF;
 RAISE NOTICE 'Batch 202 durable provider submission identity, unique usage tags, provider task binding, least privilege and pinned search paths verified.';
END $$;
