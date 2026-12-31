type CreativeExperimentSnapshot = {
  revision: number;
  currency: string;
  periodStart: string;
  periodEnd: string;
  creatives: Array<{creativeId?: string | null; creativeName: string}>;
};
type CreativeExperimentInsight = {
  creativeId?: string | null;
  creativeName?: string;
  confidence?: string;
  signals: string[];
};
type CreativeExperimentAnalysis = {
  status: string;
  currentRevision: number;
  insights: CreativeExperimentInsight[];
};
type CreativeExperimentOptions = {objective?: string; limit?: number};
type Signal = keyof typeof SIGNALS;

const SIGNALS = Object.freeze({
  creative_fatigue: {
    change: "opening_visual",
    hypothesis: "A materially different opening visual may recover attention while the offer and audience remain unchanged.",
    metric: "clickThroughRatePercent"
  },
  hook_drop_off: {
    change: "first_two_seconds",
    hypothesis: "A clearer first-frame promise and earlier visual payoff may improve qualified attention.",
    metric: "videoViewRate3Seconds"
  },
  mid_video_drop_off: {
    change: "message_pacing",
    hypothesis: "Moving the strongest proof earlier may improve retention without changing the offer.",
    metric: "videoRetention25Percent"
  },
  low_completion: {
    change: "edit_length",
    hypothesis: "A shorter cut may improve completion while preserving the core product proof and call to action.",
    metric: "videoCompletionRate"
  },
  click_to_conversion_gap: {
    change: "message_landing_page_continuity",
    hypothesis: "A closer match between the creative promise and landing-page offer may reduce the click-to-conversion gap.",
    metric: "conversionRate"
  },
  efficient_performer: {
    change: "one_controlled_message_variant",
    hypothesis: "A single controlled message variation may preserve the efficient creative's strengths while testing incremental improvement.",
    metric: "returnOnAdSpend"
  }
});

const OBJECTIVES = new Set(["awareness", "traffic", "leads", "sales", "engagement", "app_installs"]);
const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = (value: unknown): string => typeof value === "string" ? value.trim().slice(0, 240) : "";
const validDate = (value: unknown): value is string => {
  if (typeof value !== "string" || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

/**
 * Stable non-security identifier. This is deliberately not used as an
 * integrity proof, signature, authorization token, or cryptographic digest.
 */
function stablePlanKey(value: unknown): string {
  const input = JSON.stringify(value);
  const mask = 0xffffffffffffffffn;
  const hash64 = (seed: bigint): string => {
    let hash = seed;
    for (let index = 0; index < input.length; index += 1) {
      hash ^= BigInt(input.charCodeAt(index));
      hash = (hash * 0x100000001b3n) & mask;
    }
    return hash.toString(16).padStart(16, "0");
  };
  return hash64(0xcbf29ce484222325n) + hash64(0x84222325cbf29ce4n);
}

function metricFor(objective: string, fallback: string): string {
  if (objective === "awareness" || objective === "engagement" || objective === "traffic") return "clickThroughRatePercent";
  if (objective === "leads" || objective === "sales") return fallback === "returnOnAdSpend" ? "returnOnAdSpend" : "costPerAcquisition";
  return fallback;
}

function chooseSignal(signals: string[]): Signal | null {
  const priority: Signal[] = ["creative_fatigue", "hook_drop_off", "mid_video_drop_off", "low_completion", "click_to_conversion_gap", "efficient_performer"];
  return priority.find(signal => signals.includes(signal)) || null;
}

/**
 * Converts descriptive creative diagnostics into reviewable, single-variable
 * experiment briefs. It never generates media, changes budgets, or publishes ads.
 */
export function buildCreativeExperimentPlans(
  snapshot: CreativeExperimentSnapshot,
  analysis: CreativeExperimentAnalysis,
  options: CreativeExperimentOptions = {}
) {
  if (!record(snapshot) || !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 1 ||
      !Array.isArray(snapshot.creatives) || typeof snapshot.currency !== "string" ||
      !validDate(snapshot.periodStart) || !validDate(snapshot.periodEnd) ||
      snapshot.periodStart > snapshot.periodEnd) {
    throw new TypeError("A valid revisioned creative performance snapshot is required.");
  }
  if (!record(analysis) || analysis.status !== "ready" || analysis.currentRevision !== snapshot.revision ||
      !Array.isArray(analysis.insights) || analysis.insights.length > 1000) {
    throw new TypeError("Ready diagnostics for the exact snapshot revision are required.");
  }
  if (!record(options)) throw new TypeError("Experiment planning options must be an object.");
  const objective = options.objective || "sales";
  if (!OBJECTIVES.has(objective)) throw new TypeError("Campaign objective is not supported.");
  const limit = options.limit ?? 12;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new RangeError("Plan limit must be between 1 and 50.");

  const plans: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  for (const insight of analysis.insights) {
    if (plans.length >= limit) break;
    if (!record(insight) || !Array.isArray(insight.signals)) continue;
    const signal = chooseSignal(insight.signals);
    if (!signal) continue;
    const creative = snapshot.creatives.find(item =>
      record(item) && (
        (insight.creativeId && item.creativeId === insight.creativeId) ||
        (!insight.creativeId && clean(item.creativeName).toLocaleLowerCase("en") === clean(insight.creativeName).toLocaleLowerCase("en"))
      )
    );
    if (!creative || !record(creative)) continue;
    const creativeId = typeof creative.creativeId === "string" ? creative.creativeId : null;
    const creativeName = clean(creative.creativeName);
    const uniqueKey = (creativeId || creativeName.toLocaleLowerCase("en")) + "|" + signal;
    if (seen.has(uniqueKey)) continue;
    seen.add(uniqueKey);

    const rule = SIGNALS[signal];
    const primaryMetric = metricFor(objective, rule.metric);
    const draft = {
      schemaVersion: 1,
      source: {
        snapshotRevision: snapshot.revision,
        reportingPeriod: {start: snapshot.periodStart, end: snapshot.periodEnd},
        currency: snapshot.currency.toUpperCase(),
        creativeId,
        creativeName,
        signal,
        confidence: ["low", "medium", "high"].includes(String(insight.confidence)) ? insight.confidence : "low"
      },
      hypothesis: rule.hypothesis,
      singleVariable: {dimension: rule.change, instruction: "Change this dimension only. Keep audience, placement, offer, landing page and attribution settings fixed unless the experiment explicitly tests that dimension."},
      measurement: {
        objective,
        primaryMetric,
        guardrails: ["costPerAcquisition", "returnOnAdSpend", "conversionRate"],
        minimumDirectionalEvidence: {impressionsPerArm: 1000, conversionsPerArm: 10, minimumRunDays: 7},
        interpretation: "These are operational minimums for a directional pilot, not a statistical significance guarantee. Record platform attribution settings and evaluate contribution margin before scaling."
      },
      control: {creativeId, creativeName},
      treatment: {brief: rule.hypothesis, generatedAssetId: null},
      status: "draft_for_human_review",
      execution: {generationAuthorized: false, budgetChangeAuthorized: false, publicationAuthorized: false},
      limitations: [
        "The source signals are descriptive and do not establish causality or incremental lift.",
        "Obtain a fresh quote and explicit approval before any paid generation.",
        "Do not scale spend without verified contribution economics and a controlled result."
      ]
    };
    const planId = "exp_" + stablePlanKey(draft);
    plans.push({planId, ...draft});
  }
  return Object.freeze({
    schemaVersion: 1,
    sourceRevision: snapshot.revision,
    status: plans.length ? "drafts_for_human_review" : "no_eligible_experiments",
    plans,
    generatedCount: plans.length,
    executionStarted: false,
    limitations: [
      "Plans are hypotheses for human review, not autonomous experiments.",
      "No provider, advertising, billing, storage or publication service is called."
    ]
  });
}
