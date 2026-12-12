BEGIN;

-- These internal workflow tables contain tenant-scoped execution and asset
-- metadata. Runtime roles must access them through owner/project-scoped
-- SECURITY DEFINER RPCs, never by direct table reads.
REVOKE SELECT ON TABLE
  executive_visuals.workflow_assets,
  executive_visuals.workflow_runs,
  executive_visuals.workflow_node_runs,
  executive_visuals.workflow_cancellation_requests
FROM executive_visuals_api_login, executive_visuals_worker_login;

-- Prevent future internal tables in this schema from inheriting broad runtime
-- SELECT grants. Existing non-workflow tables retain their current ACLs.
ALTER DEFAULT PRIVILEGES FOR ROLE executive_visuals_owner IN SCHEMA executive_visuals
  REVOKE SELECT ON TABLES FROM executive_visuals_api_login, executive_visuals_worker_login;

DO $migration$
DECLARE
  v_table text;
  v_role text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'executive_visuals.workflow_assets',
    'executive_visuals.workflow_runs',
    'executive_visuals.workflow_node_runs',
    'executive_visuals.workflow_cancellation_requests'
  ] LOOP
    FOREACH v_role IN ARRAY ARRAY[
      'executive_visuals_api_login',
      'executive_visuals_worker_login'
    ] LOOP
      IF has_table_privilege(v_role, v_table, 'SELECT') THEN
        RAISE EXCEPTION 'WORKFLOW_INTERNAL_TABLE_READ_NOT_REVOKED: % %', v_role, v_table;
      END IF;
    END LOOP;
  END LOOP;
  IF EXISTS (
    SELECT 1
    FROM pg_default_acl d
    JOIN pg_namespace n ON n.oid = d.defaclnamespace
    CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    WHERE d.defaclrole = 'executive_visuals_owner'::regrole
      AND n.nspname = 'executive_visuals'
      AND d.defaclobjtype = 'r'
      AND a.grantee IN ('executive_visuals_api_login'::regrole, 'executive_visuals_worker_login'::regrole)
      AND a.privilege_type = 'SELECT'
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_DEFAULT_TABLE_READ_NOT_REVOKED';
  END IF;
END;
$migration$;

COMMIT;
