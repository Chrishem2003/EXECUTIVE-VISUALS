import test from "node:test";
import assert from "node:assert/strict";
import { buildCampaignDeliveryPack, formatCampaignDeliveryPackMarkdown } from "../../src/core/campaign-delivery-pack.mjs";
import { auditCampaignCopy } from "../../src/core/campaign-copy-compliance.ts";

const campaign = {
  product: "Solar workshop service",
  audience: "Small business owners comparing repair options",
  promise: "Make maintenance decisions with clearer information",
  proof: "A workshop demonstration can be recorded",
  callToAction: "Book a workshop visit",
  tone: "Educational",
  channels: "TikTok + YouTube"
};
const templates = [
  { id: "vertical", name: "Vertical short-form", channel: "TikTok", aspectRatio: "9:16", width: 1080, height: 1920, maxDurationSeconds: 30, safeArea: { top: 12, right: 8, bottom: 18, left: 8 }, subtitleSafeArea: true, enabled: true },
  { id: "landscape", name: "YouTube landscape", channel: "YouTube", aspectRatio: "16:9", width: 1920, height: 1080, maxDurationSeconds: 60, safeArea: { top: 5, right: 5, bottom: 12, left: 5 }, subtitleSafeArea: false, enabled: true },
  { id: "disabled", name: "Disabled template", channel: "Archive", aspectRatio: "1:1", width: 1080, height: 1080, maxDurationSeconds: 30, enabled: false }
];

test("builds channel-specific delivery outputs and keeps claims explicitly unverified", () => {
  const pack = buildCampaignDeliveryPack({
    campaign, templates,
    brandKit: { name: "Northstar", voice: "Direct and helpful", prohibitedTerms: ["guaranteed"], legalFooter: "Terms apply" },
    researchSource: { title: "Product page", url: "https://example.com/product", excerpt: "A short source excerpt that still requires review." },
    now: () => "2026-12-04T10:00:00.000Z"
  });
  assert.equal(pack.schemaVersion, 1);
  assert.equal(pack.status, "planning_only_requires_human_review");
  assert.equal(pack.outputs.length, 2);
  assert.equal(pack.outputs[0].template.aspectRatio, "9:16");
  assert.equal(pack.outputs[1].template.aspectRatio, "16:9");
  assert.equal(pack.outputs[0].targetDurationSeconds, 30);
  assert.equal(pack.outputs[0].hooks.length, 3);
  assert.equal(pack.outputs[0].scriptBeats.length, 5);
  assert.equal(pack.claimReview[0].status, "requires_substantiation");
  assert.equal(pack.claimReview[1].status, "unverified_user_supplied_evidence");
  assert.equal(pack.researchSource.status, "unverified_source_material");
  assert.match(pack.researchSource.excerpt, /still requires review/);
  assert.deepEqual(pack.brand.prohibitedTerms, ["guaranteed"]);
  assert.ok(pack.outputs[0].captionDraft.includes("Terms apply"));
});

test("does not invent evidence when the brief has no proof", () => {
  const pack = buildCampaignDeliveryPack({ campaign: { ...campaign, proof: "" }, templates: [templates[0]] });
  assert.equal(pack.claimReview[1].status, "missing");
  assert.match(pack.outputs[0].scriptBeats.find(x => x.beat === "Demonstration").direction, /Proof gap/);
  assert.match(pack.outputs[0].hooks.find(x => x.id === "proof").copy, /Do not imply proof exists/);
});

test("rejects incomplete briefs, unsafe URLs, invalid templates and excessive templates", () => {
  assert.throws(() => buildCampaignDeliveryPack({ campaign: { ...campaign, product: "" }, templates: [templates[0]] }), /Product and core promise/);
  assert.throws(() => buildCampaignDeliveryPack({ campaign, templates: [] }), /At least one/);
  assert.throws(() => buildCampaignDeliveryPack({ campaign, templates: [templates[0]], researchSource: { url: "http://example.com" } }), /HTTPS/);
  assert.throws(() => buildCampaignDeliveryPack({ campaign, templates: [{ ...templates[0], width: 99999 }] }), /invalid dimensions/);
  assert.throws(() => buildCampaignDeliveryPack({ campaign, templates: Array.from({ length: 41 }, (_, i) => ({ ...templates[0], id: String(i) })) }), /40 enabled/);
});

test("exports a readable markdown production handoff with review gates", () => {
  const pack = buildCampaignDeliveryPack({ campaign, templates: [templates[0]] });
  const markdown = formatCampaignDeliveryPackMarkdown(pack);
  assert.match(markdown, /Campaign delivery pack/);
  assert.match(markdown, /Vertical short-form/);
  assert.match(markdown, /Required approvals/);
  assert.match(markdown, /Planning draft only/);
});

test("allocates the complete output duration across script beats", () => {
  for (const maxDurationSeconds of [1, 2, 3, 4, 5, 6, 15, 30, 60]) {
    const pack = buildCampaignDeliveryPack({ campaign, templates: [{ ...templates[0], maxDurationSeconds }] });
    const beats = pack.outputs[0].scriptBeats;
    assert.equal(beats.reduce((sum, beat) => sum + beat.seconds, 0), Math.min(30, maxDurationSeconds));
    assert.ok(beats.every(beat => beat.seconds >= 1));
  }
});

test("permits an audience to be left for human discovery without inventing one", () => {
  const pack = buildCampaignDeliveryPack({ campaign: { ...campaign, audience: "" }, templates: [templates[0]] });
  assert.match(pack.outputs[0].scriptBeats.find(x => x.beat === "Context").direction, /to be defined and validated/);
});

test("rejects source URLs with embedded credentials", () => {
  assert.throws(() => buildCampaignDeliveryPack({
    campaign, templates: [templates[0]],
    researchSource: { url: "https://user:secret@example.com/product" }
  }), /embedded credentials/);
});


test("carries required brand phrases into each campaign delivery pack and compliance audit",()=>{
  const pack=buildCampaignDeliveryPack({
    campaign,templates,
    brandKit:{name:"Northstar",requiredTerms:["Northstar approved","Use the approved product name"]}
  });
  assert.deepEqual(pack.brand.requiredTerms,["Northstar approved","Use the approved product name"]);
  const report=auditCampaignCopy(pack);
  assert.equal(report.issues.filter(issue=>issue.code==="required_brand_term_missing").length,4);
  assert.ok(report.issues.every(issue=>issue.code!=="required_brand_term_missing"||issue.channel==="TikTok"||issue.channel==="YouTube"));

  pack.outputs.forEach(output=>{output.captionDraft+=" Northstar approved. Use the approved product name.";});
  const corrected=auditCampaignCopy(pack);
  assert.equal(corrected.issues.some(issue=>issue.code==="required_brand_term_missing"),false);
});

test("normalizes and bounds required brand phrases in the delivery pack",()=>{
  const requiredTerms=["  Northstar approved  ","", "x", "  " + "A".repeat(140), ...Array.from({length:85},(_,i)=>"Phrase "+i)];
  const pack=buildCampaignDeliveryPack({campaign,templates:[templates[0]],brandKit:{requiredTerms}});
  assert.equal(pack.brand.requiredTerms.length,80);
  assert.equal(pack.brand.requiredTerms[0],"Northstar approved");
  assert.equal(pack.brand.requiredTerms[1],"A".repeat(120));
  assert.ok(pack.brand.requiredTerms.every(term=>term.length>=2&&term.length<=120));
});

test("includes required brand phrases in the human-readable campaign handoff",()=>{
  const pack=buildCampaignDeliveryPack({campaign,templates:[templates[0]],brandKit:{requiredTerms:["Northstar approved"]}});
  const markdown=formatCampaignDeliveryPackMarkdown(pack);
  assert.match(markdown,/Required brand phrases: Northstar approved/);
});
