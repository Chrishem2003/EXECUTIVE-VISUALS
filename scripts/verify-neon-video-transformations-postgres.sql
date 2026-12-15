\set ON_ERROR_STOP on

DO $$
DECLARE
  fn record;
  transition_definition text;
BEGIN
  IF to_regclass('executive_visuals.video_transformation_plans') IS NULL
     OR to_regclass('executive_visuals.video_transformation_tasks') IS NULL THEN
    RAISE EXCEPTION 'BATCH_190_TRANSFORMATION_TABLES_MISSING';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_attribute
    WHERE attrelid=to_regclass('executive_visuals.video_transformation_tasks')
      AND attname='provider_submitted_at' AND NOT attisdropped) THEN
    RAISE EXCEPTION 'BATCH_214_PROVIDER_SUBMISSION_TIMESTAMP_MISSING';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_constraint
    WHERE conname='ev_video_transform_provider_submitted_at_check'
      AND conrelid=to_regclass('executive_visuals.video_transformation_tasks')) THEN
    RAISE EXCEPTION 'BATCH_214_PROVIDER_SUBMISSION_TIMESTAMP_CONSTRAINT_MISSING';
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
    'executive_visuals.transition_video_transformation_task_v1(uuid,uuid,text,uuid,text,text,text,text,text,text,text,timestamptz)','EXECUTE')
    OR NOT has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.succeed_video_transformation_task_v1(uuid,uuid,text,uuid,uuid,bigint,text,text,text)','EXECUTE')
    OR has_function_privilege('executive_visuals_worker_login',
    'executive_visuals.transition_video_transformation_task_v1(uuid,uuid,text,uuid,text,text,text,text,text,text,text)','EXECUTE') THEN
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

  SELECT lower(pg_get_functiondef(to_regprocedure(
    'executive_visuals.transition_video_transformation_task_v1(uuid,uuid,text,uuid,text,text,text,text,text,text,text,timestamptz)'
  ))) INTO transition_definition;
  IF transition_definition IS NULL
     OR position('interval ''5 minutes''' IN transition_definition)=0
     OR position('interval ''1 minute''' IN transition_definition)=0
     OR position('t.provider_submitted_at<>p_provider_submitted_at' IN transition_definition)=0
     OR position('provider_submitted_at=case when p_next_state=''submitted''' IN transition_definition)=0 THEN
    RAISE EXCEPTION 'BATCH_214_PROVIDER_SUBMISSION_TIMESTAMP_GUARDS_MISSING';
  END IF;

  RAISE NOTICE 'Batch 190 transformation schema, least-privilege RPC grants, pinned search paths and Batch 214 timestamp guards verified.';
END $$;
