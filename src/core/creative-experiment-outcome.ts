type ExperimentArm = {
  impressions: number;
  conversions: number;
  reportingDays: number;
  currency: string;
  attributionWindowDays: number;
  attributionModel: string;
  metrics: Record<string, number>;
  economics: {
    revenueMinor: number;
    mediaSpendMinor: number;
    providerCostMinor: number;
    paymentFeesMinor: number;
    refundsMinor: number;
    otherVariableCostsMinor: number;
  };
};

type ExperimentPlan = {
  planId: string;
  measurement: { primaryMetric: string; guardrails?: string[] };
};

type OutcomeOptions = {
  minimumImpressionsPerArm?: number;
  minimumConversionsPerArm?: number;
  minimumRunDays?: number;
  minimumPrimaryImprovementBps?: number;
  maximumGuardrailDeteriorationBps?: number;
};

const METRICS = Object.freeze({
  clickThroughRatePercent: "higher",
  videoViewRate3Seconds: "higher",
  videoRetention25Percent: "higher",
  videoCompletionRate: "higher",
  conversionRate: "higher",
  returnOnAdSpend: "higher",
  costPerAcquisition: "lower"
} as const);

const fail = (message: string): never => { throw new TypeError(message); };
const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const safeCount = (value: unknown, label: string, minimum = 0): number => {
  if (!Number.isSafeInteger(value) || Number(value) < minimum) fail(label + " must be a non-negative safe integer.");
  return Number(value);
};
const safeMinor = (value: unknown, label: string): number => {
  if (!Number.isSafeInteger(value) || Number(value) < 0) fail(label + " must be a non-negative safe integer in minor currency units.");
  return Number(value);
};
const metricValue = (arm: ExperimentArm, name: string): number => {
  const value = arm.metrics?.[name];
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) fail("A valid " + name + " metric is required for both experiment arms.");
  return value;
};
const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.values(value as Record<string, unknown>).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
};

function validateArm(value: unknown, label: string): ExperimentArm {
  if (!isRecord(value)) fail(label + " arm is incomplete.");
  const candidate = value as Record<string, unknown>;
  if (!isRecord(candidate.metrics) || !isRecord(candidate.economics)) fail(label + " arm is incomplete.");
  const arm = candidate;
  const economics = arm.economics as Record<string, unknown>;
  return {
    impressions: safeCount(arm.impressions, label + " impressions", 1),
    conversions: safeCount(arm.conversions, label + " conversions"),
    reportingDays: safeCount(arm.reportingDays, label + " reporting days", 1),
    currency: typeof arm.currency === "string" ? arm.currency.trim().toUpperCase() : "",
    attributionWindowDays: safeCount(arm.attributionWindowDays, label + " attribution window", 1),
    attributionModel: typeof arm.attributionModel === "string" ? arm.attributionModel.trim().toLowerCase() : "",
    metrics: arm.metrics as Record<string, number>,
    economics: {
      revenueMinor: safeMinor(economics.revenueMinor, label + " revenue"),
      mediaSpendMinor: safeMinor(economics.mediaSpendMinor, label + " media spend"),
      providerCostMinor: safeMinor(economics.providerCostMinor, label + " provider cost"),
      paymentFeesMinor: safeMinor(economics.paymentFeesMinor, label + " payment fees"),
      refundsMinor: safeMinor(economics.refundsMinor, label + " refunds"),
      otherVariableCostsMinor: safeMinor(economics.otherVariableCostsMinor, label + " other variable costs")
    }
  };
}

function contribution(arm: ExperimentArm): number {
  const e = arm.economics;
  const variableCosts = [e.mediaSpendMinor, e.providerCostMinor, e.paymentFeesMinor, e.refundsMinor, e.otherVariableCostsMinor]
    .reduce((total, value) => total + value, 0);
  const result = e.revenueMinor - variableCosts;
  if (!Number.isSafeInteger(variableCosts) || !Number.isSafeInteger(result)) fail("Experiment economics exceed safe integer bounds.");
  return result;
}

function improved(before: number, after: number, direction: "higher" | "lower", thresholdBps: number): boolean {
  if (direction === "higher") return before === 0 ? after > 0 : after >= before * (1 + thresholdBps / 10_000);
  return before > 0 && after <= before * (1 - thresholdBps / 10_000);
}

function withinGuardrail(before: number, after: number, direction: "higher" | "lower", toleranceBps: number): boolean {
  if (direction === "higher") return before === 0 ? after >= 0 : after >= before * (1 - toleranceBps / 10_000);
  return before === 0 ? after <= 0 : after <= before * (1 + toleranceBps / 10_000);
}

/**
 * Compares a control and treatment using matched attribution and declared
 * economic inputs. It produces a directional review signal, never a
 * statistical-significance claim or permission to spend or publish.
 */
export function evaluateCreativeExperimentOutcome(
  input: { plan: ExperimentPlan; control: ExperimentArm; treatment: ExperimentArm },
  options: OutcomeOptions = {}
) {
  if (!isRecord(input) || !isRecord(input.plan) || typeof input.plan.planId !== "string" ||
      !input.plan.planId.trim() || !isRecord(input.plan.measurement)) fail("A persisted experiment plan is required.");
  const plan = input.plan;
  const primaryMetric = plan.measurement.primaryMetric;
  if (typeof primaryMetric !== "string" || !Object.hasOwn(METRICS, primaryMetric)) fail("The experiment primary metric is unsupported.");
  const guardrails = plan.measurement.guardrails ?? [];
  if (!Array.isArray(guardrails) || guardrails.length > 12 || guardrails.some(name => typeof name !== "string" || !Object.hasOwn(METRICS, name))) {
    fail("Experiment guardrails must use supported metrics.");
  }
  const control = validateArm(input.control, "Control");
  const treatment = validateArm(input.treatment, "Treatment");
  if (!control.currency || control.currency !== treatment.currency ||
      control.attributionWindowDays !== treatment.attributionWindowDays ||
      !control.attributionModel || control.attributionModel !== treatment.attributionModel) {
    fail("Control and treatment must use the same currency, attribution window and attribution model.");
  }

  const minimumImpressions = safeCount(options.minimumImpressionsPerArm ?? 1000, "Minimum impressions", 1);
  const minimumConversions = safeCount(options.minimumConversionsPerArm ?? 10, "Minimum conversions", 1);
  const minimumRunDays = safeCount(options.minimumRunDays ?? 7, "Minimum run days", 1);
  const primaryThreshold = safeCount(options.minimumPrimaryImprovementBps ?? 500, "Minimum primary improvement");
  const guardrailTolerance = safeCount(options.maximumGuardrailDeteriorationBps ?? 1000, "Guardrail deterioration tolerance");
  if (primaryThreshold > 5000 || guardrailTolerance > 5000) fail("Experiment thresholds exceed the supported bounds.");

  const evidenceReady = [control, treatment].every(arm =>
    arm.impressions >= minimumImpressions && arm.conversions >= minimumConversions && arm.reportingDays >= minimumRunDays);
  const controlPrimary = metricValue(control, primaryMetric);
  const treatmentPrimary = metricValue(treatment, primaryMetric);
  const primaryDirection = METRICS[primaryMetric as keyof typeof METRICS];
  const guardrailResults = guardrails.filter(name => name !== primaryMetric).map(name => {
    const direction = METRICS[name as keyof typeof METRICS];
    const before = metricValue(control, name);
    const after = metricValue(treatment, name);
    return { metric: name, control: before, treatment: after, passed: withinGuardrail(before, after, direction, guardrailTolerance) };
  });

  const controlContribution = contribution(control);
  const treatmentContribution = contribution(treatment);
  const controlContributionPerThousandImpressions = controlContribution * 1000 / control.impressions;
  const treatmentContributionPerThousandImpressions = treatmentContribution * 1000 / treatment.impressions;
  const primaryImproved = improved(controlPrimary, treatmentPrimary, primaryDirection, primaryThreshold);
  const primaryDeclined = primaryDirection === "higher" ? treatmentPrimary < controlPrimary : treatmentPrimary > controlPrimary;
  const guardrailsPassed = guardrailResults.every(result => result.passed);
  const economicsPassed = treatmentContributionPerThousandImpressions >= controlContributionPerThousandImpressions;

  let status = "insufficient_evidence";
  let rationale = "Both arms must meet the declared minimum sample and run-duration requirements.";
  if (evidenceReady) {
    if (!primaryImproved) {
      status = primaryDeclined ? "control_retained" : "inconclusive";
      rationale = primaryDeclined ? "The treatment moved the primary metric in the wrong direction." : "The primary metric did not clear the minimum directional improvement threshold.";
    } else if (!guardrailsPassed) {
      status = "blocked_by_guardrail";
      rationale = "At least one declared guardrail deteriorated beyond the permitted tolerance.";
    } else if (!economicsPassed) {
      status = "economics_not_improved";
      rationale = "The treatment did not improve contribution after the supplied variable costs per 1,000 impressions.";
    } else {
      status = "directional_treatment_favored";
      rationale = "The treatment cleared the directional primary-metric threshold, guardrails and contribution comparison.";
    }
  }

  return deepFreeze({
    schemaVersion: 1,
    planId: plan.planId,
    status,
    primaryMetric: {
      name: primaryMetric,
      direction: primaryDirection,
      control: controlPrimary,
      treatment: treatmentPrimary,
      improved: primaryImproved
    },
    evidence: {
      ready: evidenceReady,
      minimums: { impressionsPerArm: minimumImpressions, conversionsPerArm: minimumConversions, runDays: minimumRunDays },
      control: { impressions: control.impressions, conversions: control.conversions, reportingDays: control.reportingDays },
      treatment: { impressions: treatment.impressions, conversions: treatment.conversions, reportingDays: treatment.reportingDays },
      attributionMatched: true,
      currency: control.currency,
      attributionWindowDays: control.attributionWindowDays,
      attributionModel: control.attributionModel
    },
    guardrails: { passed: guardrailsPassed, results: guardrailResults },
    economics: {
      scope: "contribution_after_supplied_variable_costs_not_net_profit",
      currency: control.currency,
      minorUnit: true,
      controlContributionMinor: controlContribution,
      treatmentContributionMinor: treatmentContribution,
      controlPerThousandImpressionsMinor: controlContributionPerThousandImpressions,
      treatmentPerThousandImpressionsMinor: treatmentContributionPerThousandImpressions,
      treatmentAtLeastMatchesControl: economicsPassed
    },
    methodology: {
      type: "observational_arm_comparison",
      platformRandomizationVerified: false,
      audienceExclusivityVerified: false,
      statisticalSignificanceAssessed: false,
      causalLiftClaimed: false,
      interpretation: "Imported arm metrics are directionally compared; this result is not a platform-randomized A/B test or causal estimate."
    },
    decision: { rationale, winnerDeclared: false, causalLiftClaimed: false },
    execution: { generationAuthorized: false, budgetChangeAuthorized: false, publicationAuthorized: false }
  });
}
