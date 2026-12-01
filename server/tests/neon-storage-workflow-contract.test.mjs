import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("manual live Neon storage workflow runs the hardened acceptance runner in staging", async () => {
  const workflow = await readFile(new URL("../../.github/workflows/neon-storage-roundtrip-acceptance.yml", import.meta.url), "utf8");
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /environment: staging/);
  assert.match(workflow, /NEON_STORAGE_INTEGRATION_ENABLED: "true"/);
  assert.match(workflow, /run: npm run verify:neon-storage-live/);
  assert.doesNotMatch(workflow, /run: npm run accept:neon-storage-roundtrip/);
});
