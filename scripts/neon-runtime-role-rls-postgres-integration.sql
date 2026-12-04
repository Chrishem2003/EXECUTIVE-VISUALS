\set ON_ERROR_STOP on

DO $integration$
DECLARE
  v_unprotected integer;
  v_rls_tables integer;
  v_owner_policies integer;
BEGIN
  SELECT count(*)::integer
    INTO v_unprotected
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'executive_visuals'
    AND c.relkind IN ('r', 'p')
    AND (
      has_table_privilege('executive_visuals_api_login', c.oid, 'SELECT')
      OR has_table_privilege('executive_visuals_api_login', c.oid, 'INSERT')
      OR has_table_privilege('executive_visuals_api_login', c.oid, 'UPDATE')
      OR has_table_privilege('executive_visuals_api_login', c.oid, 'DELETE')
      OR has_table_privilege('executive_visuals_worker_login', c.oid, 'SELECT')
      OR has_table_privilege('executive_visuals_worker_login', c.oid, 'INSERT')
      OR has_table_privilege('executive_visuals_worker_login', c.oid, 'UPDATE')
      OR has_table_privilege('executive_visuals_worker_login', c.oid, 'DELETE')
    )
    AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity);

  IF v_unprotected <> 0 THEN
    RAISE EXCEPTION 'RUNTIME_ROLE_HAS_DIRECT_ACCESS_TO_TABLE_WITHOUT_FORCED_RLS: %', v_unprotected;
  END IF;

  SELECT count(*)::integer
    INTO v_rls_tables
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'executive_visuals'
    AND c.relname IN ('localization_locales','provider_audio_submissions','vector_design_artifacts')
    AND c.relkind IN ('r', 'p')
    AND c.relrowsecurity
    AND c.relforcerowsecurity;

  IF v_rls_tables <> 3 THEN
    RAISE EXCEPTION 'EXPECTED_THREE_FORCED_RLS_APPLICATION_TABLES: %', v_rls_tables;
  END IF;

  SELECT count(*)::integer
    INTO v_owner_policies
  FROM pg_policy p
  JOIN pg_class c ON c.oid = p.polrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'executive_visuals'
    AND c.relname IN ('localization_locales','provider_audio_submissions','vector_design_artifacts')
    AND pg_get_expr(p.polqual, p.polrelid) LIKE '%app.owner_id%'
    AND pg_get_expr(p.polwithcheck, p.polrelid) LIKE '%app.owner_id%';

  IF v_owner_policies <> 3 THEN
    RAISE EXCEPTION 'EXPECTED_THREE_OWNER_SCOPED_RLS_POLICIES: %', v_owner_policies;
  END IF;

  RAISE NOTICE 'Verified runtime direct access is confined to three owner-scoped FORCE RLS tables';
END;
$integration$;
