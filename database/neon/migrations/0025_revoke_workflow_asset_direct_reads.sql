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
END;
$migration$;

COMMIT;
