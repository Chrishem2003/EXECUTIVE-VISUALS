-- Batch 377: indexes and append-only model usage policy for core runtime persistence.
-- Additive and replay-safe. No hosted database is changed by this file.
BEGIN;

-- Large video/audio assets routinely exceed the 32-bit PostgreSQL INTEGER range.
ALTER TABLE executive_visuals_core.assets ALTER COLUMN byte_size TYPE BIGINT;
ALTER TABLE executive_visuals_core.model_usage_events ALTER COLUMN estimated_cost_micros TYPE BIGINT;

DO $batch377$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'workflow_runs_job_id_fkey'
      AND conrelid = 'executive_visuals_core.workflow_runs'::regclass
  ) THEN
    ALTER TABLE executive_visuals_core.workflow_runs
      ADD CONSTRAINT workflow_runs_job_id_fkey
      FOREIGN KEY (job_id) REFERENCES executive_visuals_core.jobs(id) ON DELETE SET NULL;
  END IF;
END;
$batch377$;

CREATE INDEX IF NOT EXISTS assets_project_created_idx
  ON executive_visuals_core.assets(project_id, created_at DESC, id);
CREATE INDEX IF NOT EXISTS workflows_project_updated_idx
  ON executive_visuals_core.workflows(project_id, updated_at DESC, id);
CREATE INDEX IF NOT EXISTS jobs_queue_admission_idx
  ON executive_visuals_core.jobs(status, available_at, created_at, id);
CREATE INDEX IF NOT EXISTS jobs_project_created_idx
  ON executive_visuals_core.jobs(project_id, created_at DESC, id);
CREATE INDEX IF NOT EXISTS workflow_runs_project_created_idx
  ON executive_visuals_core.workflow_runs(project_id, created_at DESC, id);
CREATE INDEX IF NOT EXISTS workflow_runs_job_id_idx
  ON executive_visuals_core.workflow_runs(job_id);
CREATE INDEX IF NOT EXISTS workflow_node_runs_run_idx
  ON executive_visuals_core.workflow_node_runs(run_id, node_id);
CREATE INDEX IF NOT EXISTS job_events_job_created_idx
  ON executive_visuals_core.job_events(job_id, created_at, id);
CREATE INDEX IF NOT EXISTS model_usage_events_owner_created_idx
  ON executive_visuals_core.model_usage_events(owner_id, created_at DESC, id);
CREATE INDEX IF NOT EXISTS model_usage_events_project_created_idx
  ON executive_visuals_core.model_usage_events(project_id, created_at DESC, id);

DROP POLICY IF EXISTS model_usage_events_project_read ON executive_visuals_core.model_usage_events;
CREATE POLICY model_usage_events_project_read ON executive_visuals_core.model_usage_events
  FOR SELECT USING (
    owner_id = executive_visuals_core.current_actor_id()
    OR executive_visuals_core.project_can_read(project_id)
  );

DROP POLICY IF EXISTS model_usage_events_project_insert ON executive_visuals_core.model_usage_events;
CREATE POLICY model_usage_events_project_insert ON executive_visuals_core.model_usage_events
  FOR INSERT WITH CHECK (
    owner_id = executive_visuals_core.current_actor_id()
    AND (project_id IS NULL OR executive_visuals_core.project_can_edit(project_id))
  );

-- Usage records are append-only for the application role. Corrections use a
-- separately audited compensating event rather than mutating provider history.
DROP POLICY IF EXISTS model_usage_events_project_update ON executive_visuals_core.model_usage_events;
DROP POLICY IF EXISTS model_usage_events_project_delete ON executive_visuals_core.model_usage_events;

INSERT INTO executive_visuals_core.schema_migrations(version)
VALUES ('0003_core_runtime_persistence')
ON CONFLICT (version) DO NOTHING;

COMMIT;
