import test from "node:test";
import assert from "node:assert/strict";
import { createRunwayTaskActualCostResolver, runwayUsageTagForJob } from "../runway-task-actual-cost-resolver.mjs";

const jobId = "497f6eca-6276-4993-bfeb-53cbbbba6f08";
const id = "597f6eca-6276-4993-bfeb-53cbbbba6f08";
const tag = "evjob:" + jobId;
const submittedAt = "2026-11-16T10:00:00.000Z";
const current = new Date("2026-11-16T10:02:00.000Z");
const job = { id: jobId, created_at: submittedAt };
const input = { provider: "runway", model: "aleph2" };
const task = { status: "succeeded", taskId: id, provider: "runway", model: "aleph2" };
const response = (body, status = 200) => new Response(JSON.stringify(body), { status });

function usageBody({ credits = 224, tagCredits = credits, model = "aleph2", tagValue = tag, date = "2026-11-16" } = {}) {
  return {
    results: credits === null ? [] : [{ date, usedCredits: [{ model, amount: credits }] }],
    models: [model],
    apiKeys: [],
    resultsByTag: tagCredits === null ? [] : [{ date, usedCredits: [{ tag: tagValue, amount: tagCredits }] }],
    tags: tagValue === null ? [] : [tagValue]
  };
}

function resolver(fetchImpl) {
  return createRunwayTaskActualCostResolver({
    apiKey: "server-test-key", enabled: true, fetchImpl, now: () => current
  });
}

test("derives a deterministic, non-PII usage tag from a durable job UUID", () => {
  assert.equal(runwayUsageTagForJob(jobId), tag);
  assert.throws(() => runwayUsageTagForJob("chris@example.com"), error => error.code === "RUNWAY_TASK_BILLING_INPUT_INVALID");
});

test("billing readiness checks the API project's own usage endpoint, not Enterprise web-app reporting", async () => {
  let requested;
  const resolve = resolver(async (url, init) => {
    requested = { url: new URL(url), init, body: JSON.parse(init.body) };
    return response(usageBody({ credits: null, tagCredits: null, tagValue: null }));
  });
  assert.equal(await resolve.assertAvailable(), true);
  assert.equal(requested.url.pathname, "/v1/organization/usage");
  assert.equal(requested.init.method, "POST");
  assert.deepEqual(requested.body, {
    startDate: "2026-11-15", beforeDate: "2026-11-17", groupBy: "tag"
  });
  assert.equal(requested.init.headers["X-Runway-Version"], "2024-11-06");
});

test("blocks execution when API project usage reporting is unauthorized", async () => {
  const resolve = resolver(async () => response({ error: "unauthorized" }, 401));
  await assert.rejects(() => resolve.assertAvailable(), error => error.code === "RUNWAY_TASK_BILLING_ACCESS_DENIED");
});

test("settles Aleph cost from a unique job tag and exact model-level API usage", async () => {
  let requested;
  const resolve = resolver(async (url, init) => {
    requested = { url: new URL(url), body: JSON.parse(init.body) };
    return response(usageBody());
  });
  const cost = await resolve({
    job, input, task, providerTaskId: id,
    submissionMetadata: { submittedAt, usageTag: tag }
  });
  assert.equal(cost.amount, 2.24);
  assert.equal(cost.amountMicros, 2240000);
  assert.equal(cost.currency, "USD");
  assert.equal(cost.creditsCharged, 224);
  assert.equal(cost.providerTaskId, id);
  assert.equal(cost.usageTag, tag);
  assert.equal(cost.evidenceGranularity, "unique-job-tag-daily-model-aggregate");
  assert.match(cost.evidenceReference, new RegExp("^runway-api-tag-usage:" + tag + ":aleph2:2240000:[a-f0-9]{64}$"));
  assert.equal(requested.url.pathname, "/v1/organization/usage");
  assert.deepEqual(requested.body, {
    startDate: "2026-11-16", beforeDate: "2026-11-17",
    tags: [tag], groupBy: "tag"
  });
});

test("does not confuse API project usage with Enterprise linked-workspace credits", async () => {
  let requestedPath;
  const resolve = resolver(async url => {
    requestedPath = new URL(url).pathname;
    return response(usageBody());
  });
  await resolve({ job, input, task, providerTaskId: id, submissionMetadata: { submittedAt, usageTag: tag } });
  assert.notEqual(requestedPath, "/v1/organization/webapp/usage");
});

test("keeps settlement unresolved until hourly API usage reporting includes the unique job tag", async () => {
  const resolve = resolver(async () => response(usageBody({ credits: null, tagCredits: null, tagValue: null })));
  await assert.rejects(
    () => resolve({ job, input, task, providerTaskId: id, submissionMetadata: { submittedAt, usageTag: tag } }),
    error => error.code === "RUNWAY_TASK_BILLING_NOT_SETTLED"
  );
});

test("rejects a missing or mismatched job attribution tag", async () => {
  const resolve = resolver(async () => response(usageBody()));
  await assert.rejects(
    () => resolve({ job, input, task, providerTaskId: id, submissionMetadata: { submittedAt } }),
    error => error.code === "RUNWAY_TASK_BILLING_TAG_MISSING"
  );
  await assert.rejects(
    () => resolve({ job, input, task, providerTaskId: id, submissionMetadata: { submittedAt, usageTag: "evjob:597f6eca-6276-4993-bfeb-53cbbbba6f08" } }),
    error => error.code === "RUNWAY_TASK_BILLING_TAG_MISSING"
  );
});

test("rejects model/tag totals that do not reconcile or include a different model", async () => {
  for (const body of [
    usageBody({ credits: 224, tagCredits: 196 }),
    usageBody({ credits: 224, tagCredits: 224, model: "gen4.5" })
  ]) {
    const resolve = resolver(async () => response(body));
    await assert.rejects(
      () => resolve({ job, input, task, providerTaskId: id, submissionMetadata: { submittedAt, usageTag: tag } }),
      error => error.code === "RUNWAY_TASK_BILLING_RECONCILIATION_MISMATCH" ||
        error.code === "RUNWAY_TASK_BILLING_NOT_SETTLED"
    );
  }
});

test("rejects zero or negative net totals until a verifiable positive settlement is available", async () => {
  for (const credits of [0, -28]) {
    const resolve = resolver(async () => response(usageBody({ credits, tagCredits: credits })));
    await assert.rejects(
      () => resolve({ job, input, task, providerTaskId: id, submissionMetadata: { submittedAt, usageTag: tag } }),
      error => error.code === "RUNWAY_TASK_BILLING_NOT_SETTLED"
    );
  }
});

test("requires exact provider, model, task, succeeded state and durable job identity", async () => {
  const resolve = resolver(async () => response(usageBody()));
  const base = { job, input, task, providerTaskId: id, submissionMetadata: { submittedAt, usageTag: tag } };
  for (const bad of [
    { ...base, input: { provider: "other", model: "aleph2" } },
    { ...base, task: { ...task, status: "running" } },
    { ...base, task: { ...task, taskId: jobId } },
    { ...base, providerTaskId: "not-a-uuid" },
    { ...base, job: { ...job, id: "not-a-uuid" } }
  ]) {
    await assert.rejects(
      () => resolve(bad),
      error => error.code === "RUNWAY_TASK_BILLING_INPUT_INVALID"
    );
  }
});

test("rejects malformed daily/model/tag response structures", async () => {
  for (const body of [
    { results: {}, resultsByTag: [], tags: [] },
    { results: [], resultsByTag: {}, tags: [] },
    { results: [], resultsByTag: [], tags: "not-an-array" },
    { results: [{ date: "2026-11-16", usedCredits: [{ model: "aleph2", amount: "224" }] }], resultsByTag: [], tags: [tag] }
  ]) {
    const resolve = resolver(async () => response(body));
    await assert.rejects(
      () => resolve({ job, input, task, providerTaskId: id, submissionMetadata: { submittedAt, usageTag: tag } }),
      error => error.code === "RUNWAY_TASK_BILLING_RESPONSE_INVALID" ||
        error.code === "RUNWAY_TASK_BILLING_NOT_SETTLED"
    );
  }
});
