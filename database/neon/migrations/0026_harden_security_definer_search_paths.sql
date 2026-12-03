BEGIN;

-- PostgreSQL searches the temporary schema before ordinary schemas unless
-- pg_temp is explicitly placed last. SECURITY DEFINER routines must not allow
-- caller-created temporary objects to shadow trusted names.
DO $migration$
DECLARE
  v_function record;
  v_updated integer := 0;
BEGIN
  FOR v_function IN
    SELECT p.oid::regprocedure AS signature
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'executive_visuals'
      AND p.prosecdef
      AND p.proconfig @> ARRAY['search_path=pg_catalog, executive_visuals']
  LOOP
    EXECUTE format(
      'ALTER FUNCTION %s SET search_path TO pg_catalog, executive_visuals, pg_temp',
      v_function.signature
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
        WHERE cfg = 'search_path='
           OR (cfg LIKE 'search_path=%' AND right(cfg, 7) = 'pg_temp')
      )
  ) THEN
    RAISE EXCEPTION 'SECURITY_DEFINER_SEARCH_PATH_REMAINS_UNSAFE';
  END IF;
END;
$verification$;

COMMIT;
