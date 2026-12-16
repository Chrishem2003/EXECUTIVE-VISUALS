-- Verifies default-deny RLS on every durable workflow runtime table.
-- A synthetic private asset proves runtime roles cannot read tables directly
-- but can use the SECURITY DEFINER owner/project-scoped asset RPC.
BEGIN;

DO $$
DECLARE
  expected text[] := ARRAY['workflow_assets','workflow_cancellation_requests','workflow_financial_quotes','workflow_node_runs','workflow_provider_budget_approvals','workflow_provider_budget_reservations','workflow_provider_cost_ledger','workflow_runs','workflow_dubbing_tasks','workflow_dubbing_webhook_inbox','workflow_asset_upload_reservations','workflow_video_translation_tasks','workflow_provider_operations'];
  missing text[];
  unsecured text[];
BEGIN
  SELECT array_agg(expected_table.table_name)
    INTO missing
    FROM unnest(expected) AS expected_table(table_name)
   WHERE to_regclass('executive_visuals.' || expected_table.table_name) IS NULL;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'WORKFLOW_RLS_TABLES_MISSING: %', array_to_string(missing, ',');
  END IF;

  SELECT array_agg(c.relname)
    INTO unsecured
    FROM pg_class c
    JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='executive_visuals'
     AND c.relkind='r'
     AND c.relname=ANY(expected)
     AND c.relrowsecurity IS NOT TRUE;
  IF unsecured IS NOT NULL THEN
    RAISE EXCEPTION 'WORKFLOW_RLS_NOT_ENABLED: %', array_to_string(unsecured, ',');
  END IF;
END;
$$;

INSERT INTO executive_visuals.workflow_assets(
  id,owner_id,project_id,object_path,media_type,byte_size,sha256,original_name
) VALUES (
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/cccccccc-cccc-4ccc-8ccc-cccccccccccc/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/rls-test.png',
  'image/png',1024,repeat('a',64),'rls-test.png'
);

SET LOCAL ROLE executive_visuals_api_login;
DO $$
DECLARE
  visible_count integer;
  scoped_asset jsonb;
BEGIN
  IF has_table_privilege(current_user,'executive_visuals.workflow_assets','SELECT') THEN
    SELECT count(*) INTO visible_count
      FROM executive_visuals.workflow_assets
     WHERE id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    IF visible_count<>0 THEN
      RAISE EXCEPTION 'WORKFLOW_RLS_API_DIRECT_READ_ALLOWED';
    END IF;
    IF row_security_active('executive_visuals.workflow_assets'::regclass) IS NOT TRUE THEN
      RAISE EXCEPTION 'WORKFLOW_RLS_API_NOT_ACTIVE';
    END IF;
  END IF;

  SELECT executive_visuals.get_workflow_asset_v1(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  ) INTO scoped_asset;
  IF scoped_asset IS NULL OR scoped_asset->>'id'<>'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' THEN
    RAISE EXCEPTION 'WORKFLOW_RLS_API_SCOPED_RPC_FAILED';
  END IF;

  IF executive_visuals.get_workflow_asset_v1(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'WORKFLOW_RLS_API_CROSS_OWNER_READ_ALLOWED';
  END IF;
END;
$$;
RESET ROLE;

SET LOCAL ROLE executive_visuals_worker_login;
DO $$
DECLARE
  visible_count integer;
  scoped_asset jsonb;
BEGIN
  IF has_table_privilege(current_user,'executive_visuals.workflow_assets','SELECT') THEN
    SELECT count(*) INTO visible_count
      FROM executive_visuals.workflow_assets
     WHERE id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    IF visible_count<>0 THEN
      RAISE EXCEPTION 'WORKFLOW_RLS_WORKER_DIRECT_READ_ALLOWED';
    END IF;
    IF row_security_active('executive_visuals.workflow_assets'::regclass) IS NOT TRUE THEN
      RAISE EXCEPTION 'WORKFLOW_RLS_WORKER_NOT_ACTIVE';
    END IF;
  END IF;

  SELECT executive_visuals.get_workflow_asset_v1(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  ) INTO scoped_asset;
  IF scoped_asset IS NULL OR scoped_asset->>'id'<>'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' THEN
    RAISE EXCEPTION 'WORKFLOW_RLS_WORKER_SCOPED_RPC_FAILED';
  END IF;
END;
$$;
RESET ROLE;

ROLLBACK;
