-- Batch 484: default-deny direct access for workflow tables already present
-- in the canonical isolated Neon staging database.
-- This migration intentionally adds no policies: runtime access remains through
-- the owner-scoped SECURITY DEFINER RPCs. Do not FORCE RLS because those RPCs
-- execute under the dedicated table-owner role.
BEGIN;

DO $$
DECLARE
  expected text[] := ARRAY[
    'workflow_asset_upload_reservations',
    'workflow_assets',
    'workflow_cancellation_requests',
    'workflow_financial_quotes',
    'workflow_node_runs',
    'workflow_provider_budget_approvals',
    'workflow_provider_budget_reservations',
    'workflow_provider_cost_ledger',
    'workflow_runs',
    'workflow_dubbing_tasks',
    'workflow_dubbing_webhook_inbox',
    'workflow_video_translation_tasks',
    'workflow_provider_operations'
  ];
  missing text[];
BEGIN
  SELECT array_agg(expected_table.table_name)
    INTO missing
    FROM unnest(expected) AS expected_table(table_name)
   WHERE to_regclass('executive_visuals.' || expected_table.table_name) IS NULL;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'WORKFLOW_RLS_TABLES_MISSING: %', array_to_string(missing, ',');
  END IF;
END;
$$;

ALTER TABLE executive_visuals.workflow_asset_upload_reservations ENABLE ROW LEVEL SECURITY;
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
ALTER TABLE executive_visuals.workflow_video_translation_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE executive_visuals.workflow_provider_operations ENABLE ROW LEVEL SECURITY;

COMMIT;
