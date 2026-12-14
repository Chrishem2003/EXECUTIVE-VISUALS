import { createHmac, timingSafeEqual } from "node:crypto";

const API = "https://api.replicate.com/v1";
const MODEL = /^[a-z0-9][a-z0-9_-]{0,62}\/[a-z0-9][a-z0-9_-]{0,62}$/i;
const VERSION = /^[a-f0-9]{64}$/i;
const PREDICTION_ID = /^[a-z0-9_-]{8,80}$/i;
const TERMINAL = new Set(["succeeded", "failed", "canceled"]);
const fail = (message, code, status = 400, extra = {}) => Object.assign(new Error(message), { code, status, ...extra });
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

function safePrediction(value, expectedVersion) {
  if (!isObject(value) || typeof value.id !== "string" || !PREDICTION_ID.test(value.id) ||
      !["starting", "processing", "succeeded", "failed", "canceled"].includes(value.status)) {
    throw fail("Replicate returned an invalid prediction receipt.", "REPLICATE_INVALID_RESPONSE", 502);
  }
  if (expectedVersion && value.version && value.version !== expectedVersion) {
    throw fail("Replicate returned a prediction for an unexpected model version.", "REPLICATE_VERSION_MISMATCH", 502);
  }
  return Object.freeze({
    id: value.id,
    status: value.status,
    version: value.version || expectedVersion || null,
    output: value.output ?? null,
    error: typeof value.error === "string" ? value.error.slice(0, 1000) : null,
    metrics: isObject(value.metrics) ? value.metrics : null,
    createdAt: value.created_at || null,
    completedAt: value.completed_at || null
  });
}

/**
 * Replicate adapter with server-owned model/version allowlisting.
 * It deliberately does not retry prediction creation: a transport timeout can
 * occur after Replicate accepted the billable request.
 */
export function createReplicateAdapter({
  token = process.env.REPLICATE_API_TOKEN || process.env.REPLICATE_API_KEY,
  allowedModels = {},
  webhookUrl = "",
  webhookSecret = process.env.REPLICATE_WEBHOOK_SECRET || "",
  fetchImpl = globalThis.fetch,
  timeoutMs = 15000,
  maxWebhookAgeSeconds = 300,
  now = () => Date.now()
} = {}) {
  if (typeof token !== "string" || !token.trim()) throw new Error("Replicate requires a server-side API token.");
  if (typeof fetchImpl !== "function") throw new Error("Replicate requires a fetch implementation.");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000) throw new Error("Replicate timeout must be between 1000 and 120000 milliseconds.");
  if (!Number.isInteger(maxWebhookAgeSeconds) || maxWebhookAgeSeconds < 30 || maxWebhookAgeSeconds > 900) throw new Error("Replicate webhook age tolerance is invalid.");
  if (webhookUrl) {
    let parsed;
    try { parsed = new URL(webhookUrl); } catch { throw new Error("Replicate webhook URL must be a valid HTTPS URL."); }
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new Error("Replicate webhook URL must use HTTPS without credentials, query parameters or fragments.");
    }
  }
  const models = new Map();
  for (const [name, config] of Object.entries(allowedModels)) {
    if (!MODEL.test(name) || !isObject(config) || !VERSION.test(config.version || "")) {
      throw new Error("Replicate allowlist entries require an owner/model name and pinned 64-character version.");
    }
    if (config.validateInput !== undefined && typeof config.validateInput !== "function") {
      throw new Error("Replicate model input validators must be functions.");
    }
    models.set(name, Object.freeze({ version: config.version, validateInput: config.validateInput || (() => true) }));
  }
  if (!models.size) throw new Error("Replicate requires at least one server-owned model/version allowlist entry.");

  async function request(path, { method = "GET", body, cancelAfterSeconds } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = {
        authorization: "Bearer " + token,
        accept: "application/json"
      };
      if (body !== undefined) headers["content-type"] = "application/json";
      if (Number.isInteger(cancelAfterSeconds)) headers["Cancel-After"] = String(cancelAfterSeconds) + "s";
      const response = await fetchImpl(API + path, {
        method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: controller.signal,
        redirect: "error"
      });
      const raw = await response.text();
      if (Buffer.byteLength(raw, "utf8") > 1024 * 1024) {
        if (method === "POST") throw fail("Replicate submission response exceeded 1 MiB; reconcile before retrying.", "REPLICATE_SUBMISSION_AMBIGUOUS", 503);
        throw fail("Replicate response exceeded 1 MiB.", "REPLICATE_INVALID_RESPONSE", 502);
      }
      let data = null;
      if (raw) {
        try { data = JSON.parse(raw); }
        catch { throw fail("Replicate returned invalid JSON.", "REPLICATE_INVALID_RESPONSE", 502); }
      }
      if (!response.ok) {
        const retry = Number(response.headers?.get?.("retry-after"));
        if (method === "POST" && (response.status === 429 || response.status >= 500)) {
          throw fail("Replicate submission outcome requires reconciliation; do not retry automatically.", "REPLICATE_SUBMISSION_AMBIGUOUS", 503,
            Number.isFinite(retry) && retry > 0 ? { retryAfterSeconds: Math.min(900, Math.ceil(retry)) } : {});
        }
        throw fail("Replicate request was rejected (HTTP " + response.status + ").", "REPLICATE_HTTP_ERROR", response.status,
          Number.isFinite(retry) && retry > 0 ? { retryAfterSeconds: Math.min(900, Math.ceil(retry)) } : {});
      }
      return data;
    } catch (error) {
      if (error?.name === "AbortError" || (method === "POST" && !error?.status)) {
        throw fail("Replicate submission outcome is unknown; reconcile before any retry.", "REPLICATE_SUBMISSION_AMBIGUOUS", 503);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  function allowedModel(name) {
    const entry = models.get(name);
    if (!entry) throw fail("The requested Replicate model is not enabled by server policy.", "REPLICATE_MODEL_NOT_ALLOWED", 403);
    return entry;
  }

  return Object.freeze({
    isEnabled() { return true; },
    listAllowedModels() { return [...models.entries()].map(([name, entry]) => ({ name, version: entry.version })); },

    async createPrediction({ model, input, cancelAfterSeconds = 900 } = {}) {
      const entry = allowedModel(model);
      if (!isObject(input) || !Object.keys(input).length || !entry.validateInput(input)) {
        throw fail("Replicate input does not satisfy the model's server-side input contract.", "REPLICATE_INPUT_INVALID");
      }
      if (!Number.isInteger(cancelAfterSeconds) || cancelAfterSeconds < 5 || cancelAfterSeconds > 86400) {
        throw fail("Replicate prediction deadline must be between 5 seconds and 24 hours.", "REPLICATE_DEADLINE_INVALID");
      }
      const body = { version: entry.version, input };
      if (webhookUrl) {
        body.webhook = webhookUrl;
        body.webhook_events_filter = ["completed"];
      }
      const value = await request("/predictions", { method: "POST", body, cancelAfterSeconds });
      return safePrediction(value, entry.version);
    },

    async getPrediction({ model, predictionId } = {}) {
      const entry = allowedModel(model);
      if (typeof predictionId !== "string" || !PREDICTION_ID.test(predictionId)) {
        throw fail("Replicate prediction ID is invalid.", "REPLICATE_PREDICTION_ID_INVALID");
      }
      return safePrediction(await request("/predictions/" + encodeURIComponent(predictionId)), entry.version);
    },

    async cancelPrediction({ model, predictionId } = {}) {
      const entry = allowedModel(model);
      if (typeof predictionId !== "string" || !PREDICTION_ID.test(predictionId)) {
        throw fail("Replicate prediction ID is invalid.", "REPLICATE_PREDICTION_ID_INVALID");
      }
      const value = await request("/predictions/" + encodeURIComponent(predictionId) + "/cancel", { method: "POST" });
      return value ? safePrediction(value, entry.version) : { id: predictionId, status: "cancel_requested" };
    },

    verifyWebhook({ rawBody, webhookId, webhookTimestamp, webhookSignature, secret = webhookSecret } = {}) {
      if (typeof rawBody !== "string" || Buffer.byteLength(rawBody, "utf8") > 1024 * 1024) {
        throw fail("Replicate webhook body is missing or exceeds 1 MiB.", "REPLICATE_WEBHOOK_BODY_INVALID", 413);
      }
      if (!secret || !String(secret).startsWith("whsec_") || typeof webhookId !== "string" ||
          !webhookId || webhookId.length > 200 || typeof webhookTimestamp !== "string" ||
          !/^\d{1,12}$/.test(webhookTimestamp) || typeof webhookSignature !== "string") {
        throw fail("Replicate webhook signature headers are incomplete.", "REPLICATE_WEBHOOK_HEADERS_INVALID", 401);
      }
      const timestamp = Number(webhookTimestamp);
      if (!Number.isSafeInteger(timestamp) || Math.abs(Math.floor(now() / 1000) - timestamp) > maxWebhookAgeSeconds) {
        throw fail("Replicate webhook timestamp is outside the accepted replay window.", "REPLICATE_WEBHOOK_REPLAY_REJECTED", 401);
      }
      let key;
      try { key = Buffer.from(secret.slice(6), "base64"); } catch { key = Buffer.alloc(0); }
      if (!key.length) throw fail("Replicate webhook secret is invalid.", "REPLICATE_WEBHOOK_SECRET_INVALID", 500);
      const signed = webhookId + "." + webhookTimestamp + "." + rawBody;
      const expected = createHmac("sha256", key).update(signed).digest();
      const signatures = webhookSignature.split(/\s+/).filter(Boolean).map(item => item.split(",")).filter(parts => parts.length === 2 && parts[0] === "v1").map(parts => parts[1]);
      const valid = signatures.some(signature => {
        let candidate;
        try { candidate = Buffer.from(signature, "base64"); } catch { return false; }
        return candidate.length === expected.length && timingSafeEqual(candidate, expected);
      });
      if (!valid) throw fail("Replicate webhook signature is invalid.", "REPLICATE_WEBHOOK_SIGNATURE_INVALID", 401);
      let payload;
      try { payload = JSON.parse(rawBody); }
      catch { throw fail("Replicate webhook JSON is invalid.", "REPLICATE_WEBHOOK_JSON_INVALID", 400); }
      if (!isObject(payload) || typeof payload.id !== "string" || !PREDICTION_ID.test(payload.id) ||
          !["starting", "processing", "succeeded", "failed", "canceled"].includes(payload.status)) {
        throw fail("Replicate webhook prediction payload is invalid.", "REPLICATE_WEBHOOK_PAYLOAD_INVALID", 400);
      }
      return Object.freeze({ webhookId, prediction: payload, terminal: TERMINAL.has(payload.status) });
    }
  });
}
