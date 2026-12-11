import test from "node:test";
import assert from "node:assert/strict";
import { discoverRunwayImageModelCatalog, listRunwayImageModels } from "../runway-image-pricing.mjs";

const options = { apiKey: "runway-test-key", enabled: true, allowRemote: true, timeoutMs: 5000 };
const jsonResponse = (payload, status = 200) => new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });

test("Runway image model metadata never claims an unimplemented adapter is executable", () => {\n  const models = listRunwayImageModels();\n  assert.ok(models.length > 0);\n  assert.ok(models.every(model => model.executable === false && model.executionAdapter === null));\n});\n\ntest("Runway image catalog requires both explicit server-side opt-ins before network access", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return jsonResponse({}); };
  await assert.rejects(() => discoverRunwayImageModelCatalog({ ...options, enabled: false, fetchImpl }), error => error.code === "RUNWAY_IMAGE_CATALOG_DISABLED");
  await assert.rejects(() => discoverRunwayImageModelCatalog({ ...options, allowRemote: false, fetchImpl }), error => error.code === "RUNWAY_IMAGE_CATALOG_DISABLED");
  assert.equal(calls, 0);
});

test("Runway image catalog validates endpoint allowlist and server API key", async () => {
  await assert.rejects(() => discoverRunwayImageModelCatalog({ ...options, endpoint: "/v1/text_to_video" }), error => error.code === "RUNWAY_IMAGE_CATALOG_INVALID_INPUT");
  await assert.rejects(() => discoverRunwayImageModelCatalog({ ...options, apiKey: "" }), error => error.code === "RUNWAY_IMAGE_CATALOG_NOT_CONFIGURED");
});

test("Runway image catalog binds workspace admission, price and schema without overclaiming adapter support", async () => {
  let requested;
  const payload = {
    schemaVersion: 1,
    models: [{ id: "nano-banana-3", name: "Nano Banana 3", medium: "image", entries: [
      { path: "/v1/text_to_image", requestName: "nano_banana_3", state: "available", price: { unit: "credits_per_image", credits: 4 }, inputSchema: { type: "object", properties: { promptText: { type: "string" } } } },
      { path: "/v1/text_to_image", requestName: "gpt_image_2_6_flare", state: "available", price: { unit: "credits_per_image", credits: 5 }, inputSchema: { type: "object" } },
      { path: "/v1/text_to_image", requestName: "restricted_image_model", state: "gated", reason: "Workspace policy", reasonCode: "WORKSPACE_POLICY" },
      { path: "/v1/text_to_video", requestName: "unrelated_video", state: "available" }
    ] }],
    ungroupedEntries: [{ path: "/v1/text_to_image", requestName: "preview_model", state: "available" }]
  };
  const result = await discoverRunwayImageModelCatalog({ ...options, fetchImpl: async (url, init) => { requested = { url: String(url), init }; return jsonResponse(payload); } });
  assert.match(requested.url, /model_catalog/);
  assert.match(requested.url, /endpoint=%2Fv1%2Ftext_to_image/);
  assert.equal(requested.init.headers.authorization, "Bearer runway-test-key");
  assert.equal(requested.init.headers["X-Runway-Version"], "2024-11-06");
  assert.equal(result.availableCount, 3);
  assert.equal(result.gatedCount, 1);
  assert.equal(result.executableCount, 0);
  const nano = result.entries.find(entry => entry.requestName === "nano_banana_3");
  assert.equal(nano.readiness, "catalog_available_adapter_pending");
  assert.equal(nano.executable, false);
  assert.equal(nano.price.credits, 4);
  assert.equal(nano.inputSchema.properties.promptText.type, "string");
  const gpt = result.entries.find(entry => entry.requestName === "gpt_image_2_6_flare");
  assert.equal(gpt.executable, false);\n  assert.equal(gpt.readiness, "catalog_available_adapter_pending");
  const gated = result.entries.find(entry => entry.requestName === "restricted_image_model");
  assert.equal(gated.readiness, "provider_gated");
  assert.equal(gated.reasonCode, "WORKSPACE_POLICY");
  assert.equal(result.entries.some(entry => entry.requestName === "unrelated_video"), false);
});

test("Runway image catalog rejects transport and malformed provider responses safely", async () => {
  for (const [status, code] of [[401, "RUNWAY_IMAGE_CATALOG_ACCESS_DENIED"], [403, "RUNWAY_IMAGE_CATALOG_ACCESS_DENIED"], [429, "RUNWAY_IMAGE_CATALOG_RATE_LIMITED"], [503, "RUNWAY_IMAGE_CATALOG_SERVER_ERROR"]]) {
    await assert.rejects(() => discoverRunwayImageModelCatalog({ ...options, fetchImpl: async () => jsonResponse({ error: "no" }, status) }), error => error.code === code);
  }
  await assert.rejects(() => discoverRunwayImageModelCatalog({ ...options, fetchImpl: async () => new Response("not-json") }), error => error.code === "RUNWAY_IMAGE_CATALOG_INVALID_RESPONSE");
  await assert.rejects(() => discoverRunwayImageModelCatalog({ ...options, fetchImpl: async () => jsonResponse({ schemaVersion: 2, models: [] }) }), error => error.code === "RUNWAY_IMAGE_CATALOG_INVALID_RESPONSE");
});

test("Runway image catalog rejects malformed entries rather than exposing guessed availability", async () => {
  const payload = { schemaVersion: 1, models: [{ id: "bad", entries: [{ path: "/v1/text_to_image", requestName: "nano_banana_3", state: "unknown" }] }] };
  await assert.rejects(() => discoverRunwayImageModelCatalog({ ...options, fetchImpl: async () => jsonResponse(payload) }), error => error.code === "RUNWAY_IMAGE_CATALOG_INVALID_RESPONSE");
});