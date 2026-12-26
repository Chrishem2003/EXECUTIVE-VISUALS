const LIMITS = Object.freeze({ product: 180, audience: 500, promise: 1200, proof: 1200, callToAction: 240, tone: 80, channels: 240 });
const clean = (value, max) => typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";
const fail = message => Object.assign(new Error(message), { code: "CAMPAIGN_PACK_INVALID" });
const record = value => value && typeof value === "object" && !Array.isArray(value);

function normalizeTemplate(template) {
  if (!record(template)) throw fail("A campaign delivery template is malformed.");
  const name = clean(template.name, 120), channel = clean(template.channel, 100);
  const aspectRatio = clean(template.aspectRatio, 8);
  const ratios = new Set(["9:16", "16:9", "1:1", "4:5", "3:4", "2:3", "21:9", "4:3"]);
  const width = Number(template.width), height = Number(template.height), maxDurationSeconds = Number(template.maxDurationSeconds);
  if (!name || !channel || !ratios.has(aspectRatio) || !Number.isInteger(width) || width < 1 || width > 8192 ||
      !Number.isInteger(height) || height < 1 || height > 8192 ||
      !Number.isInteger(maxDurationSeconds) || maxDurationSeconds < 1 || maxDurationSeconds > 3600) {
    throw fail("A delivery template has invalid dimensions, aspect ratio or duration.");
  }
  const safe = record(template.safeArea) ? template.safeArea : {};
  const safeArea = Object.fromEntries(["top", "right", "bottom", "left"].map(key => {
    const value = Number(safe[key] ?? (key === "top" ? 12 : key === "bottom" ? 18 : 8));
    if (!Number.isFinite(value) || value < 0 || value > 40) throw fail("A delivery template safe area must be between 0 and 40 percent.");
    return [key, value];
  }));
  return { id: clean(template.id, 80), name, channel, aspectRatio, width, height, maxDurationSeconds, safeArea, subtitleSafeArea: template.subtitleSafeArea === true };
}

export function buildCampaignDeliveryPack({ campaign, brandKit = {}, templates = [], researchSource = null, now = () => new Date().toISOString() } = {}) {
  if (!record(campaign)) throw fail("Campaign brief is required.");
  const normalized = Object.fromEntries(Object.entries(LIMITS).map(([key, max]) => [key, clean(campaign[key], max)]));
  if (!normalized.product || !normalized.promise) throw fail("Product and core promise are required before building a delivery pack.");
  if (!normalized.audience) normalized.audience = "Audience pain point to be defined and validated before production.";
  const enabled = templates.filter(item => item && item.enabled !== false);
  if (!enabled.length || enabled.length > 40) throw fail("At least one and no more than 40 enabled delivery templates are required.");
  const outputs = enabled.map(raw => {
    const template = normalizeTemplate(raw);
    const duration = Math.min(30, template.maxDurationSeconds);
    const proofBeat = normalized.proof
      ? "Show the supplied proof material: " + normalized.proof + " (human verification required)."
      : "Proof gap: capture or obtain verifiable evidence before making the promise a factual claim.";
    const beatDefinitions = [
      { beat: "Hook", direction: "Open with one specific audience question; avoid unsupported superlatives." },
      { beat: "Context", direction: "Show the real audience need: " + normalized.audience },
      { beat: "Demonstration", direction: proofBeat },
      { beat: "Offer", direction: "Explain the supplied core promise without adding unverified product capabilities: " + normalized.promise },
      { beat: "Action", direction: normalized.callToAction ? "Close with the supplied action: " + normalized.callToAction : "Select and validate one measurable audience action before publication." }
    ];
    const activeBeatIndices = duration >= 5 ? [0, 1, 2, 3, 4] : duration === 1 ? [0] : duration === 2 ? [0, 4] : duration === 3 ? [0, 2, 4] : [0, 1, 2, 4];
    const beatWeights = [0.15, 0.2, 0.35, 0.2, 0.1];
    let allocatedSeconds = 0;
    const beatSeconds = duration < 5 ? activeBeatIndices.map(() => 1) : activeBeatIndices.map((_, index) => {
      const seconds = index === activeBeatIndices.length - 1 ? duration - allocatedSeconds : Math.max(1, Math.floor(duration * beatWeights[index]));
      allocatedSeconds += seconds;
      return seconds;
    });
    const captionParts = [normalized.promise, normalized.callToAction].filter(Boolean);
    if (clean(brandKit.legalFooter, 600)) captionParts.push(clean(brandKit.legalFooter, 600));
    return {
      template,
      targetDurationSeconds: duration,
      hooks: [
        { id: "problem", label: "Problem-led", copy: "What matters most when choosing " + normalized.product + "? Use the audience's real question as the opening." },
        { id: "proof", label: "Proof-led", copy: normalized.proof ? "See the demonstration behind: " + normalized.proof : "Open with the evidence the audience should ask to see. Do not imply proof exists until verified." },
        { id: "promise", label: "Promise-led", copy: "Explore how " + normalized.product + " is intended to support: " + normalized.promise }
      ],
      captionDraft: captionParts.join(" · "),
      scriptBeats: activeBeatIndices.map((beatIndex, index) => ({ ...beatDefinitions[beatIndex], seconds: beatSeconds[index] })),
      productionNotes: [
        "Compose for " + template.aspectRatio + " at " + template.width + " × " + template.height + ".",
        "Keep essential text and faces within the configured safe areas.",
        template.subtitleSafeArea ? "Reserve the subtitle safe area; keep captions clear of platform controls." : "Review subtitle placement against platform controls.",
        clean(brandKit.voice, 1200) ? "Brand voice: " + clean(brandKit.voice, 1200) : "Confirm brand voice before recording or synthesis.",
        clean(brandKit.visualStyle, 1200) ? "Visual direction: " + clean(brandKit.visualStyle, 1200) : "Confirm visual direction before production."
      ]
    };
  });
  let source = null;
  if (researchSource) {
    let url;
    try { url = new URL(String(researchSource.url || "")); } catch { throw fail("Research source URL must be valid HTTPS."); }
    if (url.protocol !== "https:" || url.username || url.password) throw fail("Research source URL must be valid HTTPS and contain no embedded credentials.");
    source = { title: clean(researchSource.title, 180), url: url.toString(), excerpt: clean(researchSource.excerpt, 1600), status: "unverified_source_material", note: "Imported source text is a research lead, not independent substantiation. A reviewer must verify each claim." };
  }
  const prohibitedTerms = Array.isArray(brandKit.prohibitedTerms) ? brandKit.prohibitedTerms.map(x => clean(x, 120)).filter(Boolean).slice(0, 80) : [];
  const requiredTerms = Array.isArray(brandKit.requiredTerms) ? brandKit.requiredTerms.map(x => clean(x, 120)).filter(x => x.length >= 2).slice(0, 80) : [];
  const pack = {
    schemaVersion: 1,
    packType: "executive_visuals_campaign_delivery",
    createdAt: new Date(now()).toISOString(),
    status: "planning_only_requires_human_review",
    campaign: normalized,
    brand: {
      name: clean(brandKit.name, 120), tagline: clean(brandKit.tagline, 240), voice: clean(brandKit.voice, 1200),
      visualStyle: clean(brandKit.visualStyle, 1200), colors: record(brandKit.colors) ? brandKit.colors : {},
      typography: record(brandKit.typography) ? brandKit.typography : {},
      prohibitedTerms, requiredTerms, legalFooter: clean(brandKit.legalFooter, 600)
    },
    researchSource: source,
    claimReview: [
      { claim: normalized.promise, status: "requires_substantiation", evidenceProvided: Boolean(normalized.proof), note: normalized.proof ? "Evidence was supplied by the user and has not been independently verified." : "No supporting evidence was supplied." },
      { claim: normalized.proof, status: normalized.proof ? "unverified_user_supplied_evidence" : "missing", evidenceProvided: Boolean(normalized.proof), note: "A human reviewer must verify accuracy, scope, recency and permission to use." }
    ],
    complianceChecks: [
      "Verify all objective product, pricing, performance and comparative claims.",
      "Confirm image, music, footage, likeness, voice and trademark rights.",
      "Check each draft against prohibited brand terms and required legal footer.",
      "Review accessibility, subtitles, platform policies and disclosure obligations.",
      "Approve each channel adaptation before media generation or publication."
    ],
    outputs
  };
  return Object.freeze(pack);
}

export function formatCampaignDeliveryPackMarkdown(pack) {
  if (!record(pack) || pack.packType !== "executive_visuals_campaign_delivery" || !Array.isArray(pack.outputs)) throw fail("A valid campaign delivery pack is required.");
  const lines = [
    "# Campaign delivery pack: " + pack.campaign.product,
    "",
    "> Planning draft only · human review required · no media generated or published.",
    "",
    "## Campaign brief",
    "- Audience: " + pack.campaign.audience,
    "- Core promise: " + pack.campaign.promise,
    "- Proof supplied: " + (pack.campaign.proof || "None — evidence required"),
    "- CTA: " + (pack.campaign.callToAction || "Not supplied"),
    "- Tone: " + pack.campaign.tone,
    "- Channels: " + pack.campaign.channels,
    "",
    "## Brand guardrails",
    "- Brand: " + (pack.brand.name || "Not specified"),
    "- Voice: " + (pack.brand.voice || "Not specified"),
    "- Prohibited terms: " + (pack.brand.prohibitedTerms.join(", ") || "None supplied"),
    "- Required brand phrases: " + (pack.brand.requiredTerms.join(", ") || "None supplied"),
    "- Required footer: " + (pack.brand.legalFooter || "None supplied"),
    "",
    "## Claim and source review",
    ...pack.claimReview.map(item => "- [" + item.status + "] " + (item.claim || "Evidence missing") + " — " + item.note),
    ...(pack.researchSource ? ["- Research source: " + pack.researchSource.title + " (" + pack.researchSource.url + ") — unverified", ...(pack.researchSource.excerpt ? ["- Unverified source excerpt: " + pack.researchSource.excerpt] : [])] : []),
    "",
    "## Channel deliverables"
  ];
  for (const output of pack.outputs) {
    lines.push("", "### " + output.template.name + " · " + output.template.channel, "",
      "- Format: " + output.template.aspectRatio + " · " + output.template.width + " × " + output.template.height,
      "- Duration target: " + output.targetDurationSeconds + " seconds", "",
      "**Hooks**", ...output.hooks.map(hook => "- " + hook.label + ": " + hook.copy), "",
      "**Caption draft**", output.captionDraft || "Not supplied", "",
      "**Script beats**", ...output.scriptBeats.map(beat => "- " + beat.beat + " (" + beat.seconds + "s): " + beat.direction), "",
      "**Production notes**", ...output.productionNotes.map(note => "- " + note));
  }
  lines.push("", "## Required approvals", ...pack.complianceChecks.map(item => "- [ ] " + item));
  return lines.join("\n");
}
