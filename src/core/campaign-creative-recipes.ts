import type { CampaignObjective } from "./campaign-objective-playbook.ts";
import type { CampaignVariantFormat } from "./campaign-variant-matrix.ts";

export type CampaignCreativeRecipeId =
  | "hero_product_demo"
  | "problem_solution"
  | "creator_walkthrough"
  | "launch_story"
  | "objection_clarity"
  | "brand_world";

export interface CampaignCreativeRecipe {
  id: CampaignCreativeRecipeId;
  label: string;
  description: string;
  objective: CampaignObjective;
  tone: string;
  formats: CampaignVariantFormat[];
  sequence: string[];
  reviewNotes: string[];
}

const RECIPES: CampaignCreativeRecipe[] = [
  {
    id: "hero_product_demo",
    label: "Hero product demonstration",
    description: "A premium, product-first showcase that makes the real use and differentiator easy to understand.",
    objective: "consideration",
    tone: "Premium, precise, product-first",
    formats: ["vertical_short", "landscape", "square"],
    sequence: ["Hero reveal: establish product identity and visual quality", "Context: show a representative use environment", "Demonstration: make the supplied product benefit visible", "Close: brand lockup and one clear call to action"],
    reviewNotes: ["Use authentic product imagery or an approved reference; do not alter material product characteristics."]
  },
  {
    id: "problem_solution",
    label: "Problem → solution story",
    description: "A recognizable audience problem followed by a clear, evidence-led product demonstration.",
    objective: "direct_response",
    tone: "Direct, empathetic, confident",
    formats: ["vertical_short", "portrait_feed"],
    sequence: ["Hook: dramatize a relatable, non-sensitive problem", "Tension: show why the current workaround is frustrating", "Resolution: demonstrate the product and substantiated benefit", "Action: one measurable call to action"],
    reviewNotes: ["Avoid fear-based pressure, guaranteed outcomes and unsupported before/after implications."]
  },
  {
    id: "creator_walkthrough",
    label: "Creator-style walkthrough",
    description: "A human-centered demonstration with a natural opening, useful product context and transparent claims.",
    objective: "consideration",
    tone: "Conversational, warm, authentic",
    formats: ["vertical_short", "portrait_feed"],
    sequence: ["Opening: introduce the use case in a natural voice", "Context: explain why the product is relevant", "Walkthrough: demonstrate actual features and limitations", "Close: invite the viewer to explore or learn more"],
    reviewNotes: ["Use only authorized likeness, voice and creator footage; never fabricate a testimonial or personal product experience."]
  },
  {
    id: "launch_story",
    label: "New product launch",
    description: "Introduce what's new, establish the reason to care and make the next step obvious.",
    objective: "product_launch",
    tone: "Confident, fresh, distinctive",
    formats: ["vertical_short", "landscape", "portrait_feed"],
    sequence: ["Reveal: establish the new product or release", "Difference: explain the documented innovation", "Experience: show the product in a representative context", "Launch action: use approved availability and destination details"],
    reviewNotes: ["Verify release dates, availability, pricing and launch claims before publication."]
  },
  {
    id: "objection_clarity",
    label: "Buyer objection clarity",
    description: "Answer one genuine purchase hesitation with useful detail rather than pressure or inflated claims.",
    objective: "retargeting",
    tone: "Helpful, clear, reassuring",
    formats: ["vertical_short", "square", "portrait_feed"],
    sequence: ["Question: state a common, non-sensitive buying hesitation", "Answer: give a concise and factual explanation", "Evidence: show the relevant feature, policy or source", "Next step: offer a low-pressure path to learn more"],
    reviewNotes: ["Use consented, policy-compliant audiences where retargeting applies; do not imply knowledge of sensitive personal attributes."]
  },
  {
    id: "brand_world",
    label: "Brand world / visual identity",
    description: "Build recognition through a distinctive visual world, consistent art direction and a memorable brand close.",
    objective: "brand_awareness",
    tone: "Distinctive, cinematic, brand-led",
    formats: ["landscape", "vertical_short", "square"],
    sequence: ["Signature: open with a recognizable visual motif", "World: establish the brand's visual language", "Meaning: connect the product to the brand promise", "Recall: close with logo, sound identity and memorable line"],
    reviewNotes: ["Apply the approved brand kit and licensed assets; avoid unapproved logos, music or third-party trade dress."]
  }
];

export function listCampaignCreativeRecipes(): CampaignCreativeRecipe[] {
  return RECIPES.map(recipe => ({
    ...recipe,
    formats: [...recipe.formats],
    sequence: [...recipe.sequence],
    reviewNotes: [...recipe.reviewNotes]
  }));
}

export function resolveCampaignCreativeRecipe(value: unknown): CampaignCreativeRecipe {
  const recipe = RECIPES.find(item => item.id === value) || RECIPES.find(item => item.id === "hero_product_demo")!;
  return {
    ...recipe,
    formats: [...recipe.formats],
    sequence: [...recipe.sequence],
    reviewNotes: [...recipe.reviewNotes]
  };
}
