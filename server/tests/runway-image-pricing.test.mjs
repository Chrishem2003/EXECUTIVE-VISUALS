import test from "node:test";
import assert from "node:assert/strict";
import { estimateRunwayNanoBanana3Credits, listRunwayNanoBanana3PricingModels } from "../runway-image-pricing.mjs";

test("Nano Banana 3 catalog separates published pricing from executable adapter readiness", () => {
  const models = listRunwayNanoBanana3PricingModels();
  assert.deepEqual(models.map(model => model.id), ["nano_banana_3"]);
  assert.equal(models[0].executable, false);
  assert.equal(models[0].availability, "pricing_verified_adapter_pending");
  assert.equal(models[0].maxReferenceImages, 14);
  assert.equal(models[0].maxOutputCount, 4);
  assert.deepEqual(models[0].thinkingLevels, ["minimal", "medium", "high"]);
});

test("Nano Banana 3 estimates published resolution tiers and output-count multiplication", () => {
  for (const [resolution, credits] of [["1K", 4], ["2K", 6], ["4K", 12], ["8K", 35]]) {
    const estimate = estimateRunwayNanoBanana3Credits({ resolution, outputCount: 2 });
    assert.equal(estimate.estimatedCredits, credits * 2);
    assert.equal(estimate.estimatedUsd, Math.round(credits * 2 * 0.01 * 10000) / 10000);
    assert.equal(estimate.billable, false);
    assert.equal(estimate.settlementEligible, false);
  }
});

test("Nano Banana 3 references do not add a published per-image surcharge", () => {
  const estimate = estimateRunwayNanoBanana3Credits({ resolution: "1K", referenceImageCount: 14, outputCount: 4 });
  assert.equal(estimate.estimatedCredits, 16);
  assert.equal(estimate.operation, "reference_edit_or_composition");
});

test("Nano Banana 3 validates references, output count, thinking level and exact pixel ratio", () => {
  assert.equal(estimateRunwayNanoBanana3Credits({ ratio: "1344:756", resolution: "1K" }).estimatedCredits, 4);
  assert.equal(estimateRunwayNanoBanana3Credits({ thinkingLevel: "minimal" }).estimatedCredits, 4);
  assert.throws(() => estimateRunwayNanoBanana3Credits({ referenceImageCount: 15 }), error => error.code === "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
  assert.throws(() => estimateRunwayNanoBanana3Credits({ outputCount: 5 }), error => error.code === "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
  assert.throws(() => estimateRunwayNanoBanana3Credits({ ratio: "16:9" }), error => error.code === "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
  assert.throws(() => estimateRunwayNanoBanana3Credits({ ratio: "9000:9000" }), error => error.code === "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
  assert.throws(() => estimateRunwayNanoBanana3Credits({ thinkingLevel: "xhigh" }), error => error.code === "RUNWAY_IMAGE_PRICE_INVALID_INPUT");
});

test("Nano Banana 3 rejects unverified specialized operations and unsupported models", () => {
  assert.throws(() => estimateRunwayNanoBanana3Credits({ model: "nano_banana_3_layers" }), error => error.code === "RUNWAY_IMAGE_PRICE_UNSUPPORTED_MODEL");
  assert.throws(() => estimateRunwayNanoBanana3Credits({ operation: "svg-design" }), error => error.code === "RUNWAY_IMAGE_PRICE_UNSUPPORTED_OPTION");
  assert.throws(() => estimateRunwayNanoBanana3Credits({ operation: "upscale" }), error => error.code === "RUNWAY_IMAGE_PRICE_UNSUPPORTED_OPTION");
  assert.throws(() => estimateRunwayNanoBanana3Credits({ pricingDate: "2026-02-30" }), error => error.code === "RUNWAY_IMAGE_PRICE_INPUT_REQUIRED");
});
