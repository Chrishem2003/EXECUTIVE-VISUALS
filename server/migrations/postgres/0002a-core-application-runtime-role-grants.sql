-- Dedicated non-login privilege role for the core application runtime.
-- The Render runtime login must be separately verified and granted membership by the guarded runner.
BEGIN;

DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ev_core_app') THEN
    EXECUTE 'CREATE ROLE ev_core_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS';
  ELSE
    EXECUTE 'ALTER ROLE ev_core_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS';
  END IF;
END
$role$;

GRANT USAGE ON SCHEMA executive_visuals_core TO ev_core_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA executive_visuals_core TO ev_core_app;
REVOKE ALL ON TABLE executive_visuals_core.schema_migrations FROM ev_core_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA executive_visuals_core TO ev_core_app;

-- RLS helper functions and approved worker RPCs must be callable by the runtime
-- role, but not by arbitrary PUBLIC callers.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA executive_visuals_core FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA executive_visuals_core TO ev_core_app;

-- Ensure later migrations inherit the same least-privilege grants when run by
-- the same migration owner.
ALTER DEFAULT PRIVILEGES IN SCHEMA executive_visuals_core
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ev_core_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA executive_visuals_core
  GRANT USAGE, SELECT ON SEQUENCES TO ev_core_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA executive_visuals_core
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA executive_visuals_core
  GRANT EXECUTE ON FUNCTIONS TO ev_core_app;

INSERT INTO executive_visuals_core.schema_migrations(version)
VALUES ('0002a_core_application_runtime_role_grants')
ON CONFLICT (version) DO NOTHING;
COMMIT;
