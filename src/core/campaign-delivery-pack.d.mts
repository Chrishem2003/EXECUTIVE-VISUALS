export interface CampaignDeliveryTemplate {
  id?: string;
  name: string;
  channel: string;
  aspectRatio: string;
  width: number;
  height: number;
  maxDurationSeconds: number;
  safeArea?: { top?: number; right?: number; bottom?: number; left?: number };
  subtitleSafeArea?: boolean;
  enabled?: boolean;
}
export interface CampaignDeliveryPackInput {
  campaign: {
    product: string;
    audience?: string;
    promise: string;
    proof?: string;
    callToAction?: string;
    tone?: string;
    channels?: string;
  };
  brandKit?: {
    name?: string;
    tagline?: string;
    voice?: string;
    visualStyle?: string;
    colors?: { primary?: string; secondary?: string; accent?: string; background?: string; text?: string };
    typography?: { heading?: string; body?: string };
    prohibitedTerms?: string[];
    requiredTerms?: string[];
    legalFooter?: string;
  };
  templates: CampaignDeliveryTemplate[];
  researchSource?: { title?: string; url: string; excerpt?: string } | null;
  now?: () => string;
}
export interface CampaignDeliveryPack {
  schemaVersion: 1;
  packType: "executive_visuals_campaign_delivery";
  createdAt: string;
  status: "planning_only_requires_human_review";
  campaign: { product: string; audience: string; promise: string; proof: string; callToAction: string; tone: string; channels: string };
  brand: { name: string; tagline: string; voice: string; visualStyle: string; colors: Record<string, unknown>; typography: Record<string, unknown>; prohibitedTerms: string[]; requiredTerms: string[]; legalFooter: string };
  researchSource: { title: string; url: string; excerpt: string; status: "unverified_source_material"; note: string } | null;
  claimReview: Array<{ claim: string; status: string; evidenceProvided: boolean; note: string }>;
  complianceChecks: string[];
  outputs: Array<{
    template: CampaignDeliveryTemplate & { safeArea: { top: number; right: number; bottom: number; left: number }; id: string };
    targetDurationSeconds: number;
    hooks: Array<{ id: string; label: string; copy: string }>;
    captionDraft: string;
    scriptBeats: Array<{ beat: string; seconds: number; direction: string }>;
    productionNotes: string[];
  }>;
}
export declare function buildCampaignDeliveryPack(input: CampaignDeliveryPackInput): CampaignDeliveryPack;
export declare function formatCampaignDeliveryPackMarkdown(pack: CampaignDeliveryPack): string;
