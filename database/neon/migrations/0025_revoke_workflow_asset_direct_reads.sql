BEGIN;

-- Asset rows contain tenant identity and private object paths. Application and
-- worker roles must use the owner/project-scoped SECURITY DEFINER RPCs rather
-- than querying the underlying table directly.
REVOKE SELECT ON TABLE executive_visuals.workflow_assets
  FROM executive_visuals_api_login, executive_visuals_worker_login;

DO $migration$
BEGIN
  IF has_table_privilege(
    'executive_visuals_api_login',
    'executive_visuals.workflow_assets',
    'SELECT'
  ) OR has_table_privilege(
    'executive_visuals_worker_login',
    'executive_visuals.workflow_assets',
    'SELECT'
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_DIRECT_TABLE_READ_NOT_REVOKED';
  END IF;
END;
$migration$;

COMMIT;
