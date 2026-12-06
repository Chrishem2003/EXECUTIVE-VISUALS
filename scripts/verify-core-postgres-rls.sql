-- Disposable PostgreSQL integration test for core application RLS.
-- Run as the database owner after migrations 0001 through 0004.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ev_core_app') THEN
    CREATE ROLE ev_core_app NOLOGIN;
  END IF;
END;
$$;
ALTER ROLE ev_core_app LOGIN PASSWORD 'test-only';

GRANT USAGE ON SCHEMA executive_visuals_core TO ev_core_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA executive_visuals_core TO ev_core_app;
REVOKE ALL ON TABLE executive_visuals_core.schema_migrations FROM ev_core_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA executive_visuals_core TO ev_core_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA executive_visuals_core TO ev_core_app;

DO $$
DECLARE
  expected_tables INTEGER := 30;
  protected_tables INTEGER;
  bypass_rls BOOLEAN;
  app_owns_tables BOOLEAN;
BEGIN
  SELECT count(*) INTO protected_tables
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'executive_visuals_core'
    AND c.relkind = 'r'
    AND c.relname <> 'schema_migrations'
    AND c.relrowsecurity;
  IF protected_tables <> expected_tables THEN
    RAISE EXCEPTION 'CORE_RLS_TABLE_COUNT expected %, got %', expected_tables, protected_tables;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'executive_visuals_core'
      AND c.relname = 'supabase_sessions'
      AND c.relrowsecurity
  ) THEN
    RAISE EXCEPTION 'CORE_RLS_SUPABASE_SESSIONS_NOT_ENABLED';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'executive_visuals_core'
      AND c.relname = 'season_otio_conform_revisions'
      AND c.relrowsecurity
  ) THEN
    RAISE EXCEPTION 'CORE_RLS_SEASON_OTIO_REVISIONS_NOT_ENABLED';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'executive_visuals_core'
      AND tablename = 'season_otio_conform_revisions'
      AND policyname = 'season_otio_revisions_project_read' AND cmd = 'SELECT'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'executive_visuals_core'
      AND tablename = 'season_otio_conform_revisions'
      AND policyname = 'season_otio_revisions_editor_insert' AND cmd = 'INSERT'
  ) THEN
    RAISE EXCEPTION 'CORE_RLS_SEASON_OTIO_REVISION_POLICIES_MISSING';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'executive_visuals_core'
      AND c.relname = 'season_otio_conform_revisions'
      AND t.tgname = 'season_otio_revision_immutable' AND NOT t.tgisinternal
  ) THEN
    RAISE EXCEPTION 'CORE_RLS_SEASON_OTIO_REVISION_IMMUTABILITY_TRIGGER_MISSING';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='executive_visuals_core' AND c.relname='season_otio_conform_approvals' AND c.relrowsecurity
  ) THEN
    RAISE EXCEPTION 'CORE_RLS_SEASON_OTIO_APPROVALS_NOT_ENABLED';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname='executive_visuals_core'
      AND tablename='season_otio_conform_approvals' AND policyname='season_otio_approvals_project_read'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname='executive_visuals_core'
      AND tablename='season_otio_conform_approvals' AND policyname='season_otio_approvals_editor_insert'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname='executive_visuals_core'
      AND tablename='season_otio_conform_approvals' AND policyname='season_otio_approvals_editor_update'
  ) THEN
    RAISE EXCEPTION 'CORE_RLS_SEASON_OTIO_APPROVAL_POLICIES_MISSING';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'executive_visuals_core'
      AND tablename = 'supabase_sessions'
      AND policyname = 'supabase_sessions_token_select'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'executive_visuals_core'
      AND tablename = 'supabase_sessions'
      AND policyname = 'supabase_sessions_actor_insert'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'executive_visuals_core'
      AND tablename = 'supabase_sessions'
      AND policyname = 'supabase_sessions_token_update'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'executive_visuals_core'
      AND tablename = 'supabase_sessions'
      AND policyname = 'supabase_sessions_token_or_expired_delete'
  ) THEN
    RAISE EXCEPTION 'CORE_RLS_SUPABASE_SESSION_POLICIES_MISSING';
  END IF;

  SELECT rolsuper OR rolbypassrls INTO bypass_rls
  FROM pg_roles WHERE rolname = 'ev_core_app';
  IF COALESCE(bypass_rls, TRUE) THEN
    RAISE EXCEPTION 'CORE_APP_ROLE_MUST_NOT_BYPASS_RLS';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'executive_visuals_core'
      AND c.relkind = 'r'
      AND c.relname <> 'schema_migrations'
      AND c.relowner = (SELECT oid FROM pg_roles WHERE rolname = 'ev_core_app')
  ) INTO app_owns_tables;
  IF app_owns_tables THEN
    RAISE EXCEPTION 'CORE_APP_ROLE_MUST_NOT_OWN_TABLES';
  END IF;
END;
$$;

INSERT INTO executive_visuals_core.users (id, email)
VALUES
  ('rls-owner-a', 'rls-owner-a@example.invalid'),
  ('rls-editor-a', 'rls-editor-a@example.invalid'),
  ('rls-reviewer-a', 'rls-reviewer-a@example.invalid'),
  ('rls-viewer-a', 'rls-viewer-a@example.invalid'),
  ('rls-other-b', 'rls-other-b@example.invalid')
ON CONFLICT (id) DO NOTHING;

INSERT INTO executive_visuals_core.projects (id, owner_id, name)
VALUES
  ('rls-project-a', 'rls-owner-a', 'Tenant A'),
  ('rls-project-b', 'rls-other-b', 'Tenant B')
ON CONFLICT (id) DO NOTHING;

INSERT INTO executive_visuals_core.project_members (project_id, member_id, role, invited_by)
VALUES
  ('rls-project-a', 'rls-editor-a', 'editor', 'rls-owner-a'),
  ('rls-project-a', 'rls-reviewer-a', 'reviewer', 'rls-owner-a'),
  ('rls-project-a', 'rls-viewer-a', 'viewer', 'rls-owner-a')
ON CONFLICT (project_id, member_id) DO NOTHING;

INSERT INTO executive_visuals_core.project_workspace_documents (project_id, document_json)
VALUES ('rls-project-a', '{"tenant":"A"}'), ('rls-project-b', '{"tenant":"B"}')
ON CONFLICT (project_id) DO NOTHING;

BEGIN;
SET LOCAL ROLE ev_core_app;
SELECT set_config('app.current_user_id', 'rls-owner-a', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM executive_visuals_core.projects) <> 1 THEN
    RAISE EXCEPTION 'RLS_OWNER_PROJECT_READ_FAILED';
  END IF;
  IF (SELECT count(*) FROM executive_visuals_core.project_workspace_documents) <> 1 THEN
    RAISE EXCEPTION 'RLS_OWNER_DOCUMENT_READ_FAILED';
  END IF;
  INSERT INTO executive_visuals_core.project_workspace_documents (project_id, document_json)
  VALUES ('rls-project-a', '{"owner_write":true}')
  ON CONFLICT (project_id) DO UPDATE SET document_json = EXCLUDED.document_json;
  INSERT INTO executive_visuals_core.season_otio_conform_approvals
    (id,project_id,series_id,season_id,source_revision_token,plan_fingerprint,plan_snapshot,approved_action_ids,approved_by,idempotency_key)
  VALUES ('rls-otio-owner','rls-project-a','series-a','season-a','revision-a',repeat('a',64),
    '{"kind":"executive_visuals.season_otio_conform_plan"}','["restore_missing_shot:shot-a"]','rls-owner-a','owner-key');
  BEGIN
    INSERT INTO executive_visuals_core.project_workspace_documents (project_id, document_json)
    VALUES ('rls-project-b', '{"cross_tenant":true}');
    RAISE EXCEPTION 'RLS_OWNER_CROSS_TENANT_WRITE_WAS_ALLOWED';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;

SELECT set_config('app.current_user_id', 'rls-editor-a', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM executive_visuals_core.projects) <> 1 THEN
    RAISE EXCEPTION 'RLS_EDITOR_PROJECT_READ_FAILED';
  END IF;
  UPDATE executive_visuals_core.project_workspace_documents
  SET document_json = '{"editor_write":true}'
  WHERE project_id = 'rls-project-a';
  IF NOT FOUND THEN RAISE EXCEPTION 'RLS_EDITOR_DOCUMENT_WRITE_FAILED'; END IF;
  INSERT INTO executive_visuals_core.season_otio_conform_approvals
    (id,project_id,series_id,season_id,source_revision_token,plan_fingerprint,plan_snapshot,approved_action_ids,approved_by,idempotency_key)
  VALUES ('rls-otio-editor','rls-project-a','series-a','season-a','revision-a',repeat('b',64),
    '{"kind":"executive_visuals.season_otio_conform_plan"}','["restore_missing_shot:shot-b"]','rls-editor-a','editor-key');
  BEGIN
    UPDATE executive_visuals_core.projects SET owner_id = 'rls-editor-a'
    WHERE id = 'rls-project-a';
    RAISE EXCEPTION 'RLS_EDITOR_OWNER_TRANSFER_WAS_ALLOWED';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;

SELECT set_config('app.current_user_id', 'rls-reviewer-a', true);
DO $$
DECLARE affected_rows INTEGER;
BEGIN
  IF (SELECT count(*) FROM executive_visuals_core.projects) <> 1 THEN
    RAISE EXCEPTION 'RLS_REVIEWER_PROJECT_READ_FAILED';
  END IF;
  UPDATE executive_visuals_core.project_workspace_documents
  SET document_json = '{"reviewer_write":true}'
  WHERE project_id = 'rls-project-a';
  GET DIAGNOSTICS affected_rows = ROW_COUNT;
  IF affected_rows <> 0 THEN RAISE EXCEPTION 'RLS_REVIEWER_DOCUMENT_WRITE_WAS_ALLOWED'; END IF;
  BEGIN
    INSERT INTO executive_visuals_core.season_otio_conform_approvals
      (id,project_id,series_id,season_id,source_revision_token,plan_fingerprint,plan_snapshot,approved_action_ids,approved_by,idempotency_key)
    VALUES ('rls-otio-reviewer','rls-project-a','series-a','season-a','revision-a',repeat('c',64),
      '{"kind":"executive_visuals.season_otio_conform_plan"}','["restore_missing_shot:shot-c"]','rls-reviewer-a','reviewer-key');
    RAISE EXCEPTION 'RLS_REVIEWER_OTIO_APPROVAL_WAS_ALLOWED';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;

SELECT set_config('app.current_user_id', 'rls-viewer-a', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM executive_visuals_core.projects) <> 1 THEN
    RAISE EXCEPTION 'RLS_VIEWER_PROJECT_READ_FAILED';
  END IF;
  BEGIN
    INSERT INTO executive_visuals_core.project_workspace_documents (project_id, document_json)
    VALUES ('rls-project-a', '{"viewer_write":true}');
    RAISE EXCEPTION 'RLS_VIEWER_DOCUMENT_WRITE_WAS_ALLOWED';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;

SELECT set_config('app.current_user_id', 'rls-other-b', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM executive_visuals_core.projects) <> 1 THEN
    RAISE EXCEPTION 'RLS_TENANT_B_PROJECT_READ_FAILED';
  END IF;
  IF EXISTS (SELECT 1 FROM executive_visuals_core.projects WHERE id = 'rls-project-a') THEN
    RAISE EXCEPTION 'RLS_TENANT_B_CROSSTENANT_READ_WAS_ALLOWED';
  END IF;
  IF EXISTS (SELECT 1 FROM executive_visuals_core.season_otio_conform_approvals WHERE project_id='rls-project-a') THEN
    RAISE EXCEPTION 'RLS_TENANT_B_OTIO_APPROVAL_READ_WAS_ALLOWED';
  END IF;
END;
$$;
ROLLBACK;

-- RLS is enabled, not FORCE: the schema owner/migration administrator is the explicit
-- break-glass role. The application role is a separate non-owner role with no BYPASSRLS.
