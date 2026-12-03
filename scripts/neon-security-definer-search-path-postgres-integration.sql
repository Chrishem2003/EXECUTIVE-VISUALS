\set ON_ERROR_STOP on

DO $integration$
DECLARE
  v_unsafe integer;
  v_public_execute integer;
  v_total integer;
BEGIN
  SELECT count(*)::integer
    INTO v_total
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'executive_visuals'
    AND p.prosecdef;

  IF v_total = 0 THEN
    RAISE EXCEPTION 'SECURITY_DEFINER_INTEGRATION_FOUND_NO_ROUTINES';
  END IF;

  SELECT count(*)::integer
    INTO v_unsafe
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'executive_visuals'
    AND p.prosecdef
    AND NOT EXISTS (
      SELECT 1
      FROM unnest(coalesce(p.proconfig, ARRAY[]::text[])) cfg
      WHERE cfg = 'search_path='
         OR (cfg LIKE 'search_path=%' AND right(cfg, 7) = 'pg_temp')
    );

  IF v_unsafe <> 0 THEN
    RAISE EXCEPTION 'SECURITY_DEFINER_UNSAFE_SEARCH_PATH_COUNT: %', v_unsafe;
  END IF;

  SELECT count(*)::integer
    INTO v_public_execute
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'executive_visuals'
    AND p.prosecdef
    AND has_function_privilege('public', p.oid, 'EXECUTE');

  IF v_public_execute <> 0 THEN
    RAISE EXCEPTION 'SECURITY_DEFINER_PUBLIC_EXECUTE_COUNT: %', v_public_execute;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'executive_visuals'
      AND p.prosecdef
      AND pg_get_userbyid(p.proowner) <> 'executive_visuals_owner'
  ) THEN
    RAISE EXCEPTION 'SECURITY_DEFINER_ROUTINE_HAS_UNEXPECTED_OWNER';
  END IF;

  RAISE NOTICE 'Verified % SECURITY DEFINER routines: safe search_path, no PUBLIC EXECUTE, expected owner', v_total;
END;
$integration$;
