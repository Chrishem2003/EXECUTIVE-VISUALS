import test from "node:test";
import assert from "node:assert/strict";
import { estimateRunwayVideoCredits } from "../runway-video-pricing.mjs";

const currentDate = "2026-12-14";

test("pins current Seedance 2.5 published prices at 1080p and 4K", () => {
  const hd = estimateRunwayVideoCredits({
    model: "seedance2_5", durationSeconds: 5, resolution: "1080p", pricingDate: currentDate
  });
  const uhd = estimateRunwayVideoCredits({
    model: "seedance2_5", durationSeconds: 5, resolution: "4k", pricingDate: currentDate
  });

  assert.equal(hd.source, "https://dev.runway.com/pricing");
  assert.equal(hd.estimatedCredits, 340);
  assert.equal(hd.estimatedUsd, 3.4);
  assert.equal(uhd.estimatedCredits, 550);
  assert.equal(uhd.estimatedUsd, 5.5);
  assert.equal(hd.billable, false);
  assert.equal(hd.settlementEligible, false);
});

test("includes Seedance 2.5 video-reference cost before customer markup", () => {
  const quote = estimateRunwayVideoCredits({
    model: "seedance2_5", durationSeconds: 5, resolution: "1080p",
    inputVideoSeconds: 5, pricingDate: currentDate
  });

  assert.equal(quote.estimatedCredits, 510);
  assert.equal(quote.estimatedUsd, 5.1);
  assert.match(quote.formula, /5s input/);
  assert.equal(quote.billable, false);
});

test("uses Kling 4 list price after the November 30 promotion expiry", () => {
  const current = estimateRunwayVideoCredits({
    model: "kling_4", durationSeconds: 5, resolution: "1080p", pricingDate: currentDate
  });
  const lastPromotionDay = estimateRunwayVideoCredits({
    model: "kling_4", durationSeconds: 5, resolution: "1080p", pricingDate: "2026-11-30"
  });

  assert.equal(current.estimatedCredits, 118);
  assert.equal(current.estimatedUsd, 1.18);
  assert.equal(current.discount, null);
  assert.equal(lastPromotionDay.estimatedCredits, 95);
  assert.equal(lastPromotionDay.discount, "20% promotion through 2026-11-30 UTC");
});

test("keeps estimates explicitly non-billable until actual provider settlement", () => {
  for (const options of [
    { model: "seedance2_5", durationSeconds: 5, resolution: "720p" },
    { model: "kling_4", durationSeconds: 5, resolution: "720p" }
  ]) {
    const estimate = estimateRunwayVideoCredits({ ...options, pricingDate: currentDate });
    assert.equal(estimate.evidenceType, "published_price_estimate");
    assert.equal(estimate.billable, false);
    assert.equal(estimate.settlementEligible, false);
  }
});
