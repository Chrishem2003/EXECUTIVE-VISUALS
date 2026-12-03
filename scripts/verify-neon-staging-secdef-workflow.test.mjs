import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workflow = await readFile(new URL("../.github/workflows/neon-staging-apply-secdef-search-path.yml", import.meta.url), "utf8");

test("SECURITY DEFINER migration is manual-only and requires exact staging confirmation", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /^\s+(?:push|pull_request):/m);
  assert.match(workflow, /APPLY-0026-TO-STAGING/);
  assert.match(workflow, /inputs\.confirmation == 'APPLY-0026-TO-STAGING'/);
  assert.match(workflow, /inputs\.target == 'staging'/);
  assert.match(workflow, /refs\/heads\/fix\/neon-workflow-download-audit-batch-260/);
});

test("workflow requires the staging ledger at 0025 and caps execution at 0026", () => {
  assert.match(workflow, /NEON_STAGING_EXPECTED_CURRENT_VERSION:\s*"25"/);
  assert.match(workflow, /NEON_STAGING_EXPECTED_TARGET_VERSION:\s*"26"/);
  assert.match(workflow, /NEON_MIGRATION_MAX_VERSION:\s*"26"/);
  assert.match(workflow, /NEON_STAGING_EXPECTED_LATEST_MIGRATION:\s*"26"/);
  assert.match(workflow, /NEON_MIGRATION_SET_ROLE:\s*executive_visuals_owner/);
  assert.match(workflow, /verify-neon-staging-migration-target\.mjs/);
  assert.match(workflow, /apply-neon-postgres-migrations\.mjs/);
  assert.match(workflow, /verify-neon-staging-runtime-privileges\.mjs/);
  assert.match(workflow, /verify-neon-staging-security-definer-paths\.mjs/);
  assert.match(workflow, /environment:\s*staging/);
});

test("workflow cannot target production or deploy services", () => {
  assert.doesNotMatch(workflow, /environment:\s*production/i);
  assert.doesNotMatch(workflow, /render\.com|render deploy|neon projects create/i);
});
