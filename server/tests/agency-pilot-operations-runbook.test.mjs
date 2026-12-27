import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../../docs/ops/AGENCY-PILOT-OPERATIONS-AND-RECOVERY.md", import.meta.url);

test("agency pilot runbook defines intake, client-safe scope and verified payment authorization", async () => {
  const doc = await readFile(root, "utf8");
  assert.match(doc, /Agency pilot intake and acceptance/);
  assert.match(doc, /client-safe agency handoff/i);
  assert.match(doc, /server-side ledger/);
  assert.match(doc, /A screenshot, browser redirect or customer assertion is not payment evidence/);
});

test("queue recovery runbook distinguishes expired leases from ambiguous provider submissions", async () => {
  const doc = await readFile(root, "utf8");
  assert.match(doc, /Expired lease, no provider submission ambiguity/);
  assert.match(doc, /Provider submission outcome unknown/);
  assert.match(doc, /Never submit a duplicate generation/);
  assert.match(doc, /current lease fencing is respected/);
  assert.match(doc, /configured attempt ceiling/);
});

test("operational runbook records monitoring's manual-only status and human escalation", async () => {
  const doc = await readFile(root, "utf8");
  assert.match(doc, /manual-only/);
  assert.match(doc, /synthetic test alert/);
  assert.match(doc, /Critical:/);
  assert.match(doc, /High:/);
  assert.match(doc, /Normal:/);
  assert.match(doc, /agreed support window/);
});

test("backup and payment sections preserve explicit production and spending gates", async () => {
  const doc = await readFile(root, "utf8");
  assert.match(doc, /temporary, not an independently controlled off-site backup destination/);
  assert.match(doc, /RTO remains unmeasured|RTO remains unmeasured/i);
  assert.match(doc, /Pesapal/);
  assert.match(doc, /Keep live mode disabled/);
  assert.match(doc, /explicit cost and owner approval/);
  assert.match(doc, /production-not-approved/);
});

test("release checklist requires integrated staging workflow, recovery, finance, monitoring and support evidence", async () => {
  const doc = await readFile(root, "utf8");
  for (const phrase of [
    "quote → customer authorization → durable admission → execution → private delivery",
    "Restart/expired-lease recovery",
    "Customer reservation",
    "synthetic alert delivery",
    "full restore rehearsal",
    "Support window, escalation contact",
    "Owner explicitly approves"
  ]) assert.ok(doc.includes(phrase), "missing release gate: " + phrase);
});
