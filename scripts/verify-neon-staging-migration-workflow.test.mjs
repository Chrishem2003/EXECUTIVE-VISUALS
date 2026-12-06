import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workflow = await readFile(new URL("../.github/workflows/neon-staging-apply-security-migrations.yml", import.meta.url), "utf8");

test("staging security migration workflow is manual-only and requires an exact typed confirmation", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /^\s+(?:push|pull_request):/m);
  assert.match(workflow, /APPLY-0024-0025-TO-STAGING/);
  assert.match(workflow, /inputs\.confirmation == 'APPLY-0024-0025-TO-STAGING'/);
  assert.match(workflow, /inputs\.target == 'staging'/);
  assert.match(workflow, /refs\/heads\/fix\/neon-workflow-download-audit-batch-260/);
});

test("migration workflow uses a protected staging environment and exact direct database host", () => {
  assert.match(workflow, /environment:\s*staging/);
  assert.match(workflow, /NEON_STAGING_DATABASE_URL_UNPOOLED:\s*\$\{\{\s*secrets\.NEON_STAGING_DATABASE_URL_UNPOOLED\s*\}\}/);
  assert.match(workflow, /NEON_STAGING_DATABASE_HOST:\s*\$\{\{\s*vars\.NEON_STAGING_DATABASE_HOST\s*\}\}/);
  assert.match(workflow, /NEON_STAGING_DATABASE_NAME:\s*\$\{\{\s*vars\.NEON_STAGING_DATABASE_NAME\s*\}\}/);
  assert.match(workflow, /cancel-in-progress:\s*false/);
  assert.match(workflow, /verify:neon-staging-migration-target/);
  assert.match(workflow, /apply-neon-postgres-migrations\.mjs/);
  assert.match(workflow, /verify-neon-staging-runtime-privileges\.mjs/);
});

test("workflow does not target production, change Render, or provision paid infrastructure", () => {
  assert.doesNotMatch(workflow, /environment:\s*production/i);
  assert.doesNotMatch(workflow, /render\.com|render deploy|neon projects create|create-branch-action/i);
});


test("first approved staging migration batch is capped at version 25 and runs as the schema owner", () => {
  assert.match(workflow, /NEON_STAGING_EXPECTED_CURRENT_VERSION:\s*"23"/);
  assert.match(workflow, /NEON_STAGING_EXPECTED_TARGET_VERSION:\s*"25"/);
  assert.match(workflow, /NEON_MIGRATION_MAX_VERSION:\s*"25"/);
  assert.match(workflow, /NEON_MIGRATION_SET_ROLE:\s*executive_visuals_owner/);
});
