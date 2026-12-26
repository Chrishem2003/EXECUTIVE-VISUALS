import test from "node:test";
import assert from "node:assert/strict";
import { buildCampaignDeliveryPack } from "../../src/core/campaign-delivery-pack.mjs";
import { buildCampaignLaunchReadiness } from "../../src/core/campaign-launch-readiness.mjs";

const pack = (overrides = {}) => buildCampaignDeliveryPack({
  campaign: {
    product: "Northstar Bottle", audience: "Commuters", promise: "Carry water with less hassle",
    proof: "Approved 750 ml product specification", callToAction: "Explore the bottle"
  },
  brandKit: { name: "Northstar", legalFooter: "Terms apply" },
  templates: [
    { name: "Instagram Reel", channel: "Instagram", aspectRatio: "9:16", width: 1080, height: 1920, maxDurationSeconds: 30 },
    { name: "YouTube Short", channel: "YouTube", aspectRatio: "9:16", width: 1080, height: 1920, maxDurationSeconds: 30 }
  ],
  now: () => "2026-12-05T10:00:00.000Z",
  ...overrides
});

test("summarizes deliverables, copy, tracking, rights and human approval without publishing", () => {
  const value = pack();
  const result = buildCampaignLaunchReadiness({
    pack: value,
    trackingLinks: value.outputs.map(item => ({
      channel: item.template.channel, template: item.template.name,
      url: "https://brand.example/" + item.template.channel.toLowerCase()
    }))
  });
  assert.equal(result.status, "ready_for_human_review");
  assert.equal(result.canProceedToHumanReview, true);
  assert.equal(result.canPublish, false);
  assert.equal(result.completeCount, 2);
  assert.equal(result.gates.find(item => item.id === "tracking").status, "complete");
  assert.equal(result.gates.find(item => item.id === "approval").status, "review_required");
});

test("blocks human review when campaign copy has missing evidence or a prohibited term", () => {
  const value = pack({ campaign: {
    product: "Northstar Bottle", audience: "Commuters", promise: "The best bottle",
    proof: "", callToAction: "Explore the bottle"
  }, brandKit: { prohibitedTerms: ["best"] } });
  const result = buildCampaignLaunchReadiness({ pack: value });
  assert.equal(result.status, "blocked");
  assert.equal(result.canProceedToHumanReview, false);
  assert.ok(result.gates.some(item => item.id === "copy" && item.status === "blocked"));
  assert.equal(result.canPublish, false);
});

test("reports incomplete tracking as a follow-up rather than inventing analytics", () => {
  const value = pack();
  const result = buildCampaignLaunchReadiness({
    pack: value,
    trackingLinks: [{ channel: "Instagram", template: "Instagram Reel", url: "http://brand.example" }]
  });
  assert.equal(result.gates.find(item => item.id === "tracking").status, "review_required");
  assert.equal(result.canProceedToHumanReview, true);
  assert.equal(result.canPublish, false);
});


test("withholds tracking completion when one deliverable has conflicting destinations", () => {
  const value = pack();
  const [first] = value.outputs;
  const result = buildCampaignLaunchReadiness({
    pack: value,
    trackingLinks: [
      { channel: first.template.channel, template: first.template.name, url: "https://brand.example/a" },
      { channel: first.template.channel, template: first.template.name, url: "https://brand.example/b" },
      { channel: "YouTube", template: "YouTube Short", url: "https://brand.example/youtube" }
    ]
  });
  const gate = result.gates.find(item => item.id === "tracking");
  assert.equal(gate.status, "review_required");
  assert.equal(gate.detail.includes("1 deliverable(s) have conflicting links"), true);
  assert.equal(result.canPublish, false);
});

test("rejects local hosts and IP-literal destinations as tracking coverage", () => {
  const value = pack();
  const result = buildCampaignLaunchReadiness({
    pack: value,
    trackingLinks: [
      { channel: "Instagram", template: "Instagram Reel", url: "https://localhost/reel" },
      { channel: "YouTube", template: "YouTube Short", url: "https://192.168.1.10/short" }
    ]
  });
  const gate = result.gates.find(item => item.id === "tracking");
  assert.equal(gate.status, "review_required");
  assert.equal(gate.detail.includes("2 supplied link(s) are invalid or local-only"), true);
});

test("bounds tracking-link input before evaluating the launch checklist", () => {
  assert.throws(
    () => buildCampaignLaunchReadiness({ pack: pack(), trackingLinks: new Array(201).fill(null) }),
    /at most 200/
  );
});

test("rejects malformed packs and tracking collections", () => {
  assert.throws(() => buildCampaignLaunchReadiness({ pack: null }), /valid campaign delivery pack/i);
  assert.throws(() => buildCampaignLaunchReadiness({ pack: pack(), trackingLinks: {} }), /tracking links must be an array/i);
});

test("does not count duplicated or non-HTTPS links as coverage", () => {
  const value = pack();
  const [first] = value.outputs;
  const result = buildCampaignLaunchReadiness({
    pack: value,
    trackingLinks: [
      { channel: first.template.channel, template: first.template.name, url: "https://brand.example/a" },
      { channel: first.template.channel, template: first.template.name, url: "https://brand.example/a" },
      { channel: "YouTube", template: "YouTube Short", url: "javascript:alert(1)" }
    ]
  });
  assert.equal(result.gates.find(item => item.id === "tracking").status, "review_required");
  assert.equal(result.gates.find(item => item.id === "tracking").detail.includes("1 of 2"), true);
});
