import test from "node:test";
import assert from "node:assert/strict";
import { quoteRunwayAleph2, createRunwayAleph2PreflightQuote } from "../runway-aleph2-pricing.mjs";

test("quotes the published Aleph 2.0 base rate and 56-credit minimum", () => {
  assert.deepEqual(quoteRunwayAleph2({ durationSeconds: 2 }), {
    model: "aleph2", outputFormat: "mp4", billableSeconds: 2,
    baseCredits: 56, surchargeCredits: 0, credits: 56,
    currency: "USD", amountMicros: 560000
  });
  const quote = quoteRunwayAleph2({ durationSeconds: 8 });
  assert.equal(quote.credits, 224);
  assert.equal(quote.amountMicros, 2240000);
});

test("adds the documented ProRes, PNG-sequence and 10-bit SDR surcharges", () => {
  assert.equal(quoteRunwayAleph2({ durationSeconds: 8, outputFormat: "prores" }).credits, 264);
  assert.equal(quoteRunwayAleph2({ durationSeconds: 8, outputFormat: "png_sequence" }).credits, 264);
  assert.equal(quoteRunwayAleph2({ durationSeconds: 8, outputFormat: "sdr_rec709_10bit" }).credits, 384);
  for (const outputFormat of ["hdr10","hlg","hdr_pq_12bit_master","hdr_prores","hdr_png_sequence","hdr_exr_sequence","hdr_exr_acescg_sequence_1_3","hdr_exr_acescg_sequence_2_0"]) {
    assert.equal(quoteRunwayAleph2({ durationSeconds: 8, outputFormat }).credits, 384, outputFormat);
  }
  assert.equal(quoteRunwayAleph2({
    durationSeconds: 8, outputFormat: "sdr_rec709_10bit", width: 3840, height: 2160
  }).credits, 544);
  assert.equal(quoteRunwayAleph2({
    durationSeconds: 8, outputFormat: "hdr_prores", width: 3840, height: 2160
  }).credits, 544);
});

test("rounds fractional source duration up and keeps surcharges additive to the base minimum", () => {
  const quote = quoteRunwayAleph2({ durationSeconds: 2.01, outputFormat: "prores" });
  assert.equal(quote.billableSeconds, 3);
  assert.equal(quote.baseCredits, 84);
  assert.equal(quote.surchargeCredits, 15);
  assert.equal(quote.credits, 99);
});

test("rejects unsupported output formats, unsafe dimensions and out-of-range durations", () => {
  for (const input of [
    { durationSeconds: 1.99 },
    { durationSeconds: 30.01 },
    { durationSeconds: 5, outputFormat: "exr" },
    { durationSeconds: 5, width: 1920 },
    { durationSeconds: 5, width: 0, height: 1080 }
  ]) assert.throws(() => quoteRunwayAleph2(input));
});

test("creates an expiring, request-hash-bound non-billable preflight receipt", () => {
  const quote = createRunwayAleph2PreflightQuote({
    requestHash: "a".repeat(64), durationSeconds: 8, outputFormat: "prores",
    now: () => new Date("2026-12-01T12:00:00.000Z")
  });
  assert.equal(quote.verified, true);
  assert.equal(quote.adapterId, "runway:aleph2");
  assert.equal(quote.model, "aleph2");
  assert.equal(quote.estimatedCostMicros, 2640000);
  assert.equal(quote.currency, "USD");
  assert.equal(quote.requestHash, "a".repeat(64));
  assert.equal(quote.expiresAt, "2026-12-01T12:05:00.000Z");
  assert.match(quote.evidenceId, /^runway-public-pricing-2026-12-01:prores:8s$/);
  assert.throws(() => createRunwayAleph2PreflightQuote({ requestHash: "bad", durationSeconds: 8 }));
});
