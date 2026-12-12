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

-- A revision row must be bound to the complete immutable approval record.
-- This prevents a project editor from inserting a fabricated row that merely
-- reuses an approval ID and approver identity to satisfy the consume trigger.
CREATE OR REPLACE FUNCTION executive_visuals_core.guard_season_otio_revision_approval_binding()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, executive_visuals_core
AS $$
DECLARE
  approved executive_visuals_core.season_otio_conform_approvals%ROWTYPE;
BEGIN
  SELECT * INTO approved
  FROM executive_visuals_core.season_otio_conform_approvals
  WHERE project_id = NEW.project_id AND id = NEW.approval_id
  FOR UPDATE;

  IF NOT FOUND OR approved.status <> 'approved'
    OR NEW.series_id IS DISTINCT FROM approved.series_id
    OR NEW.season_id IS DISTINCT FROM approved.season_id
    OR NEW.source_revision_token IS DISTINCT FROM approved.source_revision_token
    OR NEW.plan_fingerprint IS DISTINCT FROM approved.plan_fingerprint
    OR NEW.applied_by IS DISTINCT FROM approved.approved_by
    OR NEW.otio_snapshot #>> '{metadata,executive_visuals,lastConform,approvalId}' IS DISTINCT FROM approved.id
    OR NEW.otio_snapshot #>> '{metadata,executive_visuals,lastConform,approvedBy}' IS DISTINCT FROM approved.approved_by
    OR NEW.otio_snapshot #>> '{metadata,executive_visuals,lastConform,sourceRevisionToken}' IS DISTINCT FROM approved.source_revision_token
    OR NEW.otio_snapshot #> '{metadata,executive_visuals,lastConform,actionIds}' IS DISTINCT FROM approved.approved_action_ids
    OR NEW.otio_snapshot #> '{metadata,executive_visuals,lastConform,persisted}' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'SEASON_OTIO_REVISION_APPROVAL_BINDING_MISMATCH' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS season_otio_revision_approval_binding ON executive_visuals_core.season_otio_conform_revisions;
CREATE TRIGGER season_otio_revision_approval_binding
  BEFORE INSERT ON executive_visuals_core.season_otio_conform_revisions
  FOR EACH ROW EXECUTE FUNCTION executive_visuals_core.guard_season_otio_revision_approval_binding();

-- Approval consumption is valid only when the matching immutable conform
-- revision has already been inserted in this same transaction.
CREATE OR REPLACE FUNCTION executive_visuals_core.guard_season_otio_approval_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, executive_visuals_core
AS $$
BEGIN
  IF OLD.project_id IS DISTINCT FROM NEW.project_id
    OR OLD.series_id IS DISTINCT FROM NEW.series_id
    OR OLD.season_id IS DISTINCT FROM NEW.season_id
    OR OLD.source_revision_token IS DISTINCT FROM NEW.source_revision_token
    OR OLD.plan_fingerprint IS DISTINCT FROM NEW.plan_fingerprint
    OR OLD.plan_snapshot IS DISTINCT FROM NEW.plan_snapshot
    OR OLD.approved_action_ids IS DISTINCT FROM NEW.approved_action_ids
    OR OLD.approved_by IS DISTINCT FROM NEW.approved_by
    OR OLD.idempotency_key IS DISTINCT FROM NEW.idempotency_key
    OR OLD.created_at IS DISTINCT FROM NEW.created_at THEN
    RAISE EXCEPTION 'SEASON_OTIO_APPROVAL_IMMUTABLE' USING ERRCODE = '42501';
  END IF;
  IF OLD.status <> 'approved' OR NEW.status NOT IN ('consumed','revoked') THEN
    RAISE EXCEPTION 'SEASON_OTIO_APPROVAL_TRANSITION_INVALID' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'consumed' THEN
    IF NEW.consumed_at IS NULL OR NEW.revoked_at IS NOT NULL THEN
      RAISE EXCEPTION 'SEASON_OTIO_APPROVAL_CONSUMPTION_INVALID' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM executive_visuals_core.season_otio_conform_revisions revision
      WHERE revision.project_id = NEW.project_id
        AND revision.approval_id = NEW.id
        AND revision.applied_by = NEW.approved_by
    ) THEN
      RAISE EXCEPTION 'SEASON_OTIO_APPROVAL_REQUIRES_PERSISTED_REVISION' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.status = 'revoked' AND (NEW.revoked_at IS NULL OR NEW.consumed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'SEASON_OTIO_APPROVAL_REVOCATION_INVALID' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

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
