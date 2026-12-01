import { createHash } from "node:crypto";

const API_ORIGIN = "https://api.dev.runwayml.com";
const API_VERSION = "2024-11-06";
const MODEL_BY_ID = Object.freeze({
  "aleph2": "aleph2"
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fail = (message, code) => Object.assign(new Error(message), { code });

function validTimestamp(value) {
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function utcDate(value) {
  return value.toISOString().slice(0, 10);
}

function addUtcDays(date, days) {
  const copy = new Date(date);
  copy.setUTCDate(copy.getUTCDate() + days);
  return utcDate(copy);
}

export function runwayUsageTagForJob(jobId) {
  if (typeof jobId !== "string" || !UUID.test(jobId)) {
    throw fail("Runway usage attribution requires a durable UUID job ID.", "RUNWAY_TASK_BILLING_INPUT_INVALID");
  }
  return "evjob:" + jobId.toLowerCase();
}

/**
 * Runway's API-project usage endpoint reports daily, model-level credit totals,
 * not individual task rows. A unique, non-PII X-Runway-Tags value is attached to
 * each generation request and used to isolate that job's daily usage.
 *
 * This is deliberately distinct from /organization/webapp/usage: that endpoint
 * reports linked web-app workspaces and is Enterprise-only. API project credits
 * and web-app workspace credits are separate pools.
 */
export function createRunwayTaskActualCostResolver({
  apiKey = process.env.RUNWAY_API_KEY || process.env.RUNWAYML_API_SECRET,
  enabled = process.env.RUNWAY_API_USAGE_ENABLED === "true",
  fetchImpl = globalThis.fetch,
  timeoutMs = 15000,
  now = () => new Date()
} = {}) {
  const key = String(apiKey || "").trim();
  if (enabled !== true) throw fail("Runway API usage reconciliation is not enabled.", "RUNWAY_TASK_BILLING_DISABLED");
  if (!key) throw fail("Runway API usage reconciliation requires a server-side API key.", "RUNWAY_TASK_BILLING_KEY_REQUIRED");
  if (typeof fetchImpl !== "function" || !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000) {
    throw fail("Runway API usage client configuration is invalid.", "RUNWAY_TASK_BILLING_CONFIG_INVALID");
  }

  async function queryUsage(body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetchImpl(API_ORIGIN + "/v1/organization/usage", {
        method: "POST",
        headers: {
          authorization: "Bearer " + key,
          "X-Runway-Version": API_VERSION,
          accept: "application/json",
          "content-type": "application/json"
        },
        body: JSON.stringify(body),
        signal: controller.signal,
        redirect: "error"
      });
    } catch (error) {
      throw fail(error?.name === "AbortError" ? "Runway API usage query timed out." : "Runway API usage is temporarily unavailable.", "RUNWAY_TASK_BILLING_UNAVAILABLE");
    } finally {
      clearTimeout(timer);
    }
    if (response.status === 401 || response.status === 403) {
      throw fail("Runway API usage is not authorized for this API project.", "RUNWAY_TASK_BILLING_ACCESS_DENIED");
    }
    if (response.status === 429 || response.status >= 500) {
      throw fail("Runway API usage is temporarily unavailable; keep the customer reservation unresolved.", "RUNWAY_TASK_BILLING_UNAVAILABLE");
    }
    if (!response.ok) throw fail("Runway API usage query failed (HTTP " + response.status + ").", "RUNWAY_TASK_BILLING_QUERY_FAILED");
    const raw = await response.text();
    if (Buffer.byteLength(raw) > 2 * 1024 * 1024) throw fail("Runway API usage response exceeded 2 MiB.", "RUNWAY_TASK_BILLING_RESPONSE_INVALID");
    let page;
    try { page = JSON.parse(raw); } catch { throw fail("Runway API usage returned invalid JSON.", "RUNWAY_TASK_BILLING_RESPONSE_INVALID"); }
    if (!page || typeof page !== "object" || !Array.isArray(page.results) ||
        !Array.isArray(page.resultsByTag) || !Array.isArray(page.tags)) {
      throw fail("Runway API usage response is missing the documented daily/model/tag breakdowns.", "RUNWAY_TASK_BILLING_RESPONSE_INVALID");
    }
    return page;
  }

  async function assertAvailable() {
    const current = validTimestamp(now());
    if (!current) throw fail("Runway API usage readiness check has an invalid clock.", "RUNWAY_TASK_BILLING_CONFIG_INVALID");
    const page = await queryUsage({
      startDate: addUtcDays(current, -1),
      beforeDate: addUtcDays(current, 1),
      groupBy: "tag"
    });
    if (!Array.isArray(page.results) || !Array.isArray(page.resultsByTag) || !Array.isArray(page.tags)) {
      throw fail("Runway API usage readiness response is malformed.", "RUNWAY_TASK_BILLING_RESPONSE_INVALID");
    }
    return true;
  }

  const resolveRunwayTaskActualCost = async function({
    job, input, task, providerTaskId, submissionMetadata
  } = {}) {
    const model = input?.model || task?.model;
    const expectedModel = MODEL_BY_ID[model];
    if (input?.provider !== "runway" || task?.provider !== "runway" || task?.model !== model ||
        !expectedModel || typeof providerTaskId !== "string" || !UUID.test(providerTaskId) ||
        task?.taskId !== providerTaskId || task?.status !== "succeeded" ||
        !job || typeof job.id !== "string" || !UUID.test(job.id)) {
      throw fail("Runway settlement requires the exact succeeded task, model and durable job identity.", "RUNWAY_TASK_BILLING_INPUT_INVALID");
    }
    const expectedTag = runwayUsageTagForJob(job.id);
    if (submissionMetadata?.usageTag !== expectedTag) {
      throw fail("Runway settlement is missing the exact per-job usage attribution tag.", "RUNWAY_TASK_BILLING_TAG_MISSING");
    }
    const submittedAt = validTimestamp(submissionMetadata?.submittedAt || job?.created_at || job?.createdAt);
    const current = validTimestamp(now());
    if (!submittedAt || !current || submittedAt.getTime() > current.getTime() + 300000 ||
        current.getTime() - submittedAt.getTime() > 89 * 86400000) {
      throw fail("Runway API usage settlement requires a submission timestamp within the last 89 days.", "RUNWAY_TASK_BILLING_TIMESTAMP_INVALID");
    }

    const startDate = utcDate(submittedAt);
    const beforeDate = addUtcDays(current, 1);
    const page = await queryUsage({
      startDate,
      beforeDate,
      tags: [expectedTag],
      groupBy: "tag"
    });
    if (!page.tags.includes(expectedTag)) {
      throw fail("Runway has not reported usage for this uniquely tagged generation yet; usage reports update hourly.", "RUNWAY_TASK_BILLING_NOT_SETTLED");
    }

    const modelCredits = new Map();
    for (const day of page.results) {
      if (!day || typeof day.date !== "string" || !/^\\d{4}-\\d{2}-\\d{2}$/.test(day.date) ||
          day.date < startDate || day.date >= beforeDate || !Array.isArray(day.usedCredits)) {
        throw fail("Runway model usage breakdown is malformed or outside the requested UTC date window.", "RUNWAY_TASK_BILLING_RESPONSE_INVALID");
      }
      for (const item of day.usedCredits) {
        if (!item || typeof item.model !== "string" || typeof item.amount !== "number" ||
            !Number.isFinite(item.amount) || !Number.isSafeInteger(Math.round(item.amount * 10000))) {
          throw fail("Runway model usage amount is invalid.", "RUNWAY_TASK_BILLING_RESPONSE_INVALID");
        }
        modelCredits.set(item.model, (modelCredits.get(item.model) || 0) + item.amount);
      }
    }
    const tagCredits = new Map();
    for (const day of page.resultsByTag) {
      if (!day || typeof day.date !== "string" || !/^\\d{4}-\\d{2}-\\d{2}$/.test(day.date) ||
          day.date < startDate || day.date >= beforeDate || !Array.isArray(day.usedCredits)) {
        throw fail("Runway tag usage breakdown is malformed or outside the requested UTC date window.", "RUNWAY_TASK_BILLING_RESPONSE_INVALID");
      }
      for (const item of day.usedCredits) {
        if (!item || (item.tag !== null && typeof item.tag !== "string") ||
            typeof item.amount !== "number" || !Number.isFinite(item.amount)) {
          throw fail("Runway tag usage amount is invalid.", "RUNWAY_TASK_BILLING_RESPONSE_INVALID");
        }
        if (item.tag === expectedTag) tagCredits.set(day.date, item.amount);
      }
    }

    const totalTagCredits = [...tagCredits.values()].reduce((sum, value) => sum + value, 0);
    const totalModelCredits = modelCredits.get(expectedModel) || 0;
    const allModelCredits = [...modelCredits.values()].reduce((sum, value) => sum + value, 0);
    const toMicros = value => {
      const micros = Math.round(value * 10000);
      if (!Number.isSafeInteger(micros) || Math.abs(value * 10000 - micros) > 0.0001) {
        throw fail("Runway usage cannot be converted to exact integer USD micros.", "RUNWAY_TASK_BILLING_ROW_INVALID");
      }
      return micros;
    };
    const tagMicros = toMicros(totalTagCredits);
    const modelMicros = toMicros(totalModelCredits);
    const allModelsMicros = toMicros(allModelCredits);
    if (tagMicros <= 0 || modelMicros <= 0) {
      throw fail("Runway has not reported a positive settled charge for this generation yet; refunds and zero-net totals require manual reconciliation.", "RUNWAY_TASK_BILLING_NOT_SETTLED");
    }
    if (tagMicros !== modelMicros || modelMicros !== allModelsMicros) {
      throw fail("Runway's unique job-tag total does not reconcile to exactly one expected model usage total.", "RUNWAY_TASK_BILLING_RECONCILIATION_MISMATCH");
    }

    const evidence = [
      expectedTag, providerTaskId, expectedModel, startDate, beforeDate,
      String(modelMicros), [...tagCredits.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, amount]) => date + ":" + amount).join("|")
    ].join(":");
    const digest = createHash("sha256").update(evidence).digest("hex");
    return Object.freeze({
      amount: Number((modelMicros / 1000000).toFixed(6)),
      amountMicros: modelMicros,
      currency: "USD",
      evidenceReference: "runway-api-tag-usage:" + expectedTag + ":" + expectedModel + ":" + modelMicros + ":" + digest,
      creditsCharged: totalModelCredits,
      model,
      providerTaskId,
      usageTag: expectedTag,
      evidenceGranularity: "unique-job-tag-daily-model-aggregate"
    });
  };
  resolveRunwayTaskActualCost.assertAvailable = assertAvailable;
  return resolveRunwayTaskActualCost;
}
