import test from "node:test";
import assert from "node:assert/strict";
import { resolveFalModelPricing } from "../fal-model-pricing.mjs";

const model = "fal-ai/veo/v3.1";
const payload = { prices: [{ endpoint_id: model, unit_price: 0.12, unit: "second", currency: "USD" }] };
const response = (body, status = 200) => new Response(JSON.stringify(body), { status });

test("resolves one exact current FAL price and sends the server credential only to the official API", async () => {
  let request;
  const result = await resolveFalModelPricing({
    model, apiKey: "server-only-key", now: () => new Date("2026-11-30T09:00:00.000Z"),
    fetchImpl: async (url, options) => { request = { url: new URL(url), options }; return response(payload); }
  });
  assert.deepEqual(result, {
    provider: "fal", model, unitPrice: 0.12, unit: "second", currency: "USD",
    source: "fal-platform-model-pricing", fetchedAt: "2026-11-30T09:00:00.000Z",
    informationalOnly: true, actualCostRequiresBillingEvent: true
  });
  assert.equal(request.url.origin, "https://api.fal.ai");
  assert.equal(request.url.pathname, "/v1/models/pricing");
  assert.equal(request.url.searchParams.get("endpoint_id"), model);
  assert.equal(request.options.headers.authorization, "Key server-only-key");
  assert.equal(JSON.stringify(result).includes("server-only-key"), false);
});

test("rejects malformed, ambiguous and missing pricing evidence", async () => {
  await assert.rejects(() => resolveFalModelPricing({ model: "../other/model", apiKey: "x", fetchImpl: async () => response(payload) }), e => e.code === "FAL_PRICING_INPUT_INVALID");
  await assert.rejects(() => resolveFalModelPricing({ model, apiKey: "x", fetchImpl: async () => response({ prices: [] }) }), e => e.code === "FAL_PRICING_NOT_FOUND");
  await assert.rejects(() => resolveFalModelPricing({ model, apiKey: "x", fetchImpl: async () => response({ prices: [payload.prices[0], payload.prices[0]] }) }), e => e.code === "FAL_PRICING_AMBIGUOUS");
  await assert.rejects(() => resolveFalModelPricing({ model, apiKey: "x", fetchImpl: async () => response({ prices: [{ ...payload.prices[0], unit_price: "0.12" }] }) }), e => e.code === "FAL_PRICING_INVALID_RESPONSE");
});

test("bounds provider pricing response bodies before JSON parsing", async () => {
  const oversized = new Response(" ".repeat(256 * 1024 + 1), { status: 200 });
  await assert.rejects(
    () => resolveFalModelPricing({ model, apiKey: "x", fetchImpl: async () => oversized }),
    error => error.code === "FAL_PRICING_INVALID_RESPONSE"
  );
});

test("fails closed for missing credentials and provider errors", async () => {
  await assert.rejects(() => resolveFalModelPricing({ model, apiKey: "", fetchImpl: async () => response(payload) }), e => e.code === "FAL_PRICING_CONFIG_INVALID");
  await assert.rejects(() => resolveFalModelPricing({ model, apiKey: "x", fetchImpl: async () => response({}, 403) }), e => e.code === "FAL_PRICING_ACCESS_DENIED");
  await assert.rejects(() => resolveFalModelPricing({ model, apiKey: "x", fetchImpl: async () => response({}, 429) }), e => e.code === "FAL_PRICING_RATE_LIMITED");
  await assert.rejects(() => resolveFalModelPricing({ model, apiKey: "x", fetchImpl: async () => { throw new Error("offline"); } }), e => e.code === "FAL_PRICING_UNAVAILABLE");
});
