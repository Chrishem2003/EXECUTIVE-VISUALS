import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migrationPath = new URL("../../database/neon/migrations/0027_luma_provider_files.sql", import.meta.url);

test("Neon Luma provider-file migration stores mappings without Supabase auth or asset foreign keys", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.match(sql, /CREATE TABLE executive_visuals\.luma_provider_files/);
  assert.match(sql, /CREATE TABLE executive_visuals\.luma_provider_file_upload_attempts/);
  assert.doesNotMatch(sql, /REFERENCES\s+(?:auth\.users|executive_visuals\.(?:assets|projects))/i);
  assert.match(sql, /attempt_key text NOT NULL UNIQUE/);
  assert.match(sql, /sha256 text NOT NULL CHECK/);
  assert.match(sql, /state IN \('PREPARED','UPLOADING','OUTCOME_UNKNOWN','PROVIDER_CREATED','COMPLETED','FAILED','QUARANTINED'\)/);
});

test("Neon Luma provider-file tables enforce worker-only row security and deny API role access", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.equal((sql.match(/ENABLE ROW LEVEL SECURITY/g) || []).length, 2);
  assert.equal((sql.match(/FORCE ROW LEVEL SECURITY/g) || []).length, 2);
  assert.match(sql, /TO executive_visuals_worker_login/);
  assert.match(sql, /current_user = 'executive_visuals_worker_login'/);
  assert.match(sql, /REVOKE ALL ON TABLE[\s\S]*FROM PUBLIC, executive_visuals_api_login/);
  assert.match(sql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE executive_visuals\.luma_provider_files/);
  assert.match(sql, /GRANT SELECT, INSERT, UPDATE ON TABLE executive_visuals\.luma_provider_file_upload_attempts/);
});

test("Neon migration series remains contiguous after the durable transformation migrations", async () => {
  const { readdir } = await import("node:fs/promises");
  const files = (await readdir(new URL("../../database/neon/migrations/", import.meta.url)))
    .filter(name => /^\d{4}_[a-z0-9_]+\.sql$/i.test(name))
    .sort();
  const versions = files.map(name => Number(name.slice(0, 4)));
  assert.equal(versions.at(-1), 44);
  assert.deepEqual(files.slice(30, 34), [
    "0031_durable_video_transformations.sql",
    "0032_transformation_keyframes_api_lifecycle.sql",
    "0033_provider_submission_evidence.sql",
    "0034_transformation_provider_submission_timestamp.sql"
  ]);
  assert.deepEqual(files.slice(-10), [
    "0035_workflow_deferred_video_polling.sql",
    "0036_workflow_elevenlabs_dubbing_tasks.sql",
    "0037_workflow_asset_flac_support.sql",
    "0038_workflow_dubbing_settlement_evidence.sql",
    "0039_workflow_heygen_video_translation_tasks.sql",
    "0040_workflow_provider_operation_journal.sql",
    "0041_workflow_dubbing_financial_evidence.sql",
    "0042_workflow_provider_operation_rate_card_snapshot.sql",
    "0043_workflow_provider_operation_reconciliation.sql",
    "0044_workflow_runtime_default_deny.sql"
  ]);
  assert.deepEqual(versions, Array.from({ length: versions.length }, (_, index) => index + 1));
});
