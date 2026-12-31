import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { prepareCreativeCorrectionApproval } from "../creative-correction-approval.mjs";

const stableJson = value => {
 if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
 if (value && typeof value === "object") return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + stableJson(value[key])).join(",") + "}";
 return JSON.stringify(value);
};
const digest = value => createHash("sha256").update(stableJson(value)).digest("hex");
function fixture() {
 const timeline = {
  id: "timeline-1", projectId: "project-1", revision: 8,
  tracks: [{ id: "picture", enabled: true, clips: [{
   id: "clip-1", assetId: "asset-1", enabled: true,
   timelineStart: { value: 10, rate: 1 }, duration: { value: 20, rate: 1 },
   sourceRange: { start: { value: 0, rate: 1 }, duration: { value: 20, rate: 1 } }
  }] }]
 };
 const plan = {
  schemaVersion: 1, timelineRevision: 8, sourceAssetId: "asset-1",
  kind: "inspect_black_interval", title: "Review black interval",
  evidence: {
   code: "SUSTAINED_BLACK_FRAME", severity: "warning", assetId: "asset-1", clipId: "clip-1", trackId: "picture",
   sourceRange: { startSeconds: 2, endSeconds: 4 },
   timelineRange: { startSeconds: 12, endSeconds: 14, startFrame: 288, endFrame: 336 }
  },
  executionMode: "proposal_only", mutations: [], requiresHumanApproval: true, reinspectionRequired: true
 };
 plan.planFingerprint = digest(plan);
 const approval = { actorId: "user-1", approvalId: "approval-1", approvedAt: "2026-12-31T10:00:00.000Z" };
 return { timeline, plan, approval };
}
test("approval preflight binds an approval receipt to exact plan, actor, asset, clip and revision", () => {
 const { timeline, plan, approval } = fixture();
 const result = prepareCreativeCorrectionApproval({ plan, timeline, approval });
 assert.equal(result.status, "approval_preflight_passed");
 assert.equal(result.receipt.executionMode, "approval_record_only");
 assert.equal(result.receipt.executionAuthorized, false);
 assert.deepEqual(result.mutations, []);
 assert.equal(result.receipt.timelineRevision, 8);
 assert.equal(result.receipt.clipId, "clip-1");
 assert.match(result.receiptFingerprint, /^[a-f0-9]{64}$/);
});
test("rejects a stale timeline revision", () => {
 const { timeline, plan, approval } = fixture();
 timeline.revision++;
 const result = prepareCreativeCorrectionApproval({ plan, timeline, approval });
 assert.equal(result.code, "CORRECTION_TIMELINE_REVISION_STALE");
});
test("rejects proposal tampering even when the original fingerprint is retained", () => {
 const { timeline, plan, approval } = fixture();
 plan.action = "silently replace the clip";
 const result = prepareCreativeCorrectionApproval({ plan, timeline, approval });
 assert.equal(result.code, "CORRECTION_PROPOSAL_FINGERPRINT_MISMATCH");
});
test("rejects proposals containing executable mutations or missing human approval", () => {
 const { timeline, plan, approval } = fixture();
 plan.mutations = [{ operation: "delete_clip" }];
 plan.planFingerprint = digest(Object.fromEntries(Object.entries(plan).filter(([key]) => key !== "planFingerprint")));
 const result = prepareCreativeCorrectionApproval({ plan, timeline, approval });
 assert.equal(result.code, "CORRECTION_PROPOSAL_NOT_APPROVABLE");
});
test("rejects changed or ambiguous clip identity", () => {
 const { timeline, plan, approval } = fixture();
 timeline.tracks[0].clips[0].assetId = "asset-2";
 assert.equal(prepareCreativeCorrectionApproval({ plan, timeline, approval }).code, "CORRECTION_TARGET_ASSET_CHANGED");
 timeline.tracks[0].clips[0].assetId = "asset-1";
 timeline.tracks.push({ id: "duplicate", enabled: true, clips: [structuredClone(timeline.tracks[0].clips[0])] });
 assert.equal(prepareCreativeCorrectionApproval({ plan, timeline, approval }).code, "CORRECTION_TARGET_NOT_UNIQUE");
});
test("rejects changed track placement and evidence intervals outside the target clip", () => {
 const { timeline, plan, approval } = fixture();
 timeline.tracks[0].id = "different-track";
 assert.equal(prepareCreativeCorrectionApproval({ plan, timeline, approval }).code, "CORRECTION_TARGET_TRACK_CHANGED");
 timeline.tracks[0].id = "picture";
 plan.evidence.timelineRange.endSeconds = 99;
 plan.planFingerprint = digest(Object.fromEntries(Object.entries(plan).filter(([key]) => key !== "planFingerprint")));
 assert.equal(prepareCreativeCorrectionApproval({ plan, timeline, approval }).code, "CORRECTION_EVIDENCE_OUTSIDE_TARGET");
});
test("requires bounded actor identity and timezone-qualified approval time", () => {
 const { timeline, plan, approval } = fixture();
 assert.equal(prepareCreativeCorrectionApproval({ plan, timeline, approval: { ...approval, actorId: " " } }).code, "CORRECTION_APPROVAL_IDENTITY_REQUIRED");
 assert.equal(prepareCreativeCorrectionApproval({ plan, timeline, approval: { ...approval, approvedAt: "2026-12-31T10:00:00" } }).code, "CORRECTION_APPROVAL_TIMESTAMP_INVALID");
});
test("never claims execution authorization or media improvement", () => {
 const { timeline, plan, approval } = fixture();
 const result = prepareCreativeCorrectionApproval({ plan, timeline, approval });
 assert.equal(result.executionAuthorized, false);
 assert.equal(result.receipt.requiresSeparateExecutionAuthorization, true);
 assert.ok(result.limitations.some(item => item.includes("does not alter or execute")));
});
