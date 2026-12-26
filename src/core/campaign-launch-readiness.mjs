import { auditCampaignCopy } from "./campaign-copy-compliance.ts";

const record = value => Boolean(value && typeof value === "object" && !Array.isArray(value));
const clean = value => typeof value === "string" ? value.trim() : "";
const validTrackingLink = item => {
  if (!record(item)) return false;
  const channel = clean(item.channel), template = clean(item.template);
  if (!channel || !template || typeof item.url !== "string") return false;
  try {
    const url = new URL(item.url);
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
    const ipLiteral = hostname.startsWith("[") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname);
    const localHost = hostname === "localhost" || hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") || hostname.endsWith(".internal");
    return url.protocol === "https:" && !url.username && !url.password &&
      Boolean(hostname) && !ipLiteral && !localHost;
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
  if (trackingLinks.length > 200) throw new RangeError("Campaign launch readiness accepts at most 200 tracking links.");
  const outputs = pack.outputs.filter(item => record(item) && record(item.template));
  const audit = auditCampaignCopy(pack);
  const required = new Set(outputs.map(item => key({
    channel: item.template.channel, template: item.template.name
  })));
  const supplied = new Map();
  for (const link of trackingLinks.filter(validTrackingLink)) {
    const itemKey = key(link);
    if (!supplied.has(itemKey)) supplied.set(itemKey, new Set());
    supplied.get(itemKey).add(new URL(link.url).toString());
  }
  const ambiguousCount = [...required].filter(item => (supplied.get(item)?.size || 0) > 1).length;
  const trackedCount = [...required].filter(item => supplied.get(item)?.size === 1).length;
  const trackingComplete = required.size > 0 && trackedCount === required.size && ambiguousCount === 0;
  const trackingStarted = trackingLinks.length > 0;
  const invalidCount = trackingLinks.filter(link => !validTrackingLink(link)).length;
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
        ? trackedCount + " of " + required.size + " deliverables have unambiguous public HTTPS tracking links."
        : trackedCount + " of " + required.size + " deliverables have one unambiguous public HTTPS tracking link; " +
          ambiguousCount + " deliverable(s) have conflicting links and " + invalidCount +
          " supplied link(s) are invalid or local-only. Resolve these before launch."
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
