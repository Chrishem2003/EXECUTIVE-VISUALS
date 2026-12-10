import test from "node:test";
import assert from "node:assert/strict";
import { createRunwayTaskActualCostResolver } from "../runway-task-actual-cost-resolver.mjs";

const id = "497f6eca-6276-4993-bfeb-53cbbbba6f08";
const submittedAt = "2026-11-16T10:00:00.000Z";
const current = new Date("2026-11-16T10:02:00.000Z");
const job = { created_at: submittedAt };
const input = { provider: "runway", model: "veo3.1" };
const task = { status: "succeeded", taskId: id, provider: "runway", model: "veo3.1" };
const row = (overrides = {}) => ({
  transactionId: "txn-001", taskId: id, timestamp: "2026-11-16T10:01:00.000Z",
  tool: "Veo 3.1", credits: 160, unit: "credits", type: "charge", ...overrides
});
const response = (body, status = 200) => new Response(JSON.stringify(body), { status });

function resolver(fetchImpl, model = "veo3.1") {
  return createRunwayTaskActualCostResolver({
    apiKey: "server-test-key", enabled: true, fetchImpl, now: () => current
  });
}

test("billing readiness uses the current time as the exclusive end of its usage window", async () => {
  let requested;
  const resolve = createRunwayTaskActualCostResolver({
    apiKey: "server-test-key", enabled: true, now: () => current,
    fetchImpl: async url => { requested = new URL(url); return response({ data: [], hasMore: false, nextCursor: null }); }
  });
  await resolve.assertAvailable();
  assert.equal(requested.searchParams.get("from"), "2026-11-15T10:02:00.000Z");
  assert.equal(requested.searchParams.get("to"), "2026-11-16T10:02:00.000Z");
});

test("billing readiness verifies linked linked workspace access before generation", async () => {
  let requested;
  const resolve = createRunwayTaskActualCostResolver({
    apiKey: "server-test-key", enabled: true, now: () => current,
    fetchImpl: async url => {
      requested = new URL(url);
      return response({ data: [], hasMore: false, nextCursor: null });
    }
  });
  assert.equal(await resolve.assertAvailable(), true);
  assert.equal(requested.pathname, "/v1/organization/webapp/usage");
  assert.equal(requested.searchParams.get("limit"), "1");
});

test("billing readiness rejects terminal pages with stale cursors and nonterminal invalid cursors", async () => {
  const invalidPages = [
    { data: [], hasMore: false, nextCursor: "stale" },
    { data: [], hasMore: true, nextCursor: " " },
    { data: [], hasMore: true, nextCursor: "x".repeat(1001) }
  ];
  for (const page of invalidPages) {
    const resolve = createRunwayTaskActualCostResolver({
      apiKey: "server-test-key", enabled: true, now: () => current,
      fetchImpl: async () => response(page)
    });
    await assert.rejects(() => resolve.assertAvailable(),
      error => error.code === "RUNWAY_TASK_BILLING_RESPONSE_INVALID");
  }
});

test("billing readiness blocks Veo generation if linked workspace usage is not authorized", async () => {
  const resolve = createRunwayTaskActualCostResolver({
    apiKey: "server-test-key", enabled: true, now: () => current,
    fetchImpl: async () => response({ error: "enterprise required" }, 403)
  });
  await assert.rejects(() => resolve.assertAvailable(), error => error.code === "RUNWAY_TASK_BILLING_LINK_REQUIRED");
});

test("billing readiness rejects malformed pagination envelopes", async () => {
  const resolve = createRunwayTaskActualCostResolver({
    apiKey: "server-test-key", enabled: true, now: () => current,
    fetchImpl: async () => response({ data: [], hasMore: true, nextCursor: null })
  });
  await assert.rejects(() => resolve.assertAvailable(), error => error.code === "RUNWAY_TASK_BILLING_RESPONSE_INVALID");
});

test("ignores valid workspace usage rows with null taskId for non-generation App Studio usage", async () => {
  const appStudio = { transactionId: "app-studio-001", taskId: null };
  const resolve = resolver(async () => response({ data: [appStudio, row()], hasMore: false, nextCursor: null }));
  const cost = await resolve({ input, task, providerTaskId: id, submissionMetadata: { submittedAt } });
  assert.equal(cost.creditsCharged, 160);
  assert.equal(cost.transactionCount, 1);
});

test("rejects missing transaction identity and missing taskId while allowing explicit null taskId", async () => {
  for (const malformed of [
    { taskId: id },
    { transactionId: "missing-task-id" },
    { transactionId: " ", taskId: null },
    { transactionId: "valid-id", taskId: " " }
  ]) {
    const resolve = resolver(async () => response({ data: [malformed], hasMore: false, nextCursor: null }));
    await assert.rejects(() => resolve({ input, task, providerTaskId: id, submissionMetadata: { submittedAt } }),
      error => error.code === "RUNWAY_TASK_BILLING_RESPONSE_INVALID");
  }
});

test("requires nextCursor null exactly when hasMore is false", async () => {
  const resolve = resolver(async () => response({ data: [], hasMore: false, nextCursor: "stale-cursor" }));
  await assert.rejects(() => resolve({ input, task, providerTaskId: id, submissionMetadata: { submittedAt } }),
    error => error.code === "RUNWAY_TASK_BILLING_RESPONSE_INVALID");
});

test("rejects pagination cursor cycles instead of re-reading pages until the hard cap", async () => {
  let page = 0;
  const resolve = resolver(async () => {
    page += 1;
    if (page === 1) return response({ data: [], hasMore: true, nextCursor: "cursor-A" });
    if (page === 2) return response({ data: [], hasMore: true, nextCursor: "cursor-B" });
    return response({ data: [], hasMore: true, nextCursor: "cursor-A" });
  });
  await assert.rejects(() => resolve({ input, task, providerTaskId: id, submissionMetadata: { submittedAt } }),
    error => error.code === "RUNWAY_TASK_BILLING_RESPONSE_INVALID");
  assert.equal(page, 3);
});

test("rejects malformed usage records even when they do not identify the target task", async () => {
  for (const malformed of [null, [], {}, { taskId: " " }, { taskId: 42 }]) {
    const resolve = resolver(async () => response({ data: [malformed], hasMore: false, nextCursor: null }));
    await assert.rejects(() => resolve({ input, task, providerTaskId: id, submissionMetadata: { submittedAt } }),
      error => error.code === "RUNWAY_TASK_BILLING_RESPONSE_INVALID");
  }
});

test("rejects whitespace-only pagination cursors", async () => {
  const resolve = resolver(async () => response({ data: [], hasMore: true, nextCursor: "   " }));
  await assert.rejects(() => resolve({ input, task, providerTaskId: id, submissionMetadata: { submittedAt } }),
    error => error.code === "RUNWAY_TASK_BILLING_RESPONSE_INVALID");
});

test("settles Veo task cost from the exact linked-workspace per-generation usage row", async () => {
  let url;
  const resolve = resolver(async value => {
    url = new URL(value);
    return response({ data: [row()], hasMore: false, nextCursor: null });
  });
  const cost = await resolve({
    job, input, task, providerTaskId: id,
    submissionMetadata: { submittedAt }
  });
  assert.equal(cost.amount, 1.6);
  assert.equal(cost.currency, "USD");
  assert.equal(cost.creditsCharged, 160);
  assert.match(cost.evidenceReference, new RegExp("^runway-workspace-task-usage:" + id + ":160net-credits:[a-f0-9]{64}$"));
  assert.equal(url.pathname, "/v1/organization/webapp/usage");
  assert.equal(url.searchParams.get("limit"), "100");
  assert.equal(url.searchParams.get("from"), "2026-11-16T09:55:00.000Z");
  assert.equal(url.searchParams.get("to"), "2026-11-16T10:07:00.000Z");
});

test("paginates all exact task charge transactions without inventing refund semantics", async () => {
  let page = 0;
  const resolve = resolver(async () => {
    page += 1;
    if (page === 1) return response({ data: [row()], hasMore: true, nextCursor: "opaque-next" });
    return response({ data: [row({ transactionId: "txn-002", credits: 20 })], hasMore: false, nextCursor: null });
  });
  const cost = await resolve({ job, input, task, providerTaskId: id, submissionMetadata: { submittedAt } });
  assert.equal(page, 2);
  assert.equal(cost.creditsCharged, 180);
  assert.equal(cost.amount, 1.8);
  assert.equal(cost.transactionCount, 2);
});


test("settles Aleph 2.0 from exact task usage and nets documented refund rows", async () => {
  const alephInput = { provider: "runway", model: "aleph2" };
  const alephTask = { status: "succeeded", taskId: id, provider: "runway", model: "aleph2" };
  const rows = [
    row({ transactionId: "aleph-charge-1", tool: "Aleph 2.0", credits: 224, type: "charge" }),
    row({ transactionId: "aleph-refund-1", tool: "Aleph 2.0", credits: -28, type: "refund" })
  ];
  const resolve = resolver(async () => response({ data: rows, hasMore: false, nextCursor: null }));
  const cost = await resolve({
    job, input: alephInput, task: alephTask, providerTaskId: id,
    submissionMetadata: { submittedAt }
  });
  assert.equal(cost.amount, 1.96);
  assert.equal(cost.currency, "USD");
  assert.equal(cost.creditsCharged, 196);
  assert.equal(cost.chargedCredits, 224);
  assert.equal(cost.refundedCredits, 28);
  assert.equal(cost.transactionCount, 2);
  assert.match(cost.evidenceReference, new RegExp("^runway-workspace-task-usage:" + id + ":196net-credits:[a-f0-9]{64}$"));
});

test("accepts a fully refunded Aleph 2.0 task as zero net provider cost", async () => {
  const alephInput = { provider: "runway", model: "aleph2" };
  const alephTask = { status: "succeeded", taskId: id, provider: "runway", model: "aleph2" };
  const rows = [
    row({ transactionId: "aleph-charge-full", tool: "Aleph 2.0", credits: 56, type: "charge" }),
    row({ transactionId: "aleph-refund-full", tool: "Aleph 2.0", credits: -56, type: "refund" })
  ];
  const resolve = resolver(async () => response({ data: rows, hasMore: false, nextCursor: null }));
  const cost = await resolve({ job, input: alephInput, task: alephTask, providerTaskId: id, submissionMetadata: { submittedAt } });
  assert.equal(cost.amount, 0);
  assert.equal(cost.creditsCharged, 0);
  assert.equal(cost.chargedCredits, 56);
  assert.equal(cost.refundedCredits, 56);
});

test("rejects a refund with the wrong sign or a usage row for another Aleph tool", async () => {
  const alephInput = { provider: "runway", model: "aleph2" };
  const alephTask = { status: "succeeded", taskId: id, provider: "runway", model: "aleph2" };
  for (const bad of [
    row({ transactionId: "bad-refund-sign", tool: "Aleph 2.0", credits: 28, type: "refund" }),
    row({ transactionId: "bad-tool", tool: "Aleph 2.0 Preview", credits: 224, type: "charge" })
  ]) {
    const resolve = resolver(async () => response({ data: [bad], hasMore: false, nextCursor: null }));
    await assert.rejects(
      () => resolve({ job, input: alephInput, task: alephTask, providerTaskId: id, submissionMetadata: { submittedAt } }),
      error => error.code === "RUNWAY_TASK_BILLING_ROW_INVALID"
    );
  }
});

test("keeps budget unresolved when the linked-workspace usage row has not settled", async () => {
  const resolve = resolver(async () => response({ data: [], hasMore: false, nextCursor: null }));
  await assert.rejects(
    () => resolve({ job, input, task, providerTaskId: id, submissionMetadata: { submittedAt } }),
    error => error.code === "RUNWAY_TASK_BILLING_NOT_SETTLED"
  );
});

test("does not substitute job creation time for a missing provider-accepted timestamp", async () => {
  const resolve = resolver(async () => response({ data: [row()], hasMore: false, nextCursor: null }));
  await assert.rejects(
    () => resolve({ job, input, task, providerTaskId: id }),
    error => error.code === "RUNWAY_TASK_BILLING_TIMESTAMP_INVALID"
  );
  await assert.rejects(
    () => resolve({ job: { created_at: submittedAt }, input, task, providerTaskId: id,
      submissionMetadata: { submittedAt: null } }),
    error => error.code === "RUNWAY_TASK_BILLING_TIMESTAMP_INVALID"
  );
});

test("requires exact task ID, model, provider and successful task state", async () => {
  const resolve = resolver(async () => response({ data: [row()], hasMore: false, nextCursor: null }));
  await assert.rejects(
    () => resolve({ job, input, task: { ...task, taskId: "597f6eca-6276-4993-bfeb-53cbbbba6f08" }, providerTaskId: id, submissionMetadata: { submittedAt } }),
    error => error.code === "RUNWAY_TASK_BILLING_INPUT_INVALID"
  );
  await assert.rejects(
    () => resolve({ job, input: { ...input, model: "veo3.1_fast" }, task, providerTaskId: id, submissionMetadata: { submittedAt } }),
    error => error.code === "RUNWAY_TASK_BILLING_INPUT_INVALID"
  );
});

test("rejects usage rows for a different model, task, timestamp or malformed credit schema", async () => {
  for (const bad of [
    row({ taskId: "597f6eca-6276-4993-bfeb-53cbbbba6f08" }),
    row({ tool: "Veo 3.1 Fast" }),
    row({ timestamp: "2026-11-17T10:01:00.000Z" }),
    row({ credits: "160" }),
    row({ unit: "usd" }),
    row({ type: "refund" })
  ]) {
    const resolve = resolver(async () => response({ data: [bad], hasMore: false, nextCursor: null }));
    await assert.rejects(
      () => resolve({ job, input, task, providerTaskId: id, submissionMetadata: { submittedAt } }),
      error => error.code === "RUNWAY_TASK_BILLING_NOT_SETTLED" || error.code === "RUNWAY_TASK_BILLING_ROW_INVALID"
    );
  }
});

test("fails closed when linked workspace usage is unauthorized", async () => {
  const resolve = resolver(async () => response({ error: "enterprise required" }, 403));
  await assert.rejects(
    () => resolve({ job, input, task, providerTaskId: id, submissionMetadata: { submittedAt } }),
    error => error.code === "RUNWAY_TASK_BILLING_LINK_REQUIRED"
  );
});

test("requires explicit workspace usage opt-in and server-side credentials", () => {
  assert.throws(() => createRunwayTaskActualCostResolver({ apiKey: "key", enabled: false }), error => error.code === "RUNWAY_TASK_BILLING_DISABLED");
  assert.throws(() => createRunwayTaskActualCostResolver({ apiKey: "", enabled: true }), error => error.code === "RUNWAY_TASK_BILLING_KEY_REQUIRED");
});
