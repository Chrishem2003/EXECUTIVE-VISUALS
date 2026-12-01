\set ON_ERROR_STOP on

DO $$
DECLARE
  fn record;
BEGIN
  IF to_regclass('executive_visuals.video_transformation_plans') IS NULL
     OR to_regclass('executive_visuals.video_transformation_tasks') IS NULL THEN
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
    'executive_visuals.approve_video_transformation_plan_v1(uuid,uuid,bigint,bigint,text,text,text)','EXECUTE')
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
    'executive_visuals.create_video_transformation_plan_v1(uuid,uuid,uuid,uuid,text,text,integer,jsonb,jsonb,boolean,boolean,text,text)','EXECUTE')
    OR EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
      WHERE n.nspname='executive_visuals' AND p.proname='create_video_transformation_plan_v1'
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
        'create_video_transformation_plan_v1','approve_video_transformation_plan_v1',
        'get_video_transformation_plan_v1','reserve_video_transformation_task_v1',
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


  IF to_regclass('executive_visuals.video_transformation_credit_policies') IS NULL
     OR to_regclass('executive_visuals.video_transformation_financial_reservations') IS NULL
     OR to_regclass('executive_visuals.video_transformation_customer_settlements') IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema='executive_visuals' AND table_name='video_transformation_tasks'
         AND column_name='submitted_at' AND data_type='timestamp with time zone'
     ) THEN
    RAISE EXCEPTION 'BATCH_200_TRANSFORMATION_FINANCIAL_TABLES_OR_SUBMISSION_TIMESTAMP_MISSING';
  END IF;

  IF has_table_privilege('executive_visuals_api_login','executive_visuals.video_transformation_credit_policies','SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('executive_visuals_worker_login','executive_visuals.video_transformation_credit_policies','SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('executive_visuals_api_login','executive_visuals.video_transformation_financial_reservations','SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('executive_visuals_worker_login','executive_visuals.video_transformation_financial_reservations','SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('executive_visuals_api_login','executive_visuals.video_transformation_customer_settlements','SELECT,INSERT,UPDATE,DELETE')
     OR has_table_privilege('executive_visuals_worker_login','executive_visuals.video_transformation_customer_settlements','SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'BATCH_200_TRANSFORMATION_FINANCIAL_DIRECT_TABLE_ACCESS_MUST_REMAIN_DENIED';
  END IF;

  IF NOT has_function_privilege('executive_visuals_api_login',
      'executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean)','EXECUTE')
     OR NOT has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid)','EXECUTE')
     OR NOT has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.settle_video_transformation_customer_credits_v1(uuid,uuid,text,uuid,text,bigint,text,jsonb)','EXECUTE')
     OR NOT has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.release_video_transformation_financials_v1(uuid,uuid,text,uuid,jsonb)','EXECUTE')
     OR NOT has_function_privilege('executive_visuals_api_login',
      'executive_visuals.get_video_transformation_task_v1(uuid,uuid,uuid)','EXECUTE')
     OR NOT has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.get_video_transformation_task_v1(uuid,uuid,uuid)','EXECUTE')
     OR NOT has_function_privilege('executive_visuals_api_login',
      'executive_visuals.get_video_transformation_financial_readiness_v1()','EXECUTE')
     OR NOT has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.get_video_transformation_financial_readiness_v1()','EXECUTE') THEN
    RAISE EXCEPTION 'BATCH_200_TRANSFORMATION_FINANCIAL_RPC_GRANTS_MISSING';
  END IF;

  IF has_function_privilege('executive_visuals_api_login',
      'executive_visuals.reserve_video_transformation_financials_v1(uuid,uuid,text,uuid)','EXECUTE')
     OR has_function_privilege('executive_visuals_worker_login',
      'executive_visuals.configure_video_transformation_credit_policy_v1(uuid,uuid,text,text,text,text,numeric,bigint,boolean)','EXECUTE')
     OR EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
      WHERE n.nspname='executive_visuals'
       AND p.proname IN ('reserve_video_transformation_financials_v1','settle_video_transformation_customer_credits_v1',
        'release_video_transformation_financials_v1','configure_video_transformation_credit_policy_v1',
        'get_video_transformation_financial_readiness_v1')
       AND acl.grantee=0 AND acl.privilege_type='EXECUTE'
     ) THEN
    RAISE EXCEPTION 'BATCH_200_TRANSFORMATION_FINANCIAL_PRIVILEGE_BOUNDARY_INVALID';
  END IF;

  FOR fn IN
    SELECT p.proname,p.proconfig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='executive_visuals' AND p.proname IN (
      'configure_video_transformation_credit_policy_v1','reserve_video_transformation_financials_v1',
      'settle_video_transformation_customer_credits_v1','release_video_transformation_financials_v1',
      'get_video_transformation_financial_readiness_v1'
    )
  LOOP
    IF fn.proconfig IS NULL OR NOT EXISTS (
      SELECT 1 FROM unnest(fn.proconfig) setting WHERE setting LIKE 'search_path=pg_catalog%'
    ) THEN RAISE EXCEPTION 'BATCH_200_TRANSFORMATION_FINANCIAL_SEARCH_PATH_INVALID: %',fn.proname; END IF;
  END LOOP;
  RAISE NOTICE 'Batch 200 transformation financial controls, least-privilege RPC grants and pinned search paths verified.';
END $$;
