\set ON_ERROR_STOP on

-- Real PostgreSQL acceptance for owner/project-scoped workflow asset RPCs.
-- This file runs only against the disposable PostgreSQL 17/18 CI service.
SET ROLE executive_visuals_api_login;
SELECT * FROM executive_visuals.register_workflow_asset_v1(
  '8c000000-0000-4000-8000-000000000001',
  '8a000000-0000-4000-8000-000000000001',
  '8b000000-0000-4000-8000-000000000001',
  '8a000000-0000-4000-8000-000000000001/8b000000-0000-4000-8000-000000000001/8c000000-0000-4000-8000-000000000001/tenant-a.mp4',
  'video/mp4', 12, repeat('a',64), 'tenant-a.mp4', '{"fixture":"batch-274"}'::jsonb
);
SELECT * FROM executive_visuals.register_workflow_asset_v1(
  '9c000000-0000-4000-8000-000000000001',
  '9a000000-0000-4000-8000-000000000001',
  '9b000000-0000-4000-8000-000000000001',
  '9a000000-0000-4000-8000-000000000001/9b000000-0000-4000-8000-000000000001/9c000000-0000-4000-8000-000000000001/tenant-b.mp4',
  'video/mp4', 12, repeat('b',64), 'tenant-b.mp4', '{"fixture":"batch-274"}'::jsonb
);
RESET ROLE;

SET ROLE executive_visuals_api_login;
DO $test$
DECLARE v_count integer;
BEGIN
  SELECT count(*) INTO v_count
  FROM executive_visuals.list_workflow_assets_v1(
    '8a000000-0000-4000-8000-000000000001',
    '8b000000-0000-4000-8000-000000000001', 50
  );
  IF v_count <> 1 THEN RAISE EXCEPTION 'TENANT_A_ASSET_LIST_SCOPE_FAILED'; END IF;

  SELECT count(*) INTO v_count
  FROM executive_visuals.list_workflow_assets_v1(
    '8a000000-0000-4000-8000-000000000001',
    '9b000000-0000-4000-8000-000000000001', 50
  );
  IF v_count <> 0 THEN RAISE EXCEPTION 'CROSS_PROJECT_ASSET_LIST_LEAK'; END IF;

  IF executive_visuals.get_workflow_asset_v1(
    '9c000000-0000-4000-8000-000000000001',
    '8a000000-0000-4000-8000-000000000001',
    '8b000000-0000-4000-8000-000000000001'
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'CROSS_TENANT_ASSET_GET_LEAK';
  END IF;

  IF executive_visuals.get_workflow_asset_v1(
    '8c000000-0000-4000-8000-000000000001',
    '8a000000-0000-4000-8000-000000000001',
    '8b000000-0000-4000-8000-000000000001'
  ) IS NULL THEN
    RAISE EXCEPTION 'TENANT_A_ASSET_GET_FAILED';
  END IF;

  IF has_table_privilege(current_user,'executive_visuals.workflow_assets','SELECT')
    OR has_table_privilege(current_user,'executive_visuals.workflow_runs','SELECT')
    OR has_table_privilege(current_user,'executive_visuals.workflow_node_runs','SELECT')
    OR has_table_privilege(current_user,'executive_visuals.workflow_cancellation_requests','SELECT')
    OR has_table_privilege(current_user,'executive_visuals.workflow_asset_upload_intents','SELECT') THEN
    RAISE EXCEPTION 'API_RUNTIME_ROLE_HAS_DIRECT_WORKFLOW_TABLE_READ';
  END IF;

  BEGIN
    EXECUTE 'SELECT count(*) FROM executive_visuals.workflow_assets';
    RAISE EXCEPTION 'API_RUNTIME_ROLE_DIRECT_ASSET_TABLE_READ_SUCCEEDED';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$test$;
RESET ROLE;

SET ROLE executive_visuals_worker_login;
DO $test$
BEGIN
  IF executive_visuals.get_workflow_asset_v1(
    '9c000000-0000-4000-8000-000000000001',
    '9a000000-0000-4000-8000-000000000001',
    '9b000000-0000-4000-8000-000000000001'
  ) IS NULL THEN
    RAISE EXCEPTION 'WORKER_TENANT_B_ASSET_GET_FAILED';
  END IF;

  IF executive_visuals.get_workflow_asset_v1(
    '9c000000-0000-4000-8000-000000000001',
    '8a000000-0000-4000-8000-000000000001',
    '8b000000-0000-4000-8000-000000000001'
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'WORKER_CROSS_TENANT_ASSET_GET_LEAK';
  END IF;

  IF has_table_privilege(current_user,'executive_visuals.workflow_assets','SELECT')
    OR has_table_privilege(current_user,'executive_visuals.workflow_runs','SELECT')
    OR has_table_privilege(current_user,'executive_visuals.workflow_node_runs','SELECT')
    OR has_table_privilege(current_user,'executive_visuals.workflow_cancellation_requests','SELECT')
    OR has_table_privilege(current_user,'executive_visuals.workflow_asset_upload_intents','SELECT')
    OR has_table_privilege(current_user,'executive_visuals.workflow_asset_upload_intents','DELETE') THEN
    RAISE EXCEPTION 'WORKER_RUNTIME_ROLE_HAS_DIRECT_WORKFLOW_TABLE_ACCESS';
  END IF;

  BEGIN
    EXECUTE 'SELECT count(*) FROM executive_visuals.workflow_asset_upload_intents';
    RAISE EXCEPTION 'WORKER_DIRECT_UPLOAD_INTENT_READ_SUCCEEDED';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$test$;
RESET ROLE;

DO $test$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_default_acl d
    JOIN pg_namespace n ON n.oid=d.defaclnamespace
    CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    WHERE d.defaclrole='executive_visuals_owner'::regrole
      AND n.nspname='executive_visuals'
      AND d.defaclobjtype='r'
      AND a.grantee IN ('executive_visuals_api_login'::regrole,'executive_visuals_worker_login'::regrole)
      AND a.privilege_type='SELECT'
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_DEFAULT_SELECT_GRANTS_REMAIN';
  END IF;
END;
$test$;

\echo 'Neon workflow asset tenant isolation and runtime ACL integration checks passed.'
