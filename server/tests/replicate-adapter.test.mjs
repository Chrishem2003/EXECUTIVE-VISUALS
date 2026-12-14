import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createReplicateAdapter } from "../replicate-adapter.mjs";

const version = "a".repeat(64);
const model = "bytedance/seedance-1-pro";
const base = {
  token: "replicate-test-token",
  allowedModels: { [model]: { version, validateInput: input => typeof input.prompt === "string" && input.prompt.length > 0 } }
};
const response = (value, status = 200, headers = {}) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: name => headers[name.toLowerCase()] || null },
  text: async () => value === null ? "" : JSON.stringify(value)
});
const prediction = (overrides = {}) => ({
  id: "pred_123456789",
  status: "starting",
  version,
  output: null,
  error: null,
  created_at: "2026-12-01T10:00:00Z",
  ...overrides
});

test("Replicate adapter creates only pinned, allowlisted asynchronous predictions", async () => {
  let request;
  const adapter = createReplicateAdapter({
    ...base, webhookUrl: "https://staging.example.test/api/webhooks/replicate",
    fetchImpl: async (url, options) => {
      request = { url, options, body: JSON.parse(options.body) };
      return response(prediction());
    }
  });
  const result = await adapter.createPrediction({ model, input: { prompt: "A cinematic dawn" }, cancelAfterSeconds: 600 });
  assert.equal(result.id, "pred_123456789");
  assert.equal(result.status, "starting");
  assert.equal(request.url, "https://api.replicate.com/v1/predictions");
  assert.equal(request.options.method, "POST");
  assert.equal(request.options.headers.authorization, "Bearer replicate-test-token");
  assert.equal(request.options.headers["Cancel-After"], "600s");
  assert.equal(request.body.version, version);
  assert.deepEqual(request.body.webhook_events_filter, ["completed"]);
  assert.equal(request.body.webhook, "https://staging.example.test/api/webhooks/replicate");
});

test("Replicate adapter rejects browser-selected models and invalid model inputs before network access", async () => {
  let calls = 0;
  const adapter = createReplicateAdapter({ ...base, fetchImpl: async () => { calls++; return response(prediction()); } });
  await assert.rejects(adapter.createPrediction({ model: "attacker/unknown", input: { prompt: "x" } }), error => error.code === "REPLICATE_MODEL_NOT_ALLOWED");
  await assert.rejects(adapter.createPrediction({ model, input: { prompt: "" } }), error => error.code === "REPLICATE_INPUT_INVALID");
  await assert.rejects(adapter.createPrediction({ model, input: { prompt: "x" }, cancelAfterSeconds: 2 }), error => error.code === "REPLICATE_DEADLINE_INVALID");
  assert.equal(calls, 0);
});

test("Replicate polling validates the server-allowlisted model and prediction identity", async () => {
  let url;
  const adapter = createReplicateAdapter({ ...base, fetchImpl: async value => { url = value; return response(prediction({ status: "succeeded", output: ["https://replicate.delivery/file.mp4"] })); } });
  const result = await adapter.getPrediction({ model, predictionId: "pred_123456789" });
  assert.equal(url, "https://api.replicate.com/v1/predictions/pred_123456789");
  assert.equal(result.status, "succeeded");
  assert.deepEqual(result.output, ["https://replicate.delivery/file.mp4"]);
  await assert.rejects(adapter.getPrediction({ model, predictionId: "../other" }), error => error.code === "REPLICATE_PREDICTION_ID_INVALID");
});

test("Replicate cancellation uses the exact prediction endpoint", async () => {
  let request;
  const adapter = createReplicateAdapter({ ...base, fetchImpl: async (url, options) => { request = { url, options }; return response(prediction({ status: "canceled" })); } });
  const result = await adapter.cancelPrediction({ model, predictionId: "pred_123456789" });
  assert.equal(request.url, "https://api.replicate.com/v1/predictions/pred_123456789/cancel");
  assert.equal(request.options.method, "POST");
  assert.equal(result.status, "canceled");
});

test("Replicate never automatically retries an ambiguous billable submission", async () => {
  let calls = 0;
  const adapter = createReplicateAdapter({ ...base, fetchImpl: async () => { calls++; throw new Error("socket reset"); } });
  await assert.rejects(adapter.createPrediction({ model, input: { prompt: "test" } }), error => error.code === "REPLICATE_SUBMISSION_AMBIGUOUS");
  assert.equal(calls, 1);
});

test("Replicate maps throttled/5xx submission to reconciliation instead of retry", async () => {
  let calls = 0;
  const adapter = createReplicateAdapter({ ...base, fetchImpl: async () => { calls++; return response({ detail: "busy" }, 429, { "retry-after": "4" }); } });
  await assert.rejects(adapter.createPrediction({ model, input: { prompt: "test" } }), error => error.code === "REPLICATE_SUBMISSION_AMBIGUOUS" && error.retryAfterSeconds === 4);
  assert.equal(calls, 1);
});

test("Replicate rejects a provider receipt for a different pinned version", async () => {
  const adapter = createReplicateAdapter({ ...base, fetchImpl: async () => response(prediction({ version: "b".repeat(64) })) });
  await assert.rejects(adapter.createPrediction({ model, input: { prompt: "test" } }), error => error.code === "REPLICATE_VERSION_MISMATCH");
});

function signedWebhook(rawBody, secret, timestamp, webhookId = "msg_123") {
  const key = Buffer.from(secret.slice(6), "base64");
  const signature = createHmac("sha256", key).update(webhookId + "." + timestamp + "." + rawBody).digest("base64");
  return { rawBody, webhookId, webhookTimestamp: String(timestamp), webhookSignature: "v1," + signature };
}

test("Replicate webhook verification authenticates raw bytes and returns terminal status", () => {
  const secret = "whsec_a2V5";
  const now = 1796120000000;
  const rawBody = JSON.stringify({ id: "pred_123456789", status: "succeeded", output: ["private-ingestion-required"] });
  const adapter = createReplicateAdapter({ ...base, webhookSecret: secret, now: () => now });
  const result = adapter.verifyWebhook(signedWebhook(rawBody, secret, Math.floor(now / 1000)));
  assert.equal(result.terminal, true);
  assert.equal(result.prediction.id, "pred_123456789");
});

test("Replicate webhook verification rejects tampering, stale timestamps and malformed signatures", () => {
  const secret = "whsec_a2V5";
  const now = 1796120000000;
  const rawBody = JSON.stringify({ id: "pred_123456789", status: "failed" });
  const adapter = createReplicateAdapter({ ...base, webhookSecret: secret, now: () => now });
  const valid = signedWebhook(rawBody, secret, Math.floor(now / 1000));
  assert.throws(() => adapter.verifyWebhook({ ...valid, rawBody: rawBody + " " }), error => error.code === "REPLICATE_WEBHOOK_SIGNATURE_INVALID");
  assert.throws(() => adapter.verifyWebhook(signedWebhook(rawBody, secret, 1)), error => error.code === "REPLICATE_WEBHOOK_REPLAY_REJECTED");
  assert.throws(() => adapter.verifyWebhook({ ...valid, webhookSignature: "v2,invalid" }), error => error.code === "REPLICATE_WEBHOOK_SIGNATURE_INVALID");
});

test("Replicate oversized submission responses require reconciliation and are never retried", async () => {
  let calls = 0;
  const adapter = createReplicateAdapter({
    ...base,
    fetchImpl: async () => {
      calls++;
      return { ok: true, status: 200, text: async () => "x".repeat(1024 * 1024 + 1) };
    }
  });
  await assert.rejects(adapter.createPrediction({ model, input: { prompt: "test" } }), error => error.code === "REPLICATE_SUBMISSION_AMBIGUOUS");
  assert.equal(calls, 1);
});

test("Replicate adapter accepts the existing REPLICATE_API_KEY server environment name", async () => {
  const previousToken = process.env.REPLICATE_API_TOKEN;
  const previousKey = process.env.REPLICATE_API_KEY;
  delete process.env.REPLICATE_API_TOKEN;
  process.env.REPLICATE_API_KEY = "replicate-existing-server-key";
  let authorization;
  try {
    const adapter = createReplicateAdapter({
      allowedModels: base.allowedModels,
      fetchImpl: async (_url, options) => {
        authorization = options.headers.authorization;
        return response(prediction());
      }
    });
    const result = await adapter.createPrediction({ model, input: { prompt: "A cinematic dawn" } });
    assert.equal(result.status, "starting");
    assert.equal(authorization, "Bearer replicate-existing-server-key");
  } finally {
    if (previousToken === undefined) delete process.env.REPLICATE_API_TOKEN;
    else process.env.REPLICATE_API_TOKEN = previousToken;
    if (previousKey === undefined) delete process.env.REPLICATE_API_KEY;
    else process.env.REPLICATE_API_KEY = previousKey;
  }
});
