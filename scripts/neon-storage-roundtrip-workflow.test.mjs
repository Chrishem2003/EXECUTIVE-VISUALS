import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workflow = await readFile(new URL("../.github/workflows/neon-storage-roundtrip-acceptance.yml", import.meta.url), "utf8");
const script = await readFile(new URL("./verify-neon-storage-roundtrip.mjs", import.meta.url), "utf8");
const qualityWorkflow = await readFile(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");


test("live private-storage acceptance requires exact typed confirmation and the isolated staging branch", () => {
  const acceptanceJob = workflow.slice(workflow.indexOf("  neon-storage-roundtrip:"));
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /RUN-STAGING-PRIVATE-STORAGE-ACCEPTANCE/);
  assert.match(acceptanceJob, /if: github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/feat\/batch-178-179-staging-integration-2026-11-30' && inputs\.confirmation == 'RUN-STAGING-PRIVATE-STORAGE-ACCEPTANCE'/);
  assert.match(acceptanceJob, /environment:\s*staging/);
  assert.match(acceptanceJob, /cancel-in-progress:\s*false/);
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
  const acceptanceJob = workflow.slice(workflow.indexOf("  neon-storage-roundtrip:"));
  const jobEnv = acceptanceJob.slice(acceptanceJob.indexOf("    env:"), acceptanceJob.indexOf("    steps:"));
  assert.doesNotMatch(jobEnv, /runner\\.temp/);
  const roundTripStep = acceptanceJob.slice(acceptanceJob.indexOf("      - name: Run isolated storage round-trip"), acceptanceJob.indexOf("      - name: Publish non-secret staging acceptance receipt"));
  assert.match(roundTripStep, /NEON_STORAGE_ACCEPTANCE_RECEIPT_PATH: \\$\\{\\{ runner\\.temp \\}\\}/);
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

test("pull-request validation executes only offline storage contract tests without credentials", () => {
  const contractJob = workflow.slice(workflow.indexOf("  storage-contract:"), workflow.indexOf("  neon-storage-roundtrip:"));
  assert.match(workflow, /pull_request:/);
  assert.doesNotMatch(workflow, /^  push:/m);
  assert.match(contractJob, /npm run test:neon-storage-roundtrip/);
  assert.doesNotMatch(contractJob, /NEON_STORAGE_|secrets\.|environment:/);
});

test("live storage acceptance remains manual-only and cannot target production", () => {
  const acceptanceJob = workflow.slice(workflow.indexOf("  neon-storage-roundtrip:"));
  assert.match(acceptanceJob, /github\.event_name == 'workflow_dispatch'/);
  assert.match(acceptanceJob, /inputs\.confirmation == 'RUN-STAGING-PRIVATE-STORAGE-ACCEPTANCE'/);
  assert.match(acceptanceJob, /environment:\s*staging/);
  assert.doesNotMatch(acceptanceJob, /environment:\s*production/i);
  assert.doesNotMatch(workflow, /render\.com|render deploy|production.*database/i);
});

test("quality CI runs the complete Neon storage verification suite", () => {
  assert.match(qualityWorkflow, /npm run verify:neon-storage/);
  assert.doesNotMatch(qualityWorkflow, /npm run test:neon-storage-roundtrip/);
});
