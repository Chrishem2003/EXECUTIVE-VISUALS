import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(new URL("../../database/neon/migrations/0031_workflow_runtime_default_deny_existing_tables.sql", import.meta.url), "utf8");

const expectedTables = [
  "workflow_asset_upload_reservations",
  "workflow_assets",
  "workflow_cancellation_requests",
  "workflow_financial_quotes",
  "workflow_node_runs",
  "workflow_provider_budget_approvals",
  "workflow_provider_budget_reservations",
  "workflow_provider_cost_ledger",
  "workflow_runs"
];

test("staging default-deny migration enables RLS on every existing durable workflow table", () => {
  for (const table of expectedTables) {
    assert.match(migration, new RegExp("ALTER TABLE executive_visuals\\." + table + " ENABLE ROW LEVEL SECURITY;", "i"));
  }
  assert.match(migration, /WORKFLOW_RLS_TABLES_MISSING/);
});

test("staging workflow runtime tables remain default-deny without bypass policies", () => {
  assert.doesNotMatch(migration, /CREATE\s+POLICY/i);
  assert.doesNotMatch(migration, /FORCE\s+ROW LEVEL SECURITY/i);
  assert.doesNotMatch(migration, /DROP\s+TABLE|TRUNCATE/i);
  assert.match(migration, /SECURITY DEFINER RPCs/);
});
