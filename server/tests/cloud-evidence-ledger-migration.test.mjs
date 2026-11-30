import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sql = await readFile(new URL("../../supabase/migrations/20261130183000_atomic_evidence_record_workflow.sql", import.meta.url), "utf8");

test("evidence submission and review each write the record and event atomically", () => {
  assert.match(sql.trimStart(), /^BEGIN;/);
  assert.match(sql.trimEnd(), /COMMIT;$/);
  assert.match(sql, /INSERT INTO executive_visuals\.evidence_records/);
  assert.match(sql, /INSERT INTO executive_visuals\.evidence_record_events/);
  assert.match(sql, /UPDATE executive_visuals\.evidence_records/);
  assert.equal((sql.match(/CREATE OR REPLACE FUNCTION/g) || []).length, 3);
});

test("evidence RPCs validate asset integrity, project scope and reviewer authorization", () => {
  assert.match(sql, /v_asset\.sha256 IS DISTINCT FROM lower\(p_source_sha256\)/);
  assert.match(sql, /v_asset\.project_id IS DISTINCT FROM p_project_id/);
  assert.match(sql, /pm\.role = 'editor'/);
  assert.match(sql, /pm\.role IN \('owner','editor','reviewer'\)/);
  assert.match(sql, /EVIDENCE_ALREADY_REVIEWED/);
  assert.match(sql, /EVIDENCE_IDEMPOTENCY_CONFLICT/);
});

test("evidence RPCs are server-only and have a readiness probe", () => {
  assert.match(sql, /SECURITY DEFINER/);
  assert.match(sql, /SET search_path = pg_catalog, executive_visuals/);
  assert.match(sql, /REVOKE ALL ON FUNCTION[\s\S]*FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION[\s\S]*TO service_role/);
  assert.match(sql, /evidence_ledger_readiness_v1/);
  assert.match(sql, /NOTIFY pgrst, 'reload schema'/);
});

test("evidence RPC migration is additive and non-destructive", () => {
  assert.equal(/\bDROP\s+(TABLE|SCHEMA|COLUMN|FUNCTION)\b/i.test(sql), false);
  assert.equal(/\bTRUNCATE\b/i.test(sql), false);
  assert.equal(/\bDELETE\s+FROM\b/i.test(sql), false);
});
