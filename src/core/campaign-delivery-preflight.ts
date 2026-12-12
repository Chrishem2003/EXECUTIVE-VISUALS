import { validateTimeline, type EditorialTimeline } from "./timeline.ts";
import { assessCampaignBrandGuardrails } from "./campaign-brand-guardrails.ts";
import { readCampaignVariantPlan } from "./campaign-variant-planner.ts";

export type CampaignPreflightSeverity = "error" | "warning";
export interface CampaignPreflightFinding {
  code: string;
  severity: CampaignPreflightSeverity;
  message: string;
}
export interface CampaignDeliveryPreflight {
  passed: boolean;
  canApprove: boolean;
  canRender: boolean;
  findings: CampaignPreflightFinding[];
  videoClipCount: number;
  audioClipCount: number;
  captionClipCount: number;
}

/**
 * Deterministic delivery gate for a compiled campaign-format timeline.
 * It checks structural evidence only; it does not claim visual quality,
 * rights clearance, or a completed render.
 */
export function assessCampaignDeliveryPreflight(
  timeline: EditorialTimeline
): CampaignDeliveryPreflight {
  const findings: CampaignPreflightFinding[] = [];
  if (!timeline || typeof timeline !== "object") {
    throw new Error("A campaign timeline is required for delivery preflight.");
  }
  const delivery = timeline.metadata?.campaignDelivery as {
    width?: number;
    height?: number;
    review?: { status?: string };
    export?: { renderReady?: boolean };
  } | undefined;
  if (!delivery) {
    findings.push({ code: "campaign_manifest_missing", severity: "error", message: "This timeline has no compiled campaign delivery manifest." });
  }
  const validation = validateTimeline(timeline);
  if (!validation.valid) {
    findings.push({ code: "timeline_invalid", severity: "error", message: validation.issues[0]?.message || "Timeline validation failed." });
  }
  if (delivery && (timeline.width !== delivery.width || timeline.height !== delivery.height)) {
    findings.push({ code: "canvas_mismatch", severity: "error", message: "Timeline canvas dimensions do not match the campaign delivery target." });
  }
  const videoTracks = timeline.tracks.filter(track => track.kind === "video" && track.enabled !== false);
  const videoClips = videoTracks.flatMap(track => track.clips.filter(clip => clip.enabled !== false));
  const audioClips = timeline.tracks.filter(track => track.kind === "audio" && track.enabled !== false).flatMap(track => track.clips.filter(clip => clip.enabled !== false));
  const captionClips = timeline.tracks.filter(track => track.kind === "caption" && track.enabled !== false).flatMap(track => track.clips.filter(clip => clip.enabled !== false));
  if (videoClips.length === 0) {
    findings.push({ code: "video_missing", severity: "error", message: "Add at least one enabled video clip before approving this campaign format." });
  }
  if (videoClips.some(clip => typeof clip.assetId !== "string" || !clip.assetId.trim())) {
    findings.push({ code: "video_source_missing", severity: "error", message: "Every enabled video clip must reference a source asset." });
  }
  if (audioClips.length === 0) {
    findings.push({ code: "audio_not_reviewed", severity: "warning", message: "No enabled audio clips were found. Confirm that silence is intentional or add approved audio." });
  }
  if (captionClips.length === 0) {
    findings.push({ code: "captions_not_reviewed", severity: "warning", message: "No enabled caption clips were found. Confirm whether captions are required for this destination." });
  }
  const variantPlan = readCampaignVariantPlan(timeline.metadata);
  const variantReview = timeline.metadata?.campaignVariantReview as { status?: string } | undefined;
  if (variantPlan && variantReview?.status !== "reviewed") {
    findings.push({ code: "campaign_variants_review_pending", severity: "warning", message: "Channel-specific campaign drafts require explicit human review before campaign approval." });
  }
  const brandGuardrails = assessCampaignBrandGuardrails(timeline.metadata);
  if (brandGuardrails.configured) {
    for (const item of brandGuardrails.findings) findings.push({ code: item.code, severity: item.severity, message: item.message });
  }
  if (delivery?.review?.status !== "approved") {
    findings.push({ code: "editorial_review_pending", severity: "warning", message: "Framing and safe areas still require an editor's approval." });
  }
  const hasErrors = findings.some(item => item.severity === "error");
  const approved = delivery?.review?.status === "approved";
  return {
    passed: !hasErrors,
    canApprove: !hasErrors && !approved,
    canRender: !hasErrors && approved,
    findings,
    videoClipCount: videoClips.length,
    audioClipCount: audioClips.length,
    captionClipCount: captionClips.length
  };
}
