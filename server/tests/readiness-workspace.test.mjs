import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const app = await readFile(new URL("../../src/platform/app.ts", import.meta.url), "utf8");
const start = app.indexOf("function readiness(){");
const end = app.indexOf("\nfunction runtime()", start);
assert.ok(start >= 0 && end > start, "readiness workspace must remain present");
const workspace = app.slice(start, end);
const refreshStart = app.indexOf("async function refreshLiveReadiness()");
const refreshEnd = app.indexOf("\nfunction readiness()", refreshStart);
assert.ok(refreshStart >= 0 && refreshEnd > refreshStart, "live readiness refresh must remain present");
const liveRefresh = app.slice(refreshStart, refreshEnd);

test("release readiness workspace reports current staging truth instead of stale mainline snapshots", () => {
  assert.match(workspace, /STAGING RELEASE · COMMERCIAL LAUNCH GATED/);
  assert.match(workspace, /data-readiness-refresh/);
  assert.match(workspace, /COMMERCIAL LAUNCH CRITICAL PATH/);
  assert.doesNotMatch(workspace, /e68886127174ff72ba8c3d08998aa84d2e4e122a|27 \/ 28|PR #946|PRs #1073/);
});

test("live readiness distinguishes Paddle and Pesapal merchant setup from legacy Flutterwave configuration", () => {
  assert.match(liveRefresh, /Paddle merchant configuration/);
  assert.match(liveRefresh, /Paddle checkout availability/);
  assert.match(liveRefresh, /Pesapal merchant configuration/);
  assert.match(liveRefresh, /Pesapal checkout availability/);
  assert.match(liveRefresh, /Paddle\/Pesapal checkout readiness/);
  assert.match(liveRefresh, /paddlePesapal\?\.paddle\?\.configured/);
  assert.match(liveRefresh, /paddlePesapal\?\.pesapal\?\.configured/);
  assert.match(liveRefresh, /Legacy Flutterwave credentials/);
});

test("billing checkout exposes only independently configured subscription providers", () => {
  const billingStart = app.indexOf("function billingWorkspace()");
  const billingEnd = app.indexOf("\nasync function loadBillingWorkspace", billingStart);
  assert.ok(billingStart >= 0 && billingEnd > billingStart, "billing workspace must remain present");
  const billing = app.slice(billingStart, billingEnd);
  assert.match(billing, /providerStatus\.paddle\.enabled/);
  assert.match(billing, /providerStatus\.pesapal\.enabled/);
  assert.match(billing, /availableProviderOptions/);
  assert.match(billing, /Paddle management is not configured in this environment/);
});
