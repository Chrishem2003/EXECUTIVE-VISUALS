import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";

test("live Neon storage acceptance is manual-only and explicitly confirmed", async () => {
  const workflow = await readFile(new URL("../../.github/workflows/neon-storage-roundtrip-acceptance.yml", import.meta.url), "utf8");
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /confirm_isolated_staging_storage_acceptance:/);
  assert.match(workflow, /type: boolean/);
  assert.match(workflow, /default: false/);
  assert.match(workflow, /inputs\.confirm_isolated_staging_storage_acceptance == true && github\.ref == 'refs\/heads\/main'/);
  assert.doesNotMatch(workflow, /^\s{2}(?:push|pull_request):/m);
  assert.doesNotMatch(workflow, /branches:\s*\[main\]/);
});

test("live storage workflow is pinned to the approved isolated Neon staging identity", async () => {
  const workflow = await readFile(new URL("../../.github/workflows/neon-storage-roundtrip-acceptance.yml", import.meta.url), "utf8");
  assert.match(workflow, /environment:\s*\n\s+name: staging/);
  assert.match(workflow, /NEON_STORAGE_PROJECT_ID: hidden-boat-85273783/);
  assert.match(workflow, /NEON_STORAGE_BRANCH_ID: br-rapid-cherry-bemy096c/);
  assert.match(workflow, /NEON_STORAGE_REGION: us-east-2/);
  assert.match(workflow, /NEON_STORAGE_BUCKET: executive-visuals-media/);
  assert.match(workflow, /NEON_STORAGE_CONFIRMATION: RUN_ISOLATED_STAGING_STORAGE_ACCEPTANCE/);
  assert.match(workflow, /NEON_STORAGE_ENDPOINT: \$\{\{ secrets\.NEON_STORAGE_ENDPOINT \}\}/);
  assert.match(workflow, /NEON_STORAGE_ACCESS_KEY_ID: \$\{\{ secrets\.NEON_STORAGE_ACCESS_KEY_ID \}\}/);
  assert.match(workflow, /NEON_STORAGE_SECRET_ACCESS_KEY: \$\{\{ secrets\.NEON_STORAGE_SECRET_ACCESS_KEY \}\}/);
  assert.match(workflow, /ref: main/);
  assert.match(workflow, /run: npm run verify:neon-storage-live/);
  assert.doesNotMatch(workflow, /Check out selected staging acceptance branch/);
  assert.doesNotMatch(workflow, /run: npm run accept:neon-storage-roundtrip/);
});

test("duplicate live workflow with implicit main-branch and pull-request triggers is removed", async () => {
  await assert.rejects(
    access(new URL("../../.github/workflows/neon-storage-live.yml", import.meta.url)),
    { code: "ENOENT" }
  );
});
