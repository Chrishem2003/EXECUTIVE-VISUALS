const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));
const text = (value: unknown, max = 500): string => typeof value === "string" ? Array.from(value).filter(character => { const code = character.charCodeAt(0); return code >= 32 && code !== 127; }).join("").trim().slice(0, max) : "";
const OBJECTIVE_FOCUS = Object.freeze({
  sales: { primary: "purchases_or_purchase_value", secondary: ["cost_per_acquisition", "return_on_ad_spend"], note: "Use the purchase event and attributed value actually available in the selected channel." },
  leads: { primary: "qualified_leads", secondary: ["cost_per_qualified_lead", "lead_to_customer_rate"], note: "Prefer qualified leads over raw form submissions when qualification data exists." },
  traffic: { primary: "landing_page_views", secondary: ["cost_per_landing_page_view", "engaged_session_rate"], note: "Distinguish landing-page loads from link clicks." },
  awareness: { primary: "unique_reach", secondary: ["frequency", "completed_video_view_rate"], note: "Report reach and frequency separately; do not treat impressions as unique people." },
  engagement: { primary: "meaningful_engagements", secondary: ["saves", "shares", "completed_video_view_rate"], note: "Choose the engagement event that best reflects the campaign's intended audience action." },
  app_installs: { primary: "attributed_installs", secondary: ["cost_per_install", "activation_rate"], note: "Track post-install activation where a reliable event is available." }
});
const OBJECTIVES = new Set<keyof typeof OBJECTIVE_FOCUS>(Object.keys(OBJECTIVE_FOCUS) as Array<keyof typeof OBJECTIVE_FOCUS>);
const compactElements = (value: unknown): Record<string, unknown> => {
  if (!record(value)) return {};
  const entries = Object.entries(value).slice(0, 12);
  return Object.fromEntries(entries.map(([key, item]) => [text(key, 60), Array.isArray(item)
    ? item.slice(0, 8).map(value => text(value, 160)).filter(Boolean)
    : typeof item === "string" ? text(item, 240)
    : typeof item === "number" && Number.isFinite(item) ? item
    : typeof item === "boolean" ? item : null]).filter(([key, item]) => key && item !== null));
};

/**
 * Compiles a reviewable campaign strategy from the saved brief and the already
 * filtered project-scoped creative memory. It never generates media or claims
 * that historical observational data proves causal lift.
 */
type CreativeMemoryInput = {
  id: string;
  expiresAt: string;
  source: { reportId: string; platform: string | null };
  learning: { metric: string; value: number; confidence: string; creativeElements: Record<string, unknown> };
};
export function compileCreativeBriefIntelligence({ campaign, creativeMemory = [], now = new Date().toISOString() }: {
  campaign: Record<string, unknown>;
  creativeMemory?: CreativeMemoryInput[];
  now?: string;
}) {
  if (!record(campaign)) throw new TypeError("A campaign brief is required.");
  if (!Array.isArray(creativeMemory) || creativeMemory.length > 100) throw new RangeError("Creative memory must be a bounded array.");
  const generatedAt = new Date(now);
  if (!Number.isFinite(generatedAt.getTime())) throw new TypeError("A valid strategy timestamp is required.");
  const objective = text(campaign.objective, 40).toLowerCase() as keyof typeof OBJECTIVE_FOCUS;
  if (!OBJECTIVES.has(objective)) throw new TypeError("A supported campaign objective is required.");
  const audience = text(campaign.audience, 500);
  const product = text(campaign.productOrService, 300);
  const offer = text(campaign.offer, 300);
  const cta = text(campaign.primaryCta, 120);
  const missing = [];
  if (!audience) missing.push("audience");
  if (!product) missing.push("product_or_service");
  if (!offer) missing.push("offer");
  if (!cta) missing.push("primary_call_to_action");
  const eligible = [];
  const excluded = [];
  for (const item of creativeMemory) {
    const id = record(item) ? text(item.id, 256) : "";
    const expiresAt = record(item) ? Date.parse(item.expiresAt) : NaN;
    const reportId = record(item) && record(item.source) ? text(item.source.reportId, 256) : "";
    const learning = record(item) && record(item.learning) ? item.learning : null;
    if (!id || !learning || !reportId || !Number.isFinite(expiresAt) || expiresAt <= generatedAt.getTime() ||
        typeof learning.metric !== "string" || typeof learning.value !== "number" || !Number.isFinite(learning.value) ||
        !["medium", "high"].includes(learning.confidence)) {
      excluded.push({ id: id || "unknown", reason: "ineligible_or_expired" });
      continue;
    }
    eligible.push({
      id, metric: text(learning.metric, 80), observedValue: learning.value,
      confidence: learning.confidence, sourceReportId: reportId,
      sourcePlatform: text(item.source.platform, 40) || null,
      expiresAt: new Date(expiresAt).toISOString(),
      creativeElements: compactElements(learning.creativeElements),
      hypothesis: "Test whether this previously observed creative pattern improves " + text(learning.metric, 80) +
        " for the current audience, against a fresh control. Treat it as a hypothesis, not a prediction."
    });
  }
  eligible.sort((a, b) => b.confidence.localeCompare(a.confidence) || a.id.localeCompare(b.id));
  const focus = OBJECTIVE_FOCUS[objective];
  const strategy = {
    schemaVersion: 1,
    status: missing.length ? "needs_brief_detail" : "ready_for_human_review",
    generatedAt: generatedAt.toISOString(),
    objective,
    measurement: {
      primaryFocus: focus.primary,
      secondaryFocus: [...focus.secondary],
      guidance: focus.note,
      causalClaimsAllowed: false
    },
    brief: {
      audience: audience || null,
      productOrService: product || null,
      offer: offer || null,
      primaryCta: cta || null,
      missingFields: missing
    },
    learningHypotheses: eligible.slice(0, 10),
    excludedLearningCount: excluded.length,
    creativeDirection: [
      "Keep one clear audience problem and one primary action in each deliverable.",
      "Show only product capabilities and offers supported by the approved campaign evidence.",
      "Use inherited creative patterns as test candidates; do not copy them as guaranteed winners.",
      "Keep each platform adaptation faithful to the pinned brand version while respecting its own format and disclosure rules."
    ],
    experimentDesign: {
      recommendation: eligible.length ? "Choose one learning hypothesis, define one primary metric and a guardrail, then compare against a current control." : "Establish a baseline before testing creative hypotheses.",
      changeOneDimensionAtATime: true,
      verifyPlatformRandomizationBeforeCausalClaims: true,
      importedObservationalDataIsDirectionalOnly: true
    },
    humanReview: {
      requiredBeforeProduction: true,
      checks: ["Confirm audience and offer", "Verify claims and source evidence", "Review current brand rules and rights", "Confirm channel format and disclosure requirements", "Approve the exact creative direction"]
    },
    safeguards: [
      "Project-scoped owner-approved memory only; source report lineage and expiry are retained.",
      "No cross-project learning retrieval.",
      "No media generation, provider calls, credit reservation, budget mutation or publication.",
      "No causal lift, performance guarantee or statistical significance is inferred from observational memory."
    ]
  };
  return Object.freeze(strategy);
}
