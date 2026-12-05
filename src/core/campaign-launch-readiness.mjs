import { auditCampaignCopy } from "./campaign-copy-compliance.ts";

const record = value => Boolean(value && typeof value === "object" && !Array.isArray(value));
const clean = value => typeof value === "string" ? value.trim() : "";
const validTrackingLink = item => {
  if (!record(item)) return false;
  const channel = clean(item.channel), template = clean(item.template);
  if (!channel || !template || typeof item.url !== "string") return false;
  try {
    const url = new URL(item.url);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch { return false; }
};
const key = item => JSON.stringify([clean(item.channel).toLowerCase(), clean(item.template).toLowerCase()]);

/**
 * Produces an advisory campaign pre-flight checklist.
 * This function never approves, schedules, submits, spends credits or publishes.
 */
export function buildCampaignLaunchReadiness({ pack, trackingLinks = [] } = {}) {
  if (!record(pack) || pack.packType !== "executive_visuals_campaign_delivery" ||
      !record(pack.campaign) || !Array.isArray(pack.outputs)) {
    throw new TypeError("A valid campaign delivery pack is required.");
  }
  if (!Array.isArray(trackingLinks)) throw new TypeError("Tracking links must be an array.");
  const outputs = pack.outputs.filter(item => record(item) && record(item.template));
  const audit = auditCampaignCopy(pack);
  const required = new Set(outputs.map(item => key({
    channel: item.template.channel, template: item.template.name
  })));
  const supplied = new Set(trackingLinks.filter(validTrackingLink).map(key));
  const trackedCount = [...required].filter(item => supplied.has(item)).length;
  const trackingComplete = required.size > 0 && trackedCount === required.size;
  const trackingStarted = supplied.size > 0;
  const gates = [
    {
      id: "deliverables", label: "Channel deliverables",
      status: outputs.length > 0 ? "complete" : "blocked",
      detail: outputs.length + " valid channel deliverable(s) are included in the production handoff."
    },
    {
      id: "copy", label: "Brand & copy pre-flight",
      status: audit.blockerCount > 0 ? "blocked" : audit.warningCount > 0 ? "review_required" : "complete",
      detail: audit.blockerCount + " blocker(s), " + audit.warningCount + " substantiation review(s), " + audit.infoCount + " advisory note(s)."
    },
    {
      id: "tracking", label: "Channel measurement links",
      status: trackingComplete ? "complete" : trackingStarted ? "review_required" : "not_started",
      detail: trackingComplete
        ? trackedCount + " of " + required.size + " deliverables have HTTPS tracking links."
        : trackedCount + " of " + required.size + " deliverables have matching HTTPS tracking links. Build links for every channel before launch."
    },
    {
      id: "rights", label: "Rights, claims & platform rules",
      status: "review_required",
      detail: "Confirm footage, music, likeness, voice, trademarks, disclosures, accessibility and platform policies. These checks cannot be verified automatically."
    },
    {
      id: "approval", label: "Authorized human approval",
      status: "review_required",
      detail: "An authorized reviewer must approve the final creative, evidence and each channel adaptation. This checklist never grants publication approval."
    }
  ];
  const blockerCount = gates.filter(item => item.status === "blocked").length;
  const completeCount = gates.filter(item => item.status === "complete").length;
  return Object.freeze({
    status: blockerCount ? "blocked" : "ready_for_human_review",
    completeCount, blockerCount, gates,
    canProceedToHumanReview: blockerCount === 0,
    canPublish: false
  });
}
