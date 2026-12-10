import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sql = await readFile(new URL("../../scripts/neon-runtime-role-rls-postgres-integration.sql", import.meta.url), "utf8");

test("runtime role direct table privileges must be confined to forced-RLS tables", () => {
  assert.match(sql, /has_table_privilege\('executive_visuals_api_login'/);
  assert.match(sql, /has_table_privilege\('executive_visuals_worker_login'/);
  assert.match(sql, /NOT c\.relrowsecurity OR NOT c\.relforcerowsecurity/);
  assert.match(sql, /RUNTIME_ROLE_HAS_DIRECT_ACCESS_TO_TABLE_WITHOUT_FORCED_RLS/);
});

test("the three direct-access application tables require owner-scoped USING and WITH CHECK policies", () => {
  assert.match(sql, /localization_locales/);
  assert.match(sql, /provider_audio_submissions/);
  assert.match(sql, /vector_design_artifacts/);
  assert.match(sql, /pg_get_expr\(p\.polqual, p\.polrelid\) LIKE '%app\.owner_id%'/);
  assert.match(sql, /pg_get_expr\(p\.polwithcheck, p\.polrelid\) LIKE '%app\.owner_id%'/);
});
