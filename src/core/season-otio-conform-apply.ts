import type { SeasonEditAssembly } from "./season-edit-assembly.ts";
import { buildSeasonOpenTimelineIO, type SeasonOpenTimelineIO } from "./season-open-timeline-io.ts";
import { reconcileSeasonOpenTimelineIO } from "./season-open-timeline-reconciliation.ts";
import { buildSeasonOtioConformPlan, type SeasonOtioConformPlan } from "./season-otio-conform-plan.ts";

export type SeasonOtioConformApproval = {
  approvalId: string;
  approvedBy: string;
  approvedAt: string;
  sourceRevisionToken: string;
  approvedActionIds: string[];
};

export type SeasonOtioConformApplication = {
  timeline: SeasonOpenTimelineIO;
  approvalId: string;
  approvedBy: string;
  appliedActionIds: string[];
  appliedInMemory: true;
  sourceMutated: false;
  persisted: false;
  mediaImported: false;
  providerSubmitted: false;
  creditsReserved: false;
  publicationApproved: false;
};

type JsonObject = Record<string, unknown>;
const object = (value: unknown): JsonObject | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : null;
const nonBlank = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

function shotIdOf(value: unknown): string | null {
  const clip = object(value);
  if (!clip) return null;
  const metadata = object(clip.metadata);
  const custom = object(metadata?.executive_visuals);
  if (nonBlank(custom?.shotId)) return custom.shotId;
  const name = typeof clip.name === "string" ? clip.name : "";
  return name.match(/\[EVSHOT:([A-Za-z0-9._:-]{1,128})\]$/)?.[1] ?? null;
}

function pictureTrack(value: unknown): JsonObject {
  const root = object(value);
  const tracks = object(root?.tracks);
  const children = Array.isArray(tracks?.children) ? tracks.children : [];
  const matches = children.filter(raw => {
    const track = object(raw);
    const metadata = object(track?.metadata);
    const custom = object(metadata?.executive_visuals);
    return custom?.lane === "picture" || (track?.kind === "Video" && track?.name === "Picture — offline planned shots");
  });
  if (matches.length !== 1) throw new Error("The timeline must contain exactly one identifiable picture track.");
  const track = object(matches[0]);
  if (!track || !Array.isArray(track.children)) throw new Error("The imported picture track has no clip sequence.");
  return track;
}

/**
 * Apply an explicitly approved conform only to a detached in-memory OTIO copy.
 * Authentication, approval-record persistence and the final database write
 * belong to the calling server boundary and are intentionally not performed here.
 */
export function applyApprovedSeasonOtioConformInMemory(
  assembly: SeasonEditAssembly,
  input: unknown,
  plan: SeasonOtioConformPlan,
  approval: SeasonOtioConformApproval
): SeasonOtioConformApplication {
  if (!assembly || assembly.kind !== "executive_visuals.season_edit_assembly") {
    throw new TypeError("A valid season edit assembly is required.");
  }
  if (!plan || plan.kind !== "executive_visuals.season_otio_conform_plan"
    || plan.schemaVersion !== 1 || !Array.isArray(plan.actions) || !Array.isArray(plan.blockers)) {
    throw new TypeError("A valid season OTIO conform plan is required.");
  }
  if (!plan.eligibleForApproval || !plan.sourceRevisionVerified || plan.blockers.length) {
    throw new Error("The conform plan is blocked and cannot be applied.");
  }
  if (!plan.actions.length || plan.actionCount !== plan.actions.length) {
    throw new Error("The conform plan has no actionable changes or an inconsistent action count.");
  }
  if (!approval || !nonBlank(approval.approvalId) || !nonBlank(approval.approvedBy)
    || !nonBlank(approval.approvedAt) || !nonBlank(approval.sourceRevisionToken)
    || !Array.isArray(approval.approvedActionIds)) {
    throw new TypeError("A complete, explicit conform approval record is required.");
  }
  const approvedAt = Date.parse(approval.approvedAt);
  if (!Number.isFinite(approvedAt)) throw new Error("The conform approval timestamp is invalid.");
  if (approval.sourceRevisionToken !== assembly.sourceRevisionToken) {
    throw new Error("The approval belongs to a different source revision.");
  }

  const report = reconcileSeasonOpenTimelineIO(assembly, input);
  const currentPlan = buildSeasonOtioConformPlan(report);
  if (report.sourceRevisionMatches !== true || !currentPlan.eligibleForApproval
    || JSON.stringify(currentPlan) !== JSON.stringify(plan)) {
    throw new Error("The imported timeline or source plan changed after conform review. Rebuild the plan and obtain fresh approval.");
  }

  const actionIds = plan.actions.map(action => action.id);
  if (new Set(actionIds).size !== actionIds.length) throw new Error("The conform plan contains duplicate action identities.");
  const approvedIds = new Set(approval.approvedActionIds);
  if (approvedIds.size !== approval.approvedActionIds.length
    || approvedIds.size !== actionIds.length || actionIds.some(id => !approvedIds.has(id))) {
    throw new Error("Every conform action must be explicitly approved exactly once.");
  }
  if (plan.actions.some(action => action.kind !== "restore_missing_shot" && action.kind !== "conform_shot_timing")) {
    throw new Error("This conform plan contains an action that requires manual editorial reconstruction.");
  }

  const importedTrack = pictureTrack(input);
  const importedChildren = importedTrack.children as unknown[];
  const importedById = new Map<string, JsonObject>();
  for (const raw of importedChildren) {
    const id = shotIdOf(raw);
    const clip = object(raw);
    if (!id || !clip) throw new Error("The picture track contains an unmapped clip; automatic conform is blocked.");
    importedById.set(id, clip);
  }

  const firstClip = object(importedChildren[0]);
  const clipSchema = firstClip?.OTIO_SCHEMA === "Clip.1" ? "Clip.1" : "Clip.2";
  const canonical = buildSeasonOpenTimelineIO(assembly, { clipSchema });
  const canonicalTrack = pictureTrack(canonical);
  const canonicalChildren = canonicalTrack.children as unknown[];
  const canonicalById = new Map<string, JsonObject>();
  for (const raw of canonicalChildren) {
    const id = shotIdOf(raw);
    const clip = object(raw);
    if (!id || !clip) throw new Error("The canonical season sequence contains an invalid shot identity.");
    canonicalById.set(id, clip);
  }

  const restoreIds = new Set(plan.actions.filter(action => action.kind === "restore_missing_shot").map(action => action.shotId));
  const expectedIds = [...canonicalById.keys()];
  const finalChildren: JsonObject[] = [];
  for (const id of expectedIds) {
    const current = importedById.get(id);
    const expected = canonicalById.get(id);
    if (!expected) throw new Error("The canonical season sequence is incomplete.");
    if (!current && !restoreIds.has(id)) {
      throw new Error("Shot " + id + " is missing but has no approved restoration action.");
    }
    const clip = current ? JSON.parse(JSON.stringify(current)) as JsonObject : JSON.parse(JSON.stringify(expected)) as JsonObject;
    const range = object(clip.source_range);
    const expectedRange = object(expected.source_range);
    const expectedDuration = object(expectedRange?.duration);
    if (!range || !expectedDuration || typeof expectedDuration.value !== "number"
      || typeof expectedDuration.rate !== "number") {
      throw new Error("Shot " + id + " has invalid source timing and cannot be conformed.");
    }
    const duration = object(range.duration);
    if (!duration) throw new Error("Shot " + id + " has no editable source duration.");
    range.duration = { ...duration, value: expectedDuration.value, rate: expectedDuration.rate };
    const clipMetadata = object(clip.metadata) ?? {};
    const currentIdentity = object(clipMetadata.executive_visuals) ?? {};
    const expectedMetadata = object(expected.metadata) ?? {};
    const expectedIdentity = object(expectedMetadata.executive_visuals) ?? {};
    clipMetadata.executive_visuals = {
      ...expectedIdentity,
      ...currentIdentity,
      recordStartFrame: expectedIdentity.recordStartFrame,
      recordEndFrameExclusive: expectedIdentity.recordEndFrameExclusive,
      masterFrameRate: expectedIdentity.masterFrameRate
    };
    clip.metadata = clipMetadata;
    finalChildren.push(clip);
  }

  if (finalChildren.length !== assembly.summary.totalShots) {
    throw new Error("The conformed picture track does not match the expected season shot count.");
  }

  const detached = JSON.parse(JSON.stringify(input)) as JsonObject;
  const detachedTrack = pictureTrack(detached);
  detachedTrack.children = finalChildren;
  const rootMeta = object(detached.metadata) ?? {};
  const rootIdentity = object(rootMeta.executive_visuals) ?? {};
  rootIdentity.lastConform = {
    approvalId: approval.approvalId,
    approvedBy: approval.approvedBy,
    approvedAt: new Date(approvedAt).toISOString(),
    sourceRevisionToken: assembly.sourceRevisionToken,
    actionIds: actionIds.slice(),
    appliedInMemory: true,
    persisted: false
  };
  rootMeta.executive_visuals = rootIdentity;
  detached.metadata = rootMeta;

  return {
    timeline: detached as unknown as SeasonOpenTimelineIO,
    approvalId: approval.approvalId,
    approvedBy: approval.approvedBy,
    appliedActionIds: actionIds,
    appliedInMemory: true,
    sourceMutated: false,
    persisted: false,
    mediaImported: false,
    providerSubmitted: false,
    creditsReserved: false,
    publicationApproved: false
  };
}
