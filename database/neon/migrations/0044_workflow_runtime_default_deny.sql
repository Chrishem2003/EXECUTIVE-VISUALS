-- Batch 430: default-deny direct access to durable workflow runtime tables.
-- Runtime reads and writes must pass through owner-scoped SECURITY DEFINER RPCs.
BEGIN;
ALTER TABLE executive_visuals.workflow_asset_upload_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE executive_visuals.workflow_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE executive_visuals.workflow_cancellation_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE executive_visuals.workflow_financial_quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE executive_visuals.workflow_node_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE executive_visuals.workflow_provider_budget_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE executive_visuals.workflow_provider_budget_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE executive_visuals.workflow_provider_cost_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE executive_visuals.workflow_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE executive_visuals.workflow_dubbing_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE executive_visuals.workflow_dubbing_webhook_inbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE executive_visuals.workflow_asset_upload_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE executive_visuals.workflow_video_translation_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE executive_visuals.workflow_provider_operations ENABLE ROW LEVEL SECURITY;
COMMIT;
