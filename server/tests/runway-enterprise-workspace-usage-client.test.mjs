import test from "node:test";
import assert from "node:assert/strict";
import {
  createRunwayEnterpriseWorkspaceUsageClient,
  summarizeRunwayWorkspaceTaskUsage
} from "../runway-enterprise-workspace-usage-client.mjs";

const row = (overrides = {}) => ({
  transactionId: "txn-001", taskId: "task-001", status: "SUCCEEDED", outputType: "video",
  outputCount: 1, timestamp: "2026-11-16T10:01:00.000Z", userId: 42, email: "member@example.com",
  workspaceId: 7, workspaceName: "Studio", projectId: "project-1", projectName: "Campaign",
  tool: "Gen-4 Video", credits: 160, unit: "credits", type: "charge", ...overrides
});
const page = (data, hasMore = false, nextCursor = null) => new Response(JSON.stringify({ data, hasMore, nextCursor }), { status: 200 });
const options = fetchImpl => ({
  apiKey: "test-server-key", enabled: true, fetchImpl, sleep: async () => {}
});
const window = { from: "2026-11-16T00:00:00.000Z", to: "2026-11-17T00:00:00.000Z" };

test("does not enable Enterprise workspace reporting without explicit opt-in and server key", () => {
  assert.throws(() => createRunwayEnterpriseWorkspaceUsageClient({ apiKey: "key", enabled: false }),
    error => error.code === "RUNWAY_WORKSPACE_USAGE_DISABLED");
  assert.throws(() => createRunwayEnterpriseWorkspaceUsageClient({ apiKey: "", enabled: true }),
    error => error.code === "RUNWAY_WORKSPACE_USAGE_KEY_REQUIRED");
});

test("fetches every page with the exact closed window and strips member email PII", async () => {
  const requests = [];
  const client = createRunwayEnterpriseWorkspaceUsageClient(options(async url => {
    requests.push(new URL(url));
    return page([row()], false, null);
  }));
  const rows = await client.listUsage({ ...window, organizationId: "0195a3f2-1e5f-7abc-8def-0123456789ab", workspaceIds: [7], limit: 100 });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].pathname, "/v1/organization/webapp/usage");
  assert.equal(requests[0].searchParams.get("from"), window.from);
  assert.equal(requests[0].searchParams.get("to"), window.to);
  assert.equal(requests[0].searchParams.get("organizationId"), "0195a3f2-1e5f-7abc-8def-0123456789ab");
  assert.equal(requests[0].searchParams.get("workspaceIds"), "7");
  assert.equal(rows.length, 1);
  assert.equal("email" in rows[0], false);
});

test("paginates with opaque cursors and de-duplicates stable transaction IDs", async () => {
  let call = 0;
  const client = createRunwayEnterpriseWorkspaceUsageClient(options(async url => {
    call++;
    assert.equal(new URL(url).searchParams.get("limit"), "100");
    if (call === 1) return page([row()], true, "opaque-cursor");
    assert.equal(new URL(url).searchParams.get("cursor"), "opaque-cursor");
    return page([row(), row({ transactionId: "txn-002", credits: 20 })], false, null);
  }));
  const rows = await client.listUsage(window);
  assert.equal(call, 2);
  assert.deepEqual(rows.map(item => item.transactionId), ["txn-001", "txn-002"]);
});

test("rejects conflicting duplicate transaction IDs and malformed envelopes", async () => {
  const duplicate = createRunwayEnterpriseWorkspaceUsageClient(options(async () =>
    page([row(), row({ credits: 200 })])));
  await assert.rejects(() => duplicate.listUsage(window),
    error => error.code === "RUNWAY_WORKSPACE_USAGE_DUPLICATE_CONFLICT");
  const malformed = createRunwayEnterpriseWorkspaceUsageClient(options(async () =>
    new Response(JSON.stringify({ data: [], hasMore: true, nextCursor: null }), { status: 200 })));
  await assert.rejects(() => malformed.listUsage(window),
    error => error.code === "RUNWAY_WORKSPACE_USAGE_RESPONSE_INVALID");
});

test("retries rate limits with bounded Retry-After and preserves the reporting window", async () => {
  let calls = 0;
  const waits = [];
  const client = createRunwayEnterpriseWorkspaceUsageClient({
    ...options(async () => {
      calls++;
      return calls === 1
        ? new Response("rate limited", { status: 429, headers: { "retry-after": "2" } })
        : page([row()]);
    }),
    sleep: async ms => waits.push(ms)
  });
  const rows = await client.listUsage(window);
  assert.equal(rows.length, 1);
  assert.equal(calls, 2);
  assert.deepEqual(waits, [2000]);
});

test("maps Enterprise and linked-workspace authorization failures without leaking response bodies", async () => {
  const client = createRunwayEnterpriseWorkspaceUsageClient(options(async () =>
    new Response(JSON.stringify({ error: "private provider response" }), { status: 401 })));
  await assert.rejects(() => client.listUsage(window),
    error => error.code === "RUNWAY_WORKSPACE_USAGE_ACCESS_DENIED" && !error.message.includes("private provider response"));
});

test("validates row schemas, signed refund direction and ISO date windows", async () => {
  for (const invalid of [
    row({ credits: -10, type: "charge" }),
    row({ credits: 10, type: "refund" }),
    row({ credits: "160" }),
    row({ unit: "USD" }),
    row({ transactionId: "" })
  ]) {
    const client = createRunwayEnterpriseWorkspaceUsageClient(options(async () => page([invalid])));
    await assert.rejects(() => client.listUsage(window),
      error => error.code === "RUNWAY_WORKSPACE_USAGE_ROW_INVALID");
  }
  const client = createRunwayEnterpriseWorkspaceUsageClient(options(async () => page([])));
  await assert.rejects(() => client.listUsage({ from: "not-a-date", to: window.to }),
    error => error.code === "RUNWAY_WORKSPACE_USAGE_WINDOW_INVALID");
});

test("sums charge and negative refund rows for an exact workspace generation", () => {
  const rows = [
    row({ transactionId: "txn-charge-1", credits: 160 }),
    row({ transactionId: "txn-charge-2", credits: 20 }),
    row({ transactionId: "txn-refund-1", credits: -50, type: "refund" })
  ];
  const summary = summarizeRunwayWorkspaceTaskUsage(rows, "task-001");
  assert.equal(summary.chargedCredits, 180);
  assert.equal(summary.refundedCredits, 50);
  assert.equal(summary.netCredits, 130);
  assert.equal("amountUsd" in summary, false);
  assert.equal(summary.transactionCount, 3);
});

test("does not treat a refund-only or over-refunded task as a settled zero-cost generation", () => {
  assert.throws(() => summarizeRunwayWorkspaceTaskUsage([
    row({ transactionId: "refund", credits: -10, type: "refund" })
  ], "task-001"), error => error.code === "RUNWAY_WORKSPACE_USAGE_NOT_SETTLED");
  assert.throws(() => summarizeRunwayWorkspaceTaskUsage([
    row({ transactionId: "charge", credits: 10 }),
    row({ transactionId: "refund", credits: -20, type: "refund" })
  ], "task-001"), error => error.code === "RUNWAY_WORKSPACE_USAGE_NOT_SETTLED");
});

test("keeps App Studio usage without a generation task out of per-task settlement", () => {
  const rows = [row({ taskId: null, transactionId: "app-studio", credits: 100 })];
  assert.throws(() => summarizeRunwayWorkspaceTaskUsage(rows, "task-001"),
    error => error.code === "RUNWAY_WORKSPACE_USAGE_NOT_SETTLED");
});
