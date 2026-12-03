import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workflow = await readFile(new URL("../.github/workflows/neon-storage-roundtrip-acceptance.yml", import.meta.url), "utf8");
const script = await readFile(new URL("./verify-neon-storage-roundtrip.mjs", import.meta.url), "utf8");
const qualityWorkflow = await readFile(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");


test("live private-storage acceptance requires the exact typed confirmation and staging branch", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /RUN-STAGING-PRIVATE-STORAGE-ACCEPTANCE/);
  assert.match(workflow, /inputs\.confirmation == 'RUN-STAGING-PRIVATE-STORAGE-ACCEPTANCE'/);
  assert.match(workflow, /refs\/heads\/test\/batch-278-secdef-schema-privilege-gates/);
  assert.match(workflow, /environment:\s*staging/);
  assert.match(workflow, /cancel-in-progress:\s*false/);
});

test("acceptance workflow uses only staging storage credentials and uploads a short-lived receipt artifact", () => {
  for (const name of [
    "NEON_STORAGE_ENDPOINT", "NEON_STORAGE_REGION", "NEON_STORAGE_ACCESS_KEY_ID",
    "NEON_STORAGE_SECRET_ACCESS_KEY", "NEON_STORAGE_BUCKET", "NEON_STORAGE_CORS_ORIGIN"
  ]) assert.ok(workflow.includes(name), name + " must be configured");
  assert.match(workflow, /actions\/upload-artifact@v4/);
  assert.match(workflow, /neon-staging-storage-acceptance-receipt/);
  assert.match(workflow, /retention-days:\s*7/);
  assert.match(workflow, /if-no-files-found:\s*error/);
  assert.match(workflow, /NEON_STORAGE_ACCEPTANCE_RECEIPT_PATH/);
});

test("receipt output is created atomically with restrictive local permissions and excludes storage credentials", () => {
  assert.match(script, /writeFile\(receiptPath, serializedReceipt, \{ encoding: "utf8", flag: "wx", mode: 0o600 \}\)/);
  const start = script.indexOf("receipt = Object.freeze({");
  const end = script.indexOf("});", start);
  const receipt = script.slice(start, end);
  assert.doesNotMatch(receipt, /accessKey|secretAccessKey|credential|authorization/i);
  assert.match(receipt, /anonymousReadDenied:\s*true/);
  assert.match(receipt, /conditionalPutVerified:\s*true/);
  assert.match(script, /cleanupVerified:\s*true/);
});

test("acceptance does not run on push or pull requests and cannot target production", () => {
  assert.doesNotMatch(workflow, /^\s+(?:push|pull_request):/m);
  assert.doesNotMatch(workflow, /environment:\s*production/i);
  assert.doesNotMatch(workflow, /render\.com|render deploy|production.*database/i);
});


test("quality CI runs the complete Neon storage verification suite", () => {
  assert.match(qualityWorkflow, /npm run verify:neon-storage/);
  assert.doesNotMatch(qualityWorkflow, /npm run test:neon-storage-roundtrip/);
});
