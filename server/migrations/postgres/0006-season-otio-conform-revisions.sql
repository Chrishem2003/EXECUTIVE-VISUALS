-- Durable, append-only snapshots produced by an explicitly approved season OTIO conform.
-- Additive only. This migration does not switch the application database or enable provider work.
BEGIN;
SET LOCAL search_path = executive_visuals_core, public;

CREATE TABLE IF NOT EXISTS executive_visuals_core.season_otio_conform_revisions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES executive_visuals_core.projects(id) ON DELETE CASCADE,
  series_id TEXT NOT NULL,
  season_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  parent_revision_id TEXT,
  approval_id TEXT NOT NULL REFERENCES executive_visuals_core.season_otio_conform_approvals(id) ON DELETE CASCADE,
  source_revision_token TEXT NOT NULL,
  plan_fingerprint TEXT NOT NULL CHECK (plan_fingerprint ~ '^[a-f0-9]{64}$'),
  otio_snapshot JSONB NOT NULL CHECK (
    jsonb_typeof(otio_snapshot) = 'object'
    AND otio_snapshot->>'OTIO_SCHEMA' = 'Timeline.1'
  ),
  checksum TEXT NOT NULL CHECK (checksum ~ '^[a-f0-9]{64}$'),
  applied_by TEXT NOT NULL REFERENCES executive_visuals_core.users(id),
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  CONSTRAINT season_otio_revision_parent_fk
    FOREIGN KEY (project_id, parent_revision_id)
    REFERENCES executive_visuals_core.season_otio_conform_revisions(project_id, id)
    ON DELETE CASCADE,
  CONSTRAINT season_otio_revision_project_identity_unique
    UNIQUE (project_id, id),
  CONSTRAINT season_otio_revision_sequence_unique
    UNIQUE (project_id, series_id, season_id, revision),
  CONSTRAINT season_otio_revision_approval_unique
    UNIQUE (project_id, approval_id),
  CONSTRAINT season_otio_revision_idempotency_unique
    UNIQUE (project_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS season_otio_revisions_project_season_idx
  ON executive_visuals_core.season_otio_conform_revisions(project_id, series_id, season_id, revision DESC);
CREATE INDEX IF NOT EXISTS season_otio_revisions_actor_created_idx
  ON executive_visuals_core.season_otio_conform_revisions(applied_by, created_at DESC);

ALTER TABLE executive_visuals_core.season_otio_conform_revisions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS season_otio_revisions_project_read ON executive_visuals_core.season_otio_conform_revisions;
CREATE POLICY season_otio_revisions_project_read
  ON executive_visuals_core.season_otio_conform_revisions
  FOR SELECT USING (executive_visuals_core.project_can_read(project_id));
DROP POLICY IF EXISTS season_otio_revisions_editor_insert ON executive_visuals_core.season_otio_conform_revisions;
CREATE POLICY season_otio_revisions_editor_insert
  ON executive_visuals_core.season_otio_conform_revisions
  FOR INSERT WITH CHECK (
    applied_by = executive_visuals_core.current_actor_id()
    AND executive_visuals_core.project_can_edit(project_id)
  );

CREATE OR REPLACE FUNCTION executive_visuals_core.prevent_season_otio_revision_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, executive_visuals_core
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Season OTIO conform revisions are immutable.' USING ERRCODE = '55000';
END;
$$;
DROP TRIGGER IF EXISTS season_otio_revision_immutable ON executive_visuals_core.season_otio_conform_revisions;
CREATE TRIGGER season_otio_revision_immutable
  BEFORE UPDATE OR DELETE ON executive_visuals_core.season_otio_conform_revisions
  FOR EACH ROW EXECUTE FUNCTION executive_visuals_core.prevent_season_otio_revision_mutation();

DO $grant$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ev_core_app') THEN
    GRANT SELECT, INSERT ON TABLE executive_visuals_core.season_otio_conform_revisions TO ev_core_app;
  END IF;
END
$grant$;

INSERT INTO executive_visuals_core.schema_migrations(version)
VALUES ('0006_season_otio_conform_revisions')
ON CONFLICT (version) DO NOTHING;
COMMIT;
