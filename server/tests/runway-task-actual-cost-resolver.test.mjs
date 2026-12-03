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
    apiKey: "server-test-key", enabled: true, fetchImpl, usdPerCredit: 0.01, now: () => current
  });
}

test("billing readiness verifies linked linked workspace access before generation", async () => {
  let requested;
  const resolve = createRunwayTaskActualCostResolver({
    apiKey: "server-test-key", enabled: true, usdPerCredit: 0.01, now: () => current,
    fetchImpl: async url => {
      requested = new URL(url);
      return response({ data: [], hasMore: false, nextCursor: null });
    }
  });
  assert.equal(await resolve.assertAvailable(), true);
  assert.equal(requested.pathname, "/v1/organization/webapp/usage");
  assert.equal(requested.searchParams.get("limit"), "1");
});

test("billing readiness blocks Veo generation if linked workspace usage is not authorized", async () => {
  const resolve = createRunwayTaskActualCostResolver({
    apiKey: "server-test-key", enabled: true, usdPerCredit: 0.01, now: () => current,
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
  assert.equal(cost.evidenceReference, "runway-workspace-task-usage:" + id + ":160credits");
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

test("keeps budget unresolved when the linked-workspace usage row has not settled", async () => {
  const resolve = resolver(async () => response({ data: [], hasMore: false, nextCursor: null }));
  await assert.rejects(
    () => resolve({ job, input, task, providerTaskId: id, submissionMetadata: { submittedAt } }),
    error => error.code === "RUNWAY_TASK_BILLING_NOT_SETTLED"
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


test("settles Seedance and Kling task charges using exact configured workspace tool names and contracted credit rate", async () => {
  for (const [model, tool, credits, rate] of [
    ["seedance2_5", "Seedance 2.5", 160, 0.0075],
    ["kling_4_flash", "Kling 4 Flash", 80, 0.0125]
  ]) {
    const resolve = createRunwayTaskActualCostResolver({
      apiKey: "server-test-key", enabled: true, usdPerCredit: rate,
      toolByModel: { [model]: tool }, now: () => current,
      fetchImpl: async () => response({
        data: [row({ tool, credits })], hasMore: false, nextCursor: null
      })
    });
    const cost = await resolve({
      job,
      input: { provider: "runway", model },
      task: { status: "succeeded", taskId: id, provider: "runway", model },
      providerTaskId: id,
      submissionMetadata: { submittedAt }
    });
    assert.equal(cost.amount, Number((credits * rate).toFixed(6)));
    assert.equal(cost.usdPerCredit, rate);
    assert.equal(cost.creditsCharged, credits);
    assert.equal(cost.providerTool, tool);
    assert.ok(resolve.supportedModels.includes(model));
  }
});

test("refuses a Runway model without an exact configured workspace tool mapping", async () => {
  const resolve = resolver(async () => response({ data: [row()], hasMore: false, nextCursor: null }));
  await assert.rejects(() => resolve({
    job, input: { provider: "runway", model: "seedance2_5" },
    task: { ...task, model: "seedance2_5" }, providerTaskId: id,
    submissionMetadata: { submittedAt }
  }), error => error.code === "RUNWAY_TASK_BILLING_INPUT_INVALID");
});

test("requires a verified account credit rate and rejects malformed tool maps", () => {
  assert.throws(() => createRunwayTaskActualCostResolver({
    apiKey: "key", enabled: true, usdPerCredit: ""
  }), error => error.code === "RUNWAY_TASK_BILLING_RATE_REQUIRED");
  assert.throws(() => createRunwayTaskActualCostResolver({
    apiKey: "key", enabled: true, usdPerCredit: 0.01,
    toolByModel: { seedance2_5: "" }
  }), error => error.code === "RUNWAY_TASK_BILLING_TOOL_MAP_INVALID");
  assert.throws(() => createRunwayTaskActualCostResolver({
    apiKey: "key", enabled: true, usdPerCredit: 0.01,
    toolByModel: { unknown_model: "unknown tool" }
  }), error => error.code === "RUNWAY_TASK_BILLING_TOOL_MAP_INVALID");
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
