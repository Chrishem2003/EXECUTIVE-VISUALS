import { createHash, timingSafeEqual } from "node:crypto";

const stableJson = value => {
 if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
 if (value && typeof value === "object") return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + stableJson(value[key])).join(",") + "}";
 return JSON.stringify(value);
};
const digest = value => createHash("sha256").update(stableJson(value)).digest("hex");
const text = (value, label, max = 256) => {
 if (typeof value !== "string" || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) throw new TypeError(label + " must be a non-empty, bounded text value.");
 return value.trim();
};
const seconds = value => {
 const number = Number(value?.value), rate = Number(value?.rate);
 return Number.isFinite(number) && Number.isFinite(rate) && rate > 0 ? number / rate : null;
};

/**
 * Creates a server-verifiable approval envelope after revalidating the
 * exact proposal against the current timeline. It deliberately does not
 * execute an edit command or mutate the timeline; execution requires a
 * separate confirmation through the revision-checked correction executor.
 */
export function prepareCreativeCorrectionApproval({ plan, timeline, approval } = {}) {
 const reject = (code, message) => ({ status: "rejected", code, message, executionAuthorized: false, mutations: [] });
 if (!plan || typeof plan !== "object" || Array.isArray(plan) || !timeline || typeof timeline !== "object" || Array.isArray(timeline)) {
  return reject("CORRECTION_APPROVAL_INPUT_REQUIRED", "A correction proposal and current timeline are required.");
 }
 if (plan.schemaVersion !== 1 || plan.executionMode !== "proposal_only" || plan.requiresHumanApproval !== true || plan.reinspectionRequired !== true || !Array.isArray(plan.mutations) || plan.mutations.length !== 0) {
  return reject("CORRECTION_PROPOSAL_NOT_APPROVABLE", "Only an unchanged, human-review proposal with no embedded mutations can be approved.");
 }
 const suppliedFingerprint = plan.planFingerprint;
 if (typeof suppliedFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(suppliedFingerprint)) {
  return reject("CORRECTION_PROPOSAL_FINGERPRINT_INVALID", "The proposal fingerprint is missing or malformed.");
 }
 const unsignedPlan = { ...plan };
 delete unsignedPlan.planFingerprint;
 const actualFingerprint = digest(unsignedPlan);
 const supplied = Buffer.from(suppliedFingerprint, "hex"), actual = Buffer.from(actualFingerprint, "hex");
 if (supplied.length !== actual.length || !timingSafeEqual(supplied, actual)) {
  return reject("CORRECTION_PROPOSAL_FINGERPRINT_MISMATCH", "The proposal changed after it was generated; regenerate the quality proposal before approval.");
 }
 if (!Number.isSafeInteger(timeline.revision) || timeline.revision < 0 || !Number.isSafeInteger(plan.timelineRevision) || plan.timelineRevision !== timeline.revision) {
  return reject("CORRECTION_TIMELINE_REVISION_STALE", "The timeline has changed since this proposal was created. Re-run quality analysis against the latest revision.");
 }
 let actorId, approvalId, approvedAt;
 try {
  actorId = text(approval?.actorId, "Approving actor ID");
  approvalId = text(approval?.approvalId, "Approval ID", 128);
  approvedAt = text(approval?.approvedAt, "Approval timestamp", 64);
 } catch (error) {
  return reject("CORRECTION_APPROVAL_IDENTITY_REQUIRED", error.message);
 }
 if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(approvedAt) || !Number.isFinite(Date.parse(approvedAt))) {
  return reject("CORRECTION_APPROVAL_TIMESTAMP_INVALID", "Approval time must be an ISO-8601 timestamp with an explicit timezone.");
 }
 const evidence = plan.evidence;
 let sourceAssetId, clipId;
 try {
  sourceAssetId = text(plan.sourceAssetId, "Source asset ID");
  clipId = text(evidence?.clipId, "Target clip ID");
 } catch (error) {
  return reject("CORRECTION_TARGET_INVALID", error.message);
 }
 if (evidence?.assetId !== sourceAssetId) return reject("CORRECTION_ASSET_IDENTITY_MISMATCH", "The proposal evidence does not identify its declared source asset.");
 if (!Array.isArray(timeline.tracks) || timeline.tracks.length > 200) return reject("CORRECTION_TIMELINE_INVALID", "The current timeline is missing or exceeds supported track limits.");
 const matches = [];
 for (const track of timeline.tracks) {
  if (!track || track.enabled === false || !Array.isArray(track.clips)) continue;
  for (const clip of track.clips) {
   if (clip?.id === clipId) matches.push({ track, clip });
  }
 }
 if (matches.length !== 1) return reject("CORRECTION_TARGET_NOT_UNIQUE", "The target clip must exist exactly once in the current timeline.");
 const { track, clip } = matches[0];
 if (clip.enabled === false || clip.assetId !== sourceAssetId) return reject("CORRECTION_TARGET_ASSET_CHANGED", "The target clip is disabled or no longer references the approved source asset.");
 if (evidence.trackId && evidence.trackId !== track.id) return reject("CORRECTION_TARGET_TRACK_CHANGED", "The target clip has moved to a different track since the proposal was created.");
 const clipStart = seconds(clip.timelineStart), clipDuration = seconds(clip.duration);
 const sourceStart = seconds(clip.sourceRange?.start), sourceDuration = seconds(clip.sourceRange?.duration);
 const sourceRange = evidence.sourceRange, timelineRange = evidence.timelineRange;
 if (![clipStart, clipDuration, sourceStart, sourceDuration, sourceRange?.startSeconds, sourceRange?.endSeconds, timelineRange?.startSeconds, timelineRange?.endSeconds].every(Number.isFinite) ||
  clipDuration <= 0 || sourceDuration <= 0 || sourceRange.startSeconds < sourceStart - 0.000001 ||
  sourceRange.endSeconds > sourceStart + sourceDuration + 0.000001 ||
  timelineRange.startSeconds < clipStart - 0.000001 ||
  timelineRange.endSeconds > clipStart + clipDuration + 0.000001 ||
  timelineRange.endSeconds <= timelineRange.startSeconds) {
  return reject("CORRECTION_EVIDENCE_OUTSIDE_TARGET", "The proposal's source or timeline interval no longer fits inside the target clip.");
 }
 let timelineId, projectId, trackId;
 try { timelineId = text(timeline.id, "Timeline ID"); projectId = text(timeline.projectId, "Project ID"); trackId = text(track.id, "Target track ID"); }
 catch (error) { return reject("CORRECTION_TIMELINE_IDENTITY_INVALID", error.message); }
 const receipt = {
  schemaVersion: 1,
  approvalId,
  actorId,
  approvedAt: new Date(Date.parse(approvedAt)).toISOString(),
  planFingerprint: suppliedFingerprint,
  timelineId,
  projectId,
  timelineRevision: timeline.revision,
  sourceAssetId,
  trackId,
  clipId,
  evidenceDigest: digest(evidence),
  executionMode: "approval_record_only",
  executionAuthorized: false,
  mutations: [],
  requiresSeparateExecutionAuthorization: true,
  reinspectionRequired: true
 };
 return {
  status: "approval_preflight_passed",
  receipt,
  receiptFingerprint: digest(receipt),
  executionAuthorized: false,
  mutations: [],
  limitations: [
   "This records a verified human approval envelope only; it does not alter or execute the timeline.",
   "The server executor currently supports only reviewed black-tail trimming and conservative gain reduction on mapped audio-track clips; other proposal recipes remain review-only.",
   "Every execution rechecks the exact revision and asset, writes a typed undoable history operation with workspace compare-and-swap, and still requires fresh equivalent media analysis before a finding can be considered resolved.",
   "Approval is not proof that a proposed correction is editorially correct or that media quality improved."
  ]
 };
}
