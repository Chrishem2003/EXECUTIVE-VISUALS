import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workflow = await readFile(new URL("../../.github/workflows/cloudflare-production-deploy.yml", import.meta.url), "utf8");

test("production deployment is manual-only and cannot run from push or pull request events", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /^\s{2}(?:push|pull_request):/m);
  assert.doesNotMatch(workflow, /branches:\s*\[main\]/);
});

test("workflow requires an explicit boolean confirmation and the main branch", () => {
  assert.match(workflow, /confirm_production_deploy:/);
  assert.match(workflow, /required:\s*true/);
  assert.match(workflow, /type:\s*boolean/);
  assert.match(workflow, /default:\s*false/);
  assert.match(workflow, /inputs\.confirm_production_deploy == true/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
});

test("deployment uses the protected production environment", () => {
  assert.match(workflow, /environment:\s*\n\s+name:\s*production/);
});

test("deployment fails closed when production credentials are absent", () => {
  assert.match(workflow, /Require production deployment credentials/);
  assert.match(workflow, /CLOUDFLARE_API_TOKEN is missing/);
  assert.match(workflow, /exit 1/);
  assert.match(workflow, /secrets\.CLOUDFLARE_API_TOKEN/);
});

test("production deployment retains full media, provenance and build verification", () => {
  assert.match(workflow, /scripts\/ci-setup-ffmpeg\.sh/);
  assert.match(workflow, /ffprobe/);
  assert.match(workflow, /@contentauth\/c2pa-node/);
  assert.match(workflow, /npm run typecheck/);
  assert.match(workflow, /npm run build/);
  assert.match(workflow, /wrangler@4\.160\.0 deploy --config wrangler\.production\.jsonc/);
});
