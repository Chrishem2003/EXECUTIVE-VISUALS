\set ON_ERROR_STOP on

DO $$
DECLARE
  fn record;
BEGIN
  IF to_regclass('executive_visuals.video_transformation_plans') IS NULL
     OR to_regclass('executive_visuals.video_transformation_tasks') IS NULL
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns
       WHERE table_schema='executive_visuals' AND table_name='video_transformation_plans' AND column_name='keyframes') THEN
    RAISE EXCEPTION 'BATCH_190_TRANSFORMATION_TABLES_MISSING';
  END IF;

  IF has_table_privilege('executive_visuals_api_login','executive_visuals.video_transformation_plans','SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('executive_visuals_api_login','executive_visuals.video_transformation_tasks','SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('executive_visuals_worker_login','executive_visuals.video_transformation_plans','SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('executive_visuals_worker_login','executive_visuals.video_transformation_tasks','SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'BATCH_190_DIRECT_TABLE_ACCESS_MUST_REMAIN_DENIED';
  END IF;

  IF NOT has_function_privilege('executive_visuals_api_login',
    'executive_visuals.create_video_transformation_plan_v1(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,boolean,boolean,text,text)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_api_login',
    'executive_visuals.create_video_transformation_plan_v2(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,jsonb,boolean,boolean,text,text)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_api_login',
    'executive_visuals.approve_video_transformation_plan_v2(uuid,uuid,bigint,bigint,text,text,text,bigint,bigint,text,bigint)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_api_login',
    'executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_api_login',
    'executive_visuals.list_video_transformation_plans_v1(uuid,uuid)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.get_video_transformation_plan_v1(uuid,uuid,uuid)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.reserve_video_transformation_task_v1(uuid,text,uuid,uuid,uuid,uuid,text)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.transition_video_transformation_task_v1(uuid,uuid,text,uuid,text,text,text,text,text,text,text)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.succeed_video_transformation_task_v1(uuid,uuid,text,uuid,uuid,bigint,text,text,text)','EXECUTE') THEN
    RAISE EXCEPTION 'BATCH_190_REQUIRED_RUNTIME_RPC_GRANTS_MISSING';
  END IF;

  IF has_function_privilege('executive_visuals_api_login',
    'executive_visuals.reserve_video_transformation_task_v1(uuid,text,uuid,uuid,uuid,uuid,text)','EXECUTE')
    OR has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.create_video_transformation_plan_v2(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,jsonb,boolean,boolean,text,text)','EXECUTE')
    OR has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text)','EXECUTE')
    OR has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.list_video_transformation_plans_v1(uuid,uuid)','EXECUTE')
    OR has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.create_video_transformation_plan_v1(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,boolean,boolean,text,text)','EXECUTE')
    OR EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
      WHERE n.nspname='executive_visuals' AND p.proname IN ('create_video_transformation_plan_v1','create_video_transformation_plan_v2',
        'approve_video_transformation_plan_v1','get_video_transformation_plan_v1','list_video_transformation_plans_v1')
        AND acl.grantee=0 AND acl.privilege_type='EXECUTE'
    ) THEN
    RAISE EXCEPTION 'BATCH_190_RUNTIME_RPC_PRIVILEGE_BOUNDARY_INVALID';
  END IF;

  FOR fn IN
    SELECT p.proname, p.proconfig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='executive_visuals'
      AND p.proname IN (
        'create_video_transformation_plan_v1','create_video_transformation_plan_v2','approve_video_transformation_plan_v1',
        'get_video_transformation_plan_v1','list_video_transformation_plans_v1','reserve_video_transformation_task_v1',
        'transition_video_transformation_task_v1','succeed_video_transformation_task_v1',
        'get_video_transformation_task_v1'
      )
  LOOP
    IF fn.proconfig IS NULL OR NOT EXISTS (
      SELECT 1 FROM unnest(fn.proconfig) setting WHERE setting LIKE 'search_path=pg_catalog%'
    ) THEN
      RAISE EXCEPTION 'BATCH_190_FUNCTION_SEARCH_PATH_NOT_PINNED: %', fn.proname;
    END IF;
  END LOOP;

  IF to_regclass('executive_visuals.video_transformation_financial_reservations') IS NULL
     OR to_regclass('executive_visuals.video_transformation_cost_ledger') IS NULL
     OR to_regclass('executive_visuals.video_transformation_settlement_receipts') IS NULL
     OR to_regprocedure('executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,uuid,text,text,text,text,bigint,bigint,text,jsonb)') IS NULL
     OR to_regprocedure('executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,jsonb)') IS NULL
     OR to_regprocedure('executive_visuals.release_unsubmitted_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb)') IS NULL
     OR to_regprocedure('executive_visuals.record_video_transformation_terminal_cost_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,jsonb)') IS NULL
     OR to_regprocedure('executive_visuals.release_zero_cost_failed_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb)') IS NULL
     OR to_regprocedure('executive_visuals.get_video_transformation_failure_reconciliation_readiness_v1()') IS NULL THEN
    RAISE EXCEPTION 'BATCH_200_TRANSFORMATION_FINANCIAL_SCHEMA_MISSING';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='video_transformation_financial_reservations_state_check'
       AND pg_get_constraintdef(oid) LIKE '%cost_recorded%')
     OR NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='executive_visuals'
       AND indexname='ev_video_transform_receipt_job_action_uq')
     OR NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='executive_visuals'
       AND indexname='ev_video_transform_receipt_reservation_action_uq') THEN
    RAISE EXCEPTION 'BATCH_201_FAILED_TASK_RECEIPT_SCHEMA_INVALID';
  END IF;

  IF has_table_privilege('executive_visuals_api_login','executive_visuals.video_transformation_financial_reservations','SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('executive_visuals_worker_login','executive_visuals.video_transformation_financial_reservations','SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('executive_visuals_api_login','executive_visuals.video_transformation_cost_ledger','SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('executive_visuals_worker_login','executive_visuals.video_transformation_cost_ledger','SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('executive_visuals_api_login','executive_visuals.video_transformation_settlement_receipts','SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('executive_visuals_worker_login','executive_visuals.video_transformation_settlement_receipts','SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'BATCH_200_FINANCIAL_TABLE_DIRECT_ACCESS_MUST_REMAIN_DENIED';
  END IF;

  IF NOT has_function_privilege('executive_visuals_worker_login',
       'executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,uuid,text,text,text,text,bigint,bigint,text,jsonb)','EXECUTE')
     OR NOT has_function_privilege('executive_visuals_worker_login',
       'executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,jsonb)','EXECUTE')
     OR NOT has_function_privilege('executive_visuals_worker_login',
       'executive_visuals.release_unsubmitted_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb)','EXECUTE')
     OR NOT has_function_privilege('executive_visuals_worker_login',
       'executive_visuals.record_video_transformation_terminal_cost_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,jsonb)','EXECUTE')
     OR NOT has_function_privilege('executive_visuals_worker_login',
       'executive_visuals.release_zero_cost_failed_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb)','EXECUTE')
     OR has_function_privilege('executive_visuals_api_login',
       'executive_visuals.record_video_transformation_terminal_cost_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,jsonb)','EXECUTE')
     OR has_function_privilege('executive_visuals_api_login',
       'executive_visuals.release_zero_cost_failed_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb)','EXECUTE')
     OR NOT has_function_privilege('executive_visuals_worker_login',
       'executive_visuals.get_video_transformation_failure_reconciliation_readiness_v1()','EXECUTE')
     OR has_function_privilege('executive_visuals_api_login',
       'executive_visuals.get_video_transformation_failure_reconciliation_readiness_v1()','EXECUTE')
     OR has_function_privilege('executive_visuals_api_login',
       'executive_visuals.reserve_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,uuid,text,text,text,text,bigint,bigint,text,jsonb)','EXECUTE')
     OR has_function_privilege('executive_visuals_api_login',
       'executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,jsonb)','EXECUTE')
     OR has_function_privilege('executive_visuals_api_login',
       'executive_visuals.release_unsubmitted_video_transformation_credits_v1(uuid,text,uuid,uuid,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'BATCH_200_FINANCIAL_RPC_PRIVILEGE_BOUNDARY_INVALID';
  END IF;

  FOR fn IN
    SELECT p.proname,p.proconfig FROM pg_proc p
    JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='executive_visuals'
      AND p.proname IN ('reserve_video_transformation_customer_credits_v1',
        'settle_video_transformation_customer_credits_v1','release_unsubmitted_video_transformation_credits_v1',
        'record_video_transformation_terminal_cost_v1','release_zero_cost_failed_video_transformation_credits_v1',
        'get_video_transformation_financial_readiness_v1','get_video_transformation_failure_reconciliation_readiness_v1')
  LOOP
    IF fn.proconfig IS NULL OR NOT EXISTS (
      SELECT 1 FROM unnest(fn.proconfig) setting WHERE setting LIKE 'search_path=pg_catalog%'
    ) THEN
      RAISE EXCEPTION 'BATCH_200_FINANCIAL_FUNCTION_SEARCH_PATH_NOT_PINNED: %',fn.proname;
    END IF;
  END LOOP;

  RAISE NOTICE 'Batches 190/200/201 transformation schema, keyframe lifecycle, wallet reservations, terminal provider-cost receipts, zero-cost release, least-privilege RPC grants and pinned search paths verified.';
END $$;


DO $$
BEGIN
 IF NOT EXISTS (
   SELECT 1 FROM information_schema.columns
   WHERE table_schema='executive_visuals' AND table_name='video_transformation_plans'
    AND column_name='approved_customer_credits'
 ) OR NOT EXISTS (
   SELECT 1 FROM information_schema.columns
   WHERE table_schema='executive_visuals' AND table_name='video_transformation_plans'
    AND column_name='customer_credit_policy_version'
 ) OR NOT EXISTS (
   SELECT 1 FROM information_schema.columns
   WHERE table_schema='executive_visuals' AND table_name='video_transformation_plans'
    AND column_name='customer_credits_per_usd'
 ) THEN
  RAISE EXCEPTION 'BATCH_208_APPROVAL_CREDIT_SNAPSHOT_COLUMNS_MISSING';
 END IF;
 IF NOT has_function_privilege('executive_visuals_api_login',
   'executive_visuals.approve_video_transformation_plan_v2(uuid,uuid,bigint,bigint,text,text,text,bigint,bigint,text,bigint)','EXECUTE')
  OR has_function_privilege('executive_visuals_api_login',
   'executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text)','EXECUTE') THEN
  RAISE EXCEPTION 'BATCH_208_APPROVAL_RPC_PRIVILEGE_BOUNDARY_INVALID';
 END IF;
 IF NOT EXISTS (
   SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='executive_visuals' AND c.relname='video_transformation_financial_reservations'
    AND t.tgname='ev_transform_credit_quote_snapshot_guard' AND NOT t.tgisinternal
 ) THEN
  RAISE EXCEPTION 'BATCH_208_RESERVATION_SNAPSHOT_GUARD_MISSING';
 END IF;
 RAISE NOTICE 'Batch 208 approval-time customer-credit snapshot and reservation guard verified.';
END $$;
