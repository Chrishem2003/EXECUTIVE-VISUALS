\set ON_ERROR_STOP on

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='executive_visuals_api_login') THEN
    CREATE ROLE executive_visuals_api_login NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='executive_visuals_worker_login') THEN
    CREATE ROLE executive_visuals_worker_login NOLOGIN;
  END IF;
END;
$roles$;
