-- Durable, tenant-scoped approvals for season OpenTimelineIO conform plans.
-- Additive only. This migration does not apply edits or change runtime cutover flags.
BEGIN;
SET LOCAL search_path = executive_visuals_core, public;

CREATE TABLE IF NOT EXISTS season_otio_conform_approvals (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  series_id TEXT NOT NULL,
  season_id TEXT NOT NULL,
  source_revision_token TEXT NOT NULL,
  plan_fingerprint TEXT NOT NULL CHECK (plan_fingerprint ~ '^[a-f0-9]{64}$'),
  plan_snapshot JSONB NOT NULL CHECK (jsonb_typeof(plan_snapshot) = 'object'),
  approved_action_ids JSONB NOT NULL CHECK (jsonb_typeof(approved_action_ids) = 'array'),
  approved_by TEXT NOT NULL REFERENCES users(id),
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('approved','consumed','revoked')),
  created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  consumed_at TEXT,
  revoked_at TEXT,
  CONSTRAINT season_otio_approval_status_timestamps_check CHECK (
    (status='approved' AND consumed_at IS NULL AND revoked_at IS NULL)
    OR (status='consumed' AND consumed_at IS NOT NULL AND revoked_at IS NULL)
    OR (status='revoked' AND revoked_at IS NOT NULL AND consumed_at IS NULL)
  ),
  UNIQUE(project_id, approved_by, idempotency_key)
);
CREATE INDEX IF NOT EXISTS season_otio_approvals_project_season_idx
  ON season_otio_conform_approvals(project_id, season_id, created_at DESC);
CREATE INDEX IF NOT EXISTS season_otio_approvals_actor_status_idx
  ON season_otio_conform_approvals(approved_by, status, created_at DESC);

ALTER TABLE executive_visuals_core.season_otio_conform_approvals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS season_otio_approvals_project_read ON executive_visuals_core.season_otio_conform_approvals;
CREATE POLICY season_otio_approvals_project_read
  ON executive_visuals_core.season_otio_conform_approvals
  FOR SELECT USING (executive_visuals_core.project_can_read(project_id));

DROP POLICY IF EXISTS season_otio_approvals_editor_insert ON executive_visuals_core.season_otio_conform_approvals;
CREATE POLICY season_otio_approvals_editor_insert
  ON executive_visuals_core.season_otio_conform_approvals
  FOR INSERT WITH CHECK (
    approved_by = executive_visuals_core.current_actor_id()
    AND executive_visuals_core.project_can_edit(project_id)
  );

DROP POLICY IF EXISTS season_otio_approvals_editor_update ON executive_visuals_core.season_otio_conform_approvals;
CREATE POLICY season_otio_approvals_editor_update
  ON executive_visuals_core.season_otio_conform_approvals
  FOR UPDATE
  USING (
    executive_visuals_core.project_can_edit(project_id)
    AND (approved_by = executive_visuals_core.current_actor_id()
      OR executive_visuals_core.project_access_role(project_id) = 'owner')
  )
  WITH CHECK (
    executive_visuals_core.project_can_edit(project_id)
    AND (approved_by = executive_visuals_core.current_actor_id()
      OR executive_visuals_core.project_access_role(project_id) = 'owner')
  );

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
  IF NEW.status = 'consumed' AND (NEW.consumed_at IS NULL OR NEW.revoked_at IS NOT NULL) THEN
    RAISE EXCEPTION 'SEASON_OTIO_APPROVAL_CONSUMPTION_INVALID' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'revoked' AND (NEW.revoked_at IS NULL OR NEW.consumed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'SEASON_OTIO_APPROVAL_REVOCATION_INVALID' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS season_otio_approval_transition_guard ON executive_visuals_core.season_otio_conform_approvals;
CREATE TRIGGER season_otio_approval_transition_guard
  BEFORE UPDATE ON executive_visuals_core.season_otio_conform_approvals
  FOR EACH ROW EXECUTE FUNCTION executive_visuals_core.guard_season_otio_approval_transition();

DO $grant$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ev_core_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE executive_visuals_core.season_otio_conform_approvals TO ev_core_app;
  END IF;
END
$grant$;

INSERT INTO executive_visuals_core.schema_migrations(version)
VALUES ('0005_season_otio_conform_approvals')
ON CONFLICT (version) DO NOTHING;
COMMIT;
