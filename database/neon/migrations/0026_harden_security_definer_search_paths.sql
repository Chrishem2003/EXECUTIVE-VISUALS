BEGIN;

-- PostgreSQL searches the temporary schema first unless pg_temp is explicitly
-- placed last. SECURITY DEFINER routines must not let caller-created temporary
-- objects shadow trusted relation names, even when search_path is otherwise empty.
DO $migration$
DECLARE
  v_function record;
  v_updated integer := 0;
BEGIN
  FOR v_function IN
    SELECT
      p.oid::regprocedure AS signature,
      CASE
        WHEN p.proconfig @> ARRAY['search_path=""']
          THEN 'pg_catalog, pg_temp'
        WHEN p.proconfig @> ARRAY['search_path=pg_catalog, executive_visuals']
          THEN 'pg_catalog, executive_visuals, pg_temp'
      END AS safe_path
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'executive_visuals'
      AND p.prosecdef
      AND (
        p.proconfig @> ARRAY['search_path=""']
        OR p.proconfig @> ARRAY['search_path=pg_catalog, executive_visuals']
      )
  LOOP
    EXECUTE format(
      'ALTER FUNCTION %s SET search_path TO %s',
      v_function.signature,
      v_function.safe_path
    );
    v_updated := v_updated + 1;
  END LOOP;

  IF v_updated = 0 THEN
    RAISE EXCEPTION 'SECURITY_DEFINER_SEARCH_PATH_MIGRATION_MATCHED_NO_FUNCTIONS';
  END IF;
END;
$migration$;

DO $verification$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'executive_visuals'
      AND p.prosecdef
      AND NOT EXISTS (
        SELECT 1
        FROM unnest(coalesce(p.proconfig, ARRAY[]::text[])) cfg
        WHERE cfg LIKE 'search_path=%' AND right(cfg, 7) = 'pg_temp'
      )
  ) THEN
    RAISE EXCEPTION 'SECURITY_DEFINER_SEARCH_PATH_REMAINS_UNSAFE';
  END IF;
END;
$verification$;

COMMIT;
