BEGIN;

-- Workflow history is read by a resolved run/job pair and owner. This index
-- keeps the bounded newest-first audit query efficient without changing data.
CREATE INDEX IF NOT EXISTS job_events_workflow_run_history_idx
  ON executive_visuals.job_events (job_id, owner_id, created_at DESC, id DESC);

COMMIT;
