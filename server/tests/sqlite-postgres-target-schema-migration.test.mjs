import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sql = await readFile(new URL("../../supabase/migrations/20261130174000_add_missing_application_metadata_tables.sql", import.meta.url), "utf8");
const tables = [
  "evidence_records",
  "evidence_record_events",
  "creative_graph_snapshots",
  "transformation_plans",
  "control_remediation_actions",
  "control_remediation_evidence",
  "control_remediation_history",
  "user_access_controls"
];

test("staging metadata migration creates exactly the eight observed missing application tables", () => {
  const created = [...sql.matchAll(/CREATE TABLE executive_visuals\.([a-z_]+)/g)].map(match => match[1]);
  assert.deepEqual(created.sort(), [...tables].sort());
});

test("all new tables force RLS and use explicit owner/project-scoped policies", () => {
  for (const table of tables) {
    assert.match(sql, new RegExp("ALTER TABLE executive_visuals\\." + table + " ENABLE ROW LEVEL SECURITY"));
    assert.match(sql, new RegExp("ALTER TABLE executive_visuals\\." + table + " FORCE ROW LEVEL SECURITY"));
  }
  for (const table of tables.filter(name => name !== "user_access_controls")) {
    assert.match(sql, new RegExp("CREATE POLICY [a-z_]+ ON executive_visuals\\." + table));
  }
  assert.match(sql, /REVOKE ALL ON TABLE executive_visuals\.user_access_controls FROM anon, authenticated/);
  assert.match(sql, /GRANT ALL ON TABLE executive_visuals\.user_access_controls TO service_role/);
  assert.equal(/CREATE POLICY [a-z_]+ ON executive_visuals\.user_access_controls/.test(sql), false);
});

test("append-only evidence and history invariants are enforced by database triggers", () => {
  for (const trigger of [
    "evidence_records_source_immutable",
    "evidence_record_events_append_only",
    "creative_graph_snapshots_append_only",
    "control_remediation_evidence_append_only",
    "control_remediation_history_append_only"
  ]) assert.match(sql, new RegExp("CREATE TRIGGER " + trigger));
  assert.match(sql, /EVIDENCE_RECORD_SOURCE_IMMUTABLE/);
  assert.match(sql, /APPEND_ONLY_RECORD_IMMUTABLE/);
});

test("migration preserves legacy uniqueness and typed JSON relationships", () => {
  assert.match(sql, /control_remediation_project_finding_unique[\s\S]*?WHERE project_id IS NOT NULL/);
  assert.match(sql, /control_remediation_personal_finding_unique[\s\S]*?WHERE project_id IS NULL/);
  assert.match(sql, /reference_asset_ids jsonb[\s\S]*?jsonb_typeof\(reference_asset_ids\) = 'array'/);
  assert.match(sql, /preservation jsonb[\s\S]*?jsonb_typeof\(preservation\) = 'array'/);
  assert.match(sql, /rights_confirmed boolean NOT NULL/);
  assert.match(sql, /subject_consent_confirmed boolean NOT NULL/);
});

test("migration is additive and contains no destructive data or schema statements", () => {
  assert.match(sql.trimStart(), /^BEGIN;/);
  assert.match(sql.trimEnd(), /COMMIT;$/);
  assert.equal(/\bDROP\s+(TABLE|SCHEMA|COLUMN)\b/i.test(sql), false);
  assert.equal(/\bTRUNCATE\b/i.test(sql), false);
  assert.equal(/\bDELETE\s+FROM\b/i.test(sql), false);
});
