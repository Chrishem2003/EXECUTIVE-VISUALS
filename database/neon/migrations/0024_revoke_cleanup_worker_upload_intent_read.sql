BEGIN;

-- The cleanup worker must claim, complete and retry upload intents only through
-- lease-fenced SECURITY DEFINER RPCs. A schema-level default SELECT grant had
-- leaked direct read access to this internal state table and made readiness fail.
REVOKE SELECT ON TABLE executive_visuals.workflow_asset_upload_intents
  FROM executive_visuals_worker_login;

DO $migration$
BEGIN
  IF has_table_privilege(
    'executive_visuals_worker_login',
    'executive_visuals.workflow_asset_upload_intents',
    'SELECT'
  ) OR has_table_privilege(
    'executive_visuals_worker_login',
    'executive_visuals.workflow_asset_upload_intents',
    'DELETE'
  ) THEN
    RAISE EXCEPTION 'WORKFLOW_ASSET_CLEANUP_WORKER_TABLE_ACCESS_NOT_REVOKED';
  END IF;
END;
$migration$;

COMMIT;
