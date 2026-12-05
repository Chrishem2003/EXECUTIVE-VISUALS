export type CampaignLaunchReadinessGate = {
  id: "deliverables" | "copy" | "tracking" | "rights" | "approval";
  label: string;
  status: "complete" | "blocked" | "review_required" | "not_started";
  detail: string;
};
export type CampaignLaunchReadiness = {
  status: "blocked" | "ready_for_human_review";
  completeCount: number;
  blockerCount: number;
  gates: CampaignLaunchReadinessGate[];
  canProceedToHumanReview: boolean;
  canPublish: false;
};
export function buildCampaignLaunchReadiness(input: {
  pack: {
    packType: "executive_visuals_campaign_delivery";
    campaign: Record<string, unknown>;
    outputs: Array<{ template: { name: string; channel: string } }>;
    [key: string]: unknown;
  };
  trackingLinks?: Array<{ channel: string; template: string; url: string }>;
}): CampaignLaunchReadiness;
