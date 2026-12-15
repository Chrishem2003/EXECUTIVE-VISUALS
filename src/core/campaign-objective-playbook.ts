import type { CampaignVariantAngle, CampaignVariantFormat } from "./campaign-variant-matrix.ts";

export type CampaignObjective =
  | "brand_awareness"
  | "product_launch"
  | "consideration"
  | "direct_response"
  | "retargeting";

export interface CampaignObjectivePlaybook {
  objective: CampaignObjective;
  label: string;
  primaryKpi: string;
  hypothesis: string;
  recommendedAngles: CampaignVariantAngle[];
  recommendedFormats: CampaignVariantFormat[];
  guardrails: string[];
}

const PLAYBOOKS: Record<CampaignObjective, Omit<CampaignObjectivePlaybook, "objective">> = {
  brand_awareness: {
    label: "Brand awareness",
    primaryKpi: "Qualified reach and completed-view rate",
    hypothesis: "Lead with a distinctive visual idea, then make the brand and category benefit memorable. Judge reach quality and attention before optimizing for clicks.",
    recommendedAngles: ["curiosity", "demonstration", "problem_solution", "objection"],
    recommendedFormats: ["vertical_short", "landscape", "square"],
    guardrails: ["Keep the brand identifiable in the opening and closing frames.", "Do not use reach or views as evidence of sales impact."]
  },
  product_launch: {
    label: "Product launch",
    primaryKpi: "Qualified product-page visits and launch conversion rate",
    hypothesis: "Make the newness legible, demonstrate the product's differentiator, and answer the first buyer hesitation. Separate launch awareness from purchase outcomes.",
    recommendedAngles: ["curiosity", "demonstration", "objection", "problem_solution"],
    recommendedFormats: ["vertical_short", "portrait_feed", "landscape"],
    guardrails: ["Use only approved launch dates, availability and pricing.", "Do not imply scarcity or endorsements unless documented."]
  },
  consideration: {
    label: "Consideration",
    primaryKpi: "Qualified landing-page engagement and assisted conversion",
    hypothesis: "Help a high-intent audience understand fit, usage and differentiation through a concrete demonstration and evidence-led explanation.",
    recommendedAngles: ["demonstration", "problem_solution", "objection", "curiosity"],
    recommendedFormats: ["landscape", "portrait_feed", "vertical_short"],
    guardrails: ["Show the product in a representative use context.", "Make comparisons only when their basis is documented."]
  },
  direct_response: {
    label: "Direct response",
    primaryKpi: "Cost per qualified conversion and contribution profit",
    hypothesis: "Connect one audience problem to one substantiated benefit and one clear action. Evaluate conversion economics, not click-through rate alone.",
    recommendedAngles: ["problem_solution", "objection", "demonstration", "curiosity"],
    recommendedFormats: ["vertical_short", "portrait_feed", "square"],
    guardrails: ["Use a single, measurable call to action.", "Include product, fulfilment, platform and production costs when judging contribution profit."]
  },
  retargeting: {
    label: "Retargeting",
    primaryKpi: "Incremental conversion rate and cost per returning-customer conversion",
    hypothesis: "Address a known hesitation with a specific demonstration or answer. Use holdout or incrementality evidence where available; do not assume every returning conversion was caused by the ad.",
    recommendedAngles: ["objection", "demonstration", "problem_solution", "curiosity"],
    recommendedFormats: ["vertical_short", "portrait_feed", "square"],
    guardrails: ["Use only consented, policy-compliant audience data.", "Do not reveal sensitive inferred attributes or imply private knowledge about the viewer."]
  }
};

export function resolveCampaignObjectivePlaybook(value: unknown): CampaignObjectivePlaybook {
  const objective = typeof value === "string" && Object.prototype.hasOwnProperty.call(PLAYBOOKS, value)
    ? value as CampaignObjective
    : "product_launch";
  const playbook = PLAYBOOKS[objective];
  return {
    objective,
    ...playbook,
    recommendedAngles: [...playbook.recommendedAngles],
    recommendedFormats: [...playbook.recommendedFormats],
    guardrails: [...playbook.guardrails]
  };
}
