import test from "node:test";
import assert from "node:assert/strict";
import { addClip, addTrack, createTimeline, rational } from "./timeline.ts";
import { compileCampaignFormatVariants } from "./campaign-format-compiler.ts";
import { assessCampaignDeliveryPreflight } from "./campaign-delivery-preflight.ts";
import { saveCampaignBrandKit } from "./campaign-brand-guardrails.ts";
import { compileCampaignVariantPlan, markCampaignVariantPlanReviewed } from "./campaign-variant-planner.ts";

function source() {
  let timeline = createTimeline("project-a", "timeline-master", "Campaign", { numerator: 24, denominator: 1 });
  timeline = addTrack(timeline, { id: "video", name: "Video", kind: "video", enabled: true, locked: false, clips: [] });
  timeline = addClip(timeline, "video", {
    id: "clip-opening", assetId: "asset-product", name: "Product reveal",
    sourceRange: { start: rational(0, 24), duration: rational(48, 24) },
    timelineStart: rational(0, 24), duration: rational(48, 24), enabled: true
  });
  return timeline;
}

function variant() {
  return compileCampaignFormatVariants({
    sourceTimeline: source(), formats: ["vertical_9_16"],
    idFactory: () => "vertical-variant"
  }).variants[0].timeline;
}

test("campaign preflight passes structure but requires human framing approval before render", () => {
  const report = assessCampaignDeliveryPreflight(variant());
  assert.equal(report.passed, true);
  assert.equal(report.canApprove, true);
  assert.equal(report.canRender, false);
  assert.equal(report.videoClipCount, 1);
  assert.ok(report.findings.some(item => item.code === "editorial_review_pending"));
  assert.ok(report.findings.some(item => item.code === "audio_not_reviewed"));
});

test("approved campaign format becomes render-eligible only after structural checks pass", () => {
  const timeline = variant();
  timeline.metadata = {
    ...timeline.metadata,
    campaignDelivery: {
      ...(timeline.metadata?.campaignDelivery as object),
      review: { required: true, status: "approved", approvedAt: "2026-11-28T12:00:00.000Z" }
    }
  };
  const report = assessCampaignDeliveryPreflight(timeline);
  assert.equal(report.passed, true);
  assert.equal(report.canApprove, false);
  assert.equal(report.canRender, true);
});

test("preflight blocks missing video sources and canvas mismatches", () => {
  const timeline = variant();
  timeline.tracks[0].clips[0].assetId = "";
  timeline.width = 720;
  const report = assessCampaignDeliveryPreflight(timeline);
  assert.equal(report.passed, false);
  assert.equal(report.canApprove, false);
  assert.equal(report.canRender, false);
  assert.ok(report.findings.some(item => item.code === "canvas_mismatch"));
  assert.ok(report.findings.some(item => item.code === "video_source_missing"));
});

test("campaign delivery preflight surfaces brand disclosure and claim review obligations", () => {
  const timeline = variant();
  timeline.metadata = saveCampaignBrandKit(timeline.metadata ?? {}, {
    brandName: "Northstar", primaryColor: "#123abc", accentColor: "#f0a020",
    typography: "Inter", voice: "Clear and confident", logoAssetId: "logo-asset",
    requiredDisclosures: ["Terms apply"], prohibitedClaims: ["Guaranteed results"],
    approvedClaims: [{ claim: "Made with recycled materials", evidence: "Supplier certification" }]
  }, "2026-12-04T10:00:00.000Z");
  const report = assessCampaignDeliveryPreflight(timeline);
  assert.ok(report.findings.some(item => item.code === "brand_disclosures_require_review"));
  assert.ok(report.findings.some(item => item.code === "brand_prohibited_claims_require_review"));
  assert.equal(report.passed, true, "brand review warnings should not be mislabeled as structural errors");
});

test("campaign delivery preflight warns until channel drafts receive explicit human review", () => {
  const timeline = variant();
  const plan = compileCampaignVariantPlan({
    campaignName: "Spring launch", product: "Northstar Bottle", audience: "commuters",
    objective: "consideration", keyBenefit: "keep drinks cold", offer: "",
    callToAction: "Explore", approvedClaim: "", evidenceNote: "", channels: ["instagram_reels"]
  }, { createdAt: "2026-12-04T10:00:00.000Z" });
  timeline.metadata = { ...(timeline.metadata ?? {}), campaignVariantPlan: plan, campaignVariantReview: { status: "needs_review" } };
  const pending = assessCampaignDeliveryPreflight(timeline);
  assert.ok(pending.findings.some(item => item.code === "campaign_variants_review_pending"));
  timeline.metadata = markCampaignVariantPlanReviewed(timeline.metadata, "2026-12-04T11:00:00.000Z");
  const reviewed = assessCampaignDeliveryPreflight(timeline);
  assert.equal(reviewed.findings.some(item => item.code === "campaign_variants_review_pending"), false);
});
