import test from "node:test";
import assert from "node:assert/strict";
import { estimateRunwayNanoBanana3Credits, listRunwayNanoBanana3PricingModels } from "../runway-image-pricing.mjs";

test("Nano Banana 3 catalog separates verified pricing from executable adapter readiness", () => {
  const models = listRunwayNanoBanana3PricingModels();
  assert.deepEqual(models.map(model => model.id), ["nano_banana_3", "nano_banana_3_layers", "nano_banana_3_upscale"]);
  assert.ok(models.every(model => model.executable === false && model.availability === "pricing_verified_adapter_pending"));
  assert.equal(models[0].maxReferenceImages, 14);
  assert.equal(models[0].maxOutputCount, 4);
});

test("Nano Banana 3 estimates published per-image tiers and output-count multiplication", () => {
  for (const [resolution, credits] of [["1K", 4], ["2K", 6], ["4K", 12], ["8K", 35]]) {
    const estimate = estimateRunwayNanoBanana3Credits({ resolution, outputCount: 2 });
    assert.equal(estimate.estimatedCredits, credits * 2);
    assert.equal(estimate.estimatedUsd, Math.round(credits * 2 * 0.01 * 10000) / 10000);
    assert.equal(estimate.billable, false);
    assert.equal(estimate.settlementEligible, false);
  }
});

test("Nano Banana 3 validates reference count, output count and pixel ratio", () => {
  assert.equal(estimateRunwayNanoBanana3Credits({ referenceImageCount: 14, outputCount: 4 }).estimatedCredits, 16);
  assert.throws(() => estimateRunwayNanoBanana3Credits({ referenceImageCount: 15 }), error => error.code === "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
  assert.throws(() => estimateRunwayNanoBanana3Credits({ outputCount: 5 }), error => error.code === "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
  assert.throws(() => estimateRunwayNanoBanana3Credits({ ratio: "16:9" }), error => error.code === "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
  assert.equal(estimateRunwayNanoBanana3Credits({ ratio: "1344:756", resolution: "1K" }).estimatedCredits, 4);
});

test("Nano Banana 3 mask edits reserve the fixed 1K price and require a mask plus one source", () => {
  const estimate = estimateRunwayNanoBanana3Credits({ operation: "mask-edit", resolution: "1K", referenceImageCount: 1, hasMask: true });
  assert.equal(estimate.estimatedCredits, 4);
  assert.throws(() => estimateRunwayNanoBanana3Credits({ operation: "mask-edit", referenceImageCount: 1 }), error => error.code === "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
  assert.throws(() => estimateRunwayNanoBanana3Credits({ operation: "mask-edit", resolution: "2K", referenceImageCount: 1, hasMask: true }), error => error.code === "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
});

test("Nano Banana 3 SVG design and layer decomposition use fixed published prices", () => {
  assert.equal(estimateRunwayNanoBanana3Credits({ operation: "svg-design", resolution: "1K", outputFormat: "svg" }).estimatedCredits, 24);
  assert.equal(estimateRunwayNanoBanana3Credits({ operation: "svg-design", resolution: "2K", outputFormat: "svg" }).estimatedCredits, 24);
  assert.equal(estimateRunwayNanoBanana3Credits({ model: "nano_banana_3_layers", operation: "layers", referenceImageCount: 1 }).estimatedCredits, 24);
  assert.throws(() => estimateRunwayNanoBanana3Credits({ operation: "svg-design", resolution: "4K", outputFormat: "svg" }), error => error.code === "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
  assert.throws(() => estimateRunwayNanoBanana3Credits({ model: "nano_banana_3_layers", operation: "layers" }), error => error.code === "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
});

test("Nano Banana 3 upscaling requires a strictly larger output tier", () => {
  assert.equal(estimateRunwayNanoBanana3Credits({ model: "nano_banana_3_upscale", operation: "upscale", inputResolution: "1K", resolution: "2K", referenceImageCount: 1 }).estimatedCredits, 6);
  assert.equal(estimateRunwayNanoBanana3Credits({ model: "nano_banana_3_upscale", operation: "upscale", inputResolution: "2K", resolution: "4K", referenceImageCount: 1 }).estimatedCredits, 12);
  assert.equal(estimateRunwayNanoBanana3Credits({ model: "nano_banana_3_upscale", operation: "upscale", inputResolution: "4K", resolution: "8K", referenceImageCount: 1 }).estimatedCredits, 35);
  assert.throws(() => estimateRunwayNanoBanana3Credits({ model: "nano_banana_3_upscale", operation: "upscale", inputResolution: "4K", resolution: "2K", referenceImageCount: 1 }), error => error.code === "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
});

test("Nano Banana 3 pricing rejects unknown models, operations and malformed pricing dates", () => {
  assert.throws(() => estimateRunwayNanoBanana3Credits({ model: "nano_banana_4" }), error => error.code === "RUNWAY_IMAGE_PRICE_UNSUPPORTED_MODEL");
  assert.throws(() => estimateRunwayNanoBanana3Credits({ operation: "video" }), error => error.code === "RUNWAY_IMAGE_PRICE_UNSUPPORTED_OPTION");
  assert.throws(() => estimateRunwayNanoBanana3Credits({ pricingDate: "2026-02-30" }), error => error.code === "RUNWAY_IMAGE_PRICE_INPUT_REQUIRED");
});