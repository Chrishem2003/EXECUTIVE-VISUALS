-- Executive Visuals core application schema for PostgreSQL.
-- Generated from server/db.mjs SQLite schema on 2026-12-06.
-- Additive, isolated schema; does not modify the existing executive_visuals
-- workflow/financial schema or public application tables.
-- Structure only: no SQLite data copy, app cutover, provider spending, or RLS.
BEGIN;
CREATE SCHEMA IF NOT EXISTS executive_visuals_core;
SET LOCAL search_path = executive_visuals_core, public;
CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
);


    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      password_hash TEXT,
      password_salt TEXT,
      auth_source TEXT NOT NULL DEFAULT 'local',
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    );
    CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
    CREATE TABLE IF NOT EXISTS supabase_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      access_token_ciphertext TEXT NOT NULL,
      refresh_token_ciphertext TEXT NOT NULL,
      access_expires_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      updated_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    );
    CREATE INDEX IF NOT EXISTS supabase_sessions_user_idx ON supabase_sessions(user_id);
    CREATE INDEX IF NOT EXISTS supabase_sessions_expiry_idx ON supabase_sessions(expires_at);
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id),
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      settings_json TEXT NOT NULL DEFAULT '{}',
      revision INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      updated_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      archived_at TEXT
    );
    CREATE INDEX IF NOT EXISTS projects_owner_idx ON projects(owner_id, updated_at DESC);
    CREATE TABLE IF NOT EXISTS project_workspace_documents (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
      document_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    );
    CREATE TABLE IF NOT EXISTS project_members (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      member_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('editor','reviewer','viewer')),
      invited_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      PRIMARY KEY(project_id,member_id)
    );
    CREATE INDEX IF NOT EXISTS project_members_member_idx ON project_members(member_id,project_id);
    CREATE TABLE IF NOT EXISTS assets (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id),
      project_id TEXT REFERENCES projects(id),
      original_name TEXT NOT NULL,
      media_type TEXT NOT NULL,
      byte_size INTEGER NOT NULL CHECK(byte_size >= 0),
      sha256 TEXT NOT NULL,
      storage_path TEXT NOT NULL UNIQUE,
      derivative_of TEXT REFERENCES assets(id),
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS assets_owner_idx ON assets(owner_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS assets_project_idx ON assets(project_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS workflows (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id),
      project_id TEXT REFERENCES projects(id),
      name TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      graph_json TEXT NOT NULL,
      graph_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      updated_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      UNIQUE(owner_id, project_id, name)
    );
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id),
      project_id TEXT REFERENCES projects(id),
      job_type TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('queued','running','reviewing','succeeded','partial','failed','cancelled','blocked','needs_input')),
      progress REAL NOT NULL DEFAULT 0 CHECK(progress >= 0 AND progress <= 100),
      input_json TEXT NOT NULL,
      output_json TEXT,
      error_json TEXT,
      idempotency_key TEXT,
      attempt_count INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 2,
      available_at TEXT,
      lease_owner TEXT,
      lease_expires_at TEXT,
      lease_heartbeat_at TEXT,
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      updated_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      started_at TEXT,
      completed_at TEXT,
      UNIQUE(owner_id, idempotency_key)
    );
    CREATE INDEX IF NOT EXISTS jobs_queue_idx ON jobs(status, created_at);
    CREATE INDEX IF NOT EXISTS jobs_owner_idx ON jobs(owner_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS workflow_runs (
      id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL REFERENCES workflows(id),
      owner_id TEXT NOT NULL REFERENCES users(id),
      project_id TEXT REFERENCES projects(id),
      workflow_revision INTEGER NOT NULL,
      snapshot_hash TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('queued','running','awaiting_approval','completed','partial','failed','blocked','cancelled')),
      job_id TEXT,
      error_json TEXT,
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      updated_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      completed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS workflow_runs_workflow_idx ON workflow_runs(workflow_id,created_at DESC);
    CREATE INDEX IF NOT EXISTS workflow_runs_owner_idx ON workflow_runs(owner_id,created_at DESC);
    CREATE TABLE IF NOT EXISTS workflow_node_runs (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
      node_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','running','completed','failed','blocked','awaiting_approval','skipped')),
      attempt INTEGER NOT NULL DEFAULT 0,
      input_json TEXT NOT NULL DEFAULT '{}',
      output_json TEXT,
      error_json TEXT,
      started_at TEXT,
      completed_at TEXT,
      UNIQUE(run_id,node_id)
    );
    CREATE INDEX IF NOT EXISTS workflow_node_runs_run_idx ON workflow_node_runs(run_id,node_id);
    CREATE TABLE IF NOT EXISTS job_events (
      id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
      job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      owner_id TEXT NOT NULL REFERENCES users(id),
      event_type TEXT NOT NULL,
      event_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    );
    CREATE INDEX IF NOT EXISTS job_events_job_idx ON job_events(job_id, id);
    CREATE TABLE IF NOT EXISTS video_generation_approvals (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
      idempotency_key TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      currency TEXT NOT NULL,
      quoted_amount_micros INTEGER NOT NULL CHECK(quoted_amount_micros >= 0),
      budget_ceiling_micros INTEGER NOT NULL CHECK(budget_ceiling_micros >= quoted_amount_micros),
      status TEXT NOT NULL CHECK(status IN ('approved_pending_submission','withdrawn','consumed')),
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      updated_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      UNIQUE(owner_id,idempotency_key)
    );
    CREATE INDEX IF NOT EXISTS video_generation_approvals_owner_idx ON video_generation_approvals(owner_id,created_at DESC);
    CREATE INDEX IF NOT EXISTS video_generation_approvals_project_idx ON video_generation_approvals(project_id,created_at DESC);
    CREATE TABLE IF NOT EXISTS model_usage_events (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id),
      project_id TEXT REFERENCES projects(id),
      job_id TEXT,
      workflow_run_id TEXT,
      node_id TEXT,
      provider TEXT NOT NULL,
      capability TEXT NOT NULL,
      model TEXT NOT NULL,
      prompt_tokens INTEGER,
      completion_tokens INTEGER,
      total_tokens INTEGER,
      duration_ms INTEGER NOT NULL DEFAULT 0 CHECK(duration_ms >= 0),
      estimated_cost_micros INTEGER,
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    );
    CREATE INDEX IF NOT EXISTS model_usage_owner_idx ON model_usage_events(owner_id,created_at DESC);
    CREATE INDEX IF NOT EXISTS model_usage_project_idx ON model_usage_events(project_id,created_at DESC);
    CREATE INDEX IF NOT EXISTS model_usage_job_idx ON model_usage_events(job_id);
    CREATE TABLE IF NOT EXISTS evidence_records (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id),
      project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
      source_asset_id TEXT NOT NULL REFERENCES assets(id),
      source_sha256 TEXT NOT NULL CHECK(length(source_sha256)=64),
      target_type TEXT NOT NULL CHECK(target_type IN ('project','scene','shot','timeline','asset')),
      target_id TEXT NOT NULL,
      evidence_kind TEXT NOT NULL,
      claim TEXT NOT NULL,
      method TEXT NOT NULL DEFAULT '',
      source_ref TEXT NOT NULL DEFAULT '',
      observed_at TEXT,
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'submitted' CHECK(status IN ('submitted','needs_review','verified','rejected')),
      review_note TEXT NOT NULL DEFAULT '',
      reviewed_by TEXT REFERENCES users(id),
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      CHECK((status IN ('verified','rejected') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL) OR status IN ('submitted','needs_review'))
    );
    CREATE INDEX IF NOT EXISTS evidence_records_project_idx ON evidence_records(project_id,created_at DESC);
    CREATE INDEX IF NOT EXISTS evidence_records_asset_idx ON evidence_records(source_asset_id,created_at DESC);
    CREATE INDEX IF NOT EXISTS evidence_records_target_idx ON evidence_records(target_type,target_id,created_at DESC);
    CREATE TABLE IF NOT EXISTS evidence_record_events (
      id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
      evidence_id TEXT NOT NULL REFERENCES evidence_records(id) ON DELETE CASCADE,
      actor_id TEXT NOT NULL REFERENCES users(id),
      event_type TEXT NOT NULL CHECK(event_type IN ('submitted','reviewed')),
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    );
    CREATE INDEX IF NOT EXISTS evidence_record_events_evidence_idx ON evidence_record_events(evidence_id,id);

    CREATE TABLE IF NOT EXISTS campaign_delivery_packs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      created_by TEXT NOT NULL REFERENCES users(id),
      revision INTEGER NOT NULL CHECK(revision > 0),
      input_hash TEXT NOT NULL CHECK(length(input_hash)=64),
      content_hash TEXT NOT NULL CHECK(length(content_hash)=64),
      input_json TEXT NOT NULL,
      content_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      UNIQUE(project_id,revision)
    );
    CREATE INDEX IF NOT EXISTS campaign_delivery_packs_project_idx ON campaign_delivery_packs(project_id,revision DESC);
    CREATE INDEX IF NOT EXISTS campaign_delivery_packs_creator_idx ON campaign_delivery_packs(created_by,created_at DESC);
    
    
    CREATE TABLE IF NOT EXISTS creative_project_artifacts (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      created_by TEXT NOT NULL REFERENCES users(id),
      artifact_type TEXT NOT NULL CHECK(artifact_type IN ('creative_direction','storyboard')),
      revision INTEGER NOT NULL CHECK(revision > 0),
      input_hash TEXT NOT NULL CHECK(length(input_hash)=64),
      content_hash TEXT NOT NULL CHECK(length(content_hash)=64),
      input_json TEXT NOT NULL,
      content_json TEXT NOT NULL,
      model TEXT,
      usage_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      UNIQUE(project_id,artifact_type,revision)
    );
    CREATE INDEX IF NOT EXISTS creative_project_artifacts_project_idx ON creative_project_artifacts(project_id,artifact_type,revision DESC);
    CREATE INDEX IF NOT EXISTS creative_project_artifacts_creator_idx ON creative_project_artifacts(created_by,created_at DESC);
    
    
    CREATE TABLE IF NOT EXISTS creative_graph_snapshots (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      owner_id TEXT NOT NULL REFERENCES users(id),
      revision INTEGER NOT NULL CHECK(revision > 0),
      graph_hash TEXT NOT NULL CHECK(length(graph_hash)=64),
      graph_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      UNIQUE(project_id,revision)
    );
    CREATE INDEX IF NOT EXISTS creative_graph_snapshots_project_idx ON creative_graph_snapshots(project_id,revision DESC);
    
    
    
    
    
    
    CREATE TABLE IF NOT EXISTS audit_events (
      id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id),
      project_id TEXT,
      event_type TEXT NOT NULL,
      subject_type TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    );
    CREATE INDEX IF NOT EXISTS audit_owner_idx ON audit_events(owner_id, id DESC);
    CREATE TABLE IF NOT EXISTS timelines (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id),
      project_id TEXT REFERENCES projects(id),
      name TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      timeline_json TEXT NOT NULL,
      otio_json TEXT,
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      updated_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      archived_at TEXT
    );
    CREATE INDEX IF NOT EXISTS timelines_owner_idx ON timelines(owner_id,updated_at DESC);
    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id),
      project_id TEXT NOT NULL REFERENCES projects(id),
      asset_id TEXT REFERENCES assets(id),
      reviewer_id TEXT REFERENCES users(id),
      version INTEGER NOT NULL DEFAULT 1,
      timecode_seconds REAL,
      decision TEXT NOT NULL DEFAULT 'comment' CHECK(decision IN ('comment','approve','request_changes')),
      asset_sha256 TEXT,
      body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved','dismissed')),
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      resolved_at TEXT
    );
    CREATE INDEX IF NOT EXISTS reviews_project_created_idx ON reviews(project_id,created_at DESC);
    CREATE TABLE IF NOT EXISTS consents (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id),
      project_id TEXT REFERENCES projects(id),
      subject_label TEXT NOT NULL,
      consent_type TEXT NOT NULL,
      evidence_reference TEXT NOT NULL,
      granted_at TEXT NOT NULL,
      expires_at TEXT,
      revoked_at TEXT,
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    );
    CREATE TABLE IF NOT EXISTS video_pipeline_checkpoints (
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
      pipeline_id TEXT NOT NULL,
      step_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('succeeded')),
      input_asset_id TEXT NOT NULL,
      input_sha256 TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      output_json TEXT NOT NULL,
      approval_id TEXT,
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      PRIMARY KEY(owner_id,pipeline_id,step_id)
    );
    CREATE INDEX IF NOT EXISTS video_pipeline_project_idx ON video_pipeline_checkpoints(owner_id,project_id,pipeline_id);
    CREATE TABLE IF NOT EXISTS transformation_plans(
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source_asset_id TEXT NOT NULL REFERENCES assets(id), operation TEXT NOT NULL, prompt TEXT NOT NULL,
      duration_seconds INTEGER NOT NULL CHECK(duration_seconds BETWEEN 1 AND 30),
      reference_asset_ids_json TEXT NOT NULL DEFAULT '[]', preservation_json TEXT NOT NULL DEFAULT '[]',
      rights_confirmed INTEGER NOT NULL CHECK(rights_confirmed IN (0,1)),
      subject_consent_confirmed INTEGER NOT NULL CHECK(subject_consent_confirmed IN (0,1)),
      status TEXT NOT NULL CHECK(status IN ('draft','approved','queued','running','succeeded','failed','cancelled')),
      idempotency_key TEXT NOT NULL, approval_id TEXT, estimated_cost_micros INTEGER, approved_budget_micros INTEGER,
      currency TEXT, adapter_id TEXT, capability TEXT, approved_at TEXT,
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      updated_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      UNIQUE(owner_id,idempotency_key)
    );
    CREATE INDEX IF NOT EXISTS transformation_plans_project_idx ON transformation_plans(project_id,created_at DESC);
    CREATE TABLE IF NOT EXISTS control_remediation_actions (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
      finding_id TEXT NOT NULL,
      control_id TEXT NOT NULL,
      title TEXT NOT NULL,
      severity TEXT NOT NULL,
      assigned_owner_id TEXT REFERENCES users(id),
      reviewer_id TEXT REFERENCES users(id),
      due_at TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('unassigned','open','in_progress','pending_review','verified','reopened')),
      action_plan TEXT NOT NULL DEFAULT '',
      verified_at TEXT,
      verified_by TEXT REFERENCES users(id),
      reopened_count INTEGER NOT NULL DEFAULT 0 CHECK(reopened_count >= 0),
      revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      updated_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      UNIQUE(owner_id,project_id,finding_id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS control_remediation_project_finding_unique ON control_remediation_actions(project_id,finding_id) WHERE project_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS control_remediation_personal_finding_unique ON control_remediation_actions(owner_id,finding_id) WHERE project_id IS NULL;
    CREATE INDEX IF NOT EXISTS control_remediation_owner_idx ON control_remediation_actions(owner_id,status,due_at);
    CREATE INDEX IF NOT EXISTS control_remediation_project_idx ON control_remediation_actions(project_id,status,due_at);
    CREATE TABLE IF NOT EXISTS control_remediation_evidence (
      id TEXT PRIMARY KEY,
      action_id TEXT NOT NULL REFERENCES control_remediation_actions(id) ON DELETE CASCADE,
      submitted_by TEXT NOT NULL REFERENCES users(id),
      label TEXT NOT NULL,
      evidence_uri TEXT,
      sha256 TEXT,
      kind TEXT NOT NULL CHECK(kind IN ('source','workpaper','approval','test','other')),
      captured_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    );
    CREATE INDEX IF NOT EXISTS control_remediation_evidence_action_idx ON control_remediation_evidence(action_id,created_at);
    CREATE TABLE IF NOT EXISTS control_remediation_history (
      id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
      action_id TEXT NOT NULL REFERENCES control_remediation_actions(id) ON DELETE CASCADE,
      actor_id TEXT NOT NULL REFERENCES users(id),
      event_type TEXT NOT NULL,
      from_status TEXT,
      to_status TEXT,
      note TEXT NOT NULL DEFAULT '',
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    );
    CREATE INDEX IF NOT EXISTS control_remediation_history_action_idx ON control_remediation_history(action_id,id);
  
-- Case-insensitive email uniqueness replaces SQLite's NOCASE collation.
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_unique ON users (lower(email));


-- Preserve the SQLite append-only and immutable-record protections.
CREATE OR REPLACE FUNCTION executive_visuals_core.reject_immutable_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = COALESCE(TG_ARGV[0], 'IMMUTABLE_RECORD');
END;
$$;

CREATE OR REPLACE FUNCTION executive_visuals_core.guard_evidence_record_source()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.source_asset_id IS DISTINCT FROM OLD.source_asset_id
    OR NEW.source_sha256 IS DISTINCT FROM OLD.source_sha256
    OR NEW.target_type IS DISTINCT FROM OLD.target_type
    OR NEW.target_id IS DISTINCT FROM OLD.target_id
    OR NEW.evidence_kind IS DISTINCT FROM OLD.evidence_kind
    OR NEW.claim IS DISTINCT FROM OLD.claim
    OR NEW.method IS DISTINCT FROM OLD.method
    OR NEW.source_ref IS DISTINCT FROM OLD.source_ref
    OR NEW.observed_at IS DISTINCT FROM OLD.observed_at
    OR NEW.note IS DISTINCT FROM OLD.note
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'EVIDENCE_RECORD_SOURCE_IMMUTABLE';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS campaign_delivery_packs_no_update ON campaign_delivery_packs;
CREATE TRIGGER campaign_delivery_packs_no_update BEFORE UPDATE ON campaign_delivery_packs
FOR EACH ROW EXECUTE FUNCTION executive_visuals_core.reject_immutable_mutation('CAMPAIGN_DELIVERY_PACKS_IMMUTABLE');
DROP TRIGGER IF EXISTS campaign_delivery_packs_no_delete ON campaign_delivery_packs;
CREATE TRIGGER campaign_delivery_packs_no_delete BEFORE DELETE ON campaign_delivery_packs
FOR EACH ROW EXECUTE FUNCTION executive_visuals_core.reject_immutable_mutation('CAMPAIGN_DELIVERY_PACKS_IMMUTABLE');

DROP TRIGGER IF EXISTS creative_project_artifacts_no_update ON creative_project_artifacts;
CREATE TRIGGER creative_project_artifacts_no_update BEFORE UPDATE ON creative_project_artifacts
FOR EACH ROW EXECUTE FUNCTION executive_visuals_core.reject_immutable_mutation('CREATIVE_PROJECT_ARTIFACTS_IMMUTABLE');
DROP TRIGGER IF EXISTS creative_project_artifacts_no_delete ON creative_project_artifacts;
CREATE TRIGGER creative_project_artifacts_no_delete BEFORE DELETE ON creative_project_artifacts
FOR EACH ROW EXECUTE FUNCTION executive_visuals_core.reject_immutable_mutation('CREATIVE_PROJECT_ARTIFACTS_IMMUTABLE');

DROP TRIGGER IF EXISTS evidence_record_events_no_update ON evidence_record_events;
CREATE TRIGGER evidence_record_events_no_update BEFORE UPDATE ON evidence_record_events
FOR EACH ROW EXECUTE FUNCTION executive_visuals_core.reject_immutable_mutation('EVIDENCE_EVENTS_APPEND_ONLY');
DROP TRIGGER IF EXISTS evidence_record_events_no_delete ON evidence_record_events;
CREATE TRIGGER evidence_record_events_no_delete BEFORE DELETE ON evidence_record_events
FOR EACH ROW EXECUTE FUNCTION executive_visuals_core.reject_immutable_mutation('EVIDENCE_EVENTS_APPEND_ONLY');

DROP TRIGGER IF EXISTS evidence_records_source_immutable ON evidence_records;
CREATE TRIGGER evidence_records_source_immutable BEFORE UPDATE ON evidence_records
FOR EACH ROW EXECUTE FUNCTION executive_visuals_core.guard_evidence_record_source();
DROP TRIGGER IF EXISTS evidence_records_no_delete ON evidence_records;
CREATE TRIGGER evidence_records_no_delete BEFORE DELETE ON evidence_records
FOR EACH ROW EXECUTE FUNCTION executive_visuals_core.reject_immutable_mutation('EVIDENCE_RECORD_APPEND_ONLY');

DROP TRIGGER IF EXISTS creative_graph_snapshots_no_update ON creative_graph_snapshots;
CREATE TRIGGER creative_graph_snapshots_no_update BEFORE UPDATE ON creative_graph_snapshots
FOR EACH ROW EXECUTE FUNCTION executive_visuals_core.reject_immutable_mutation('CREATIVE_GRAPH_SNAPSHOTS_IMMUTABLE');
DROP TRIGGER IF EXISTS creative_graph_snapshots_no_delete ON creative_graph_snapshots;
CREATE TRIGGER creative_graph_snapshots_no_delete BEFORE DELETE ON creative_graph_snapshots
FOR EACH ROW EXECUTE FUNCTION executive_visuals_core.reject_immutable_mutation('CREATIVE_GRAPH_SNAPSHOTS_IMMUTABLE');


INSERT INTO schema_migrations(version)
VALUES ('0001_core_application_schema')
ON CONFLICT (version) DO NOTHING;
COMMIT;
