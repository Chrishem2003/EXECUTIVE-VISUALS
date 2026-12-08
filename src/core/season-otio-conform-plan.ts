import type { SeasonOtioReconciliationReport, SeasonOtioReconciliationChange } from "./season-open-timeline-reconciliation.ts";

export type SeasonOtioConformAction = {
  id: string;
  kind: "restore_missing_shot" | "conform_shot_timing" | "review_disabled_shot" | "review_timeline_gap" | "review_unknown_clip" | "review_unmapped_clip" | "resolve_duplicate_shot";
  shotId?: string;
  expectedFrames?: number;
  importedFrames?: number;
  frameDelta?: number;
  expectedStartFrame?: number;
  importedStartFrame?: number;
  startFrameDelta?: number;
  requiresHumanDecision: boolean;
  automaticallyApplicable: false;
};

export type SeasonOtioConformPlan = {
  schemaVersion: 1;
  kind: "executive_visuals.season_otio_conform_plan";
  sourceRevisionMatches: boolean | null;
  sourceRevisionVerified: boolean;
  actionCount: number;
  actions: SeasonOtioConformAction[];
  blockers: string[];
  eligibleForApproval: boolean;
  approvalRequired: true;
  requiresHumanReview: true;
  executionMode: "preview_only";
  applied: false;
  mediaImported: false;
  providerSubmitted: false;
  creditsReserved: false;
  publicationApproved: false;
};

function actionId(kind: string, identity: string): string {
  return kind + ":" + identity;
}

function timingByShot(report: SeasonOtioReconciliationReport): Map<string, SeasonOtioReconciliationChange> {
  const changes = new Map<string, SeasonOtioReconciliationChange>();
  for (const change of [...report.durationChanges, ...report.reorderedShots]) {
    const current = changes.get(change.shotId);
    changes.set(change.shotId, current ? {
      ...current,
      frameDelta: change.frameDelta !== 0 ? change.frameDelta : current.frameDelta,
      importedFrames: change.frameDelta !== 0 ? change.importedFrames : current.importedFrames,
      startFrameDelta: change.startFrameDelta !== 0 ? change.startFrameDelta : current.startFrameDelta,
      importedStartFrame: change.startFrameDelta !== 0 ? change.importedStartFrame : current.importedStartFrame,
      importedIndex: change.importedIndex
    } : change);
  }
  return changes;
}

/**
 * Turn a read-only OTIO reconciliation report into a deterministic editorial
 * decision list. This never mutates a timeline or executes any conform action.
 */
export function buildSeasonOtioConformPlan(report: SeasonOtioReconciliationReport): SeasonOtioConformPlan {
  if (!report || report.schemaVersion !== 1 || !Array.isArray(report.missingShotIds)
    || !Array.isArray(report.durationChanges) || !Array.isArray(report.reorderedShots)
    || !Array.isArray(report.disabledShotIds) || !Array.isArray(report.gaps)) {
    throw new TypeError("A valid season OTIO reconciliation report is required.");
  }

  const actions: SeasonOtioConformAction[] = [];
  const blockers: string[] = [];
  const disabled = new Set(report.disabledShotIds);
  const timing = timingByShot(report);

  for (const shotId of report.missingShotIds) {
    if (disabled.has(shotId)) {
      actions.push({
        id: actionId("review_disabled_shot", shotId),
        kind: "review_disabled_shot",
        shotId,
        requiresHumanDecision: true,
        automaticallyApplicable: false
      });
      continue;
    }
    actions.push({
      id: actionId("restore_missing_shot", shotId),
      kind: "restore_missing_shot",
      shotId,
      requiresHumanDecision: false,
      automaticallyApplicable: false
    });
  }

  for (const [shotId, change] of timing) {
    if (disabled.has(shotId)) continue;
    actions.push({
      id: actionId("conform_shot_timing", shotId),
      kind: "conform_shot_timing",
      shotId,
      expectedFrames: change.expectedFrames,
      importedFrames: change.importedFrames,
      frameDelta: change.frameDelta,
      expectedStartFrame: change.expectedStartFrame,
      importedStartFrame: change.importedStartFrame,
      startFrameDelta: change.startFrameDelta,
      requiresHumanDecision: true,
      automaticallyApplicable: false
    });
  }

  for (const shotId of report.disabledShotIds) {
    if (report.missingShotIds.includes(shotId)) continue;
    actions.push({
      id: actionId("review_disabled_shot", shotId),
      kind: "review_disabled_shot",
      shotId,
      requiresHumanDecision: true,
      automaticallyApplicable: false
    });
  }

  report.gaps.forEach((gap, index) => actions.push({
    id: actionId("review_timeline_gap", String(index + 1)),
    kind: "review_timeline_gap",
    expectedStartFrame: gap.startFrame,
    importedStartFrame: gap.startFrame,
    expectedFrames: 0,
    importedFrames: gap.durationFrames,
    frameDelta: gap.durationFrames,
    requiresHumanDecision: true,
    automaticallyApplicable: false
  }));

  report.unknownClipIds.forEach((shotId, index) => actions.push({
    id: actionId("review_unknown_clip", shotId + ":" + index),
    kind: "review_unknown_clip",
    shotId,
    requiresHumanDecision: true,
    automaticallyApplicable: false
  }));

  report.unmappedClipNames.forEach((name, index) => actions.push({
    id: actionId("review_unmapped_clip", String(index + 1) + ":" + name),
    kind: "review_unmapped_clip",
    requiresHumanDecision: true,
    automaticallyApplicable: false
  }));

  report.duplicateShotIds.forEach((shotId, index) => actions.push({
    id: actionId("resolve_duplicate_shot", shotId + ":" + index),
    kind: "resolve_duplicate_shot",
    shotId,
    requiresHumanDecision: true,
    automaticallyApplicable: false
  }));

  if (!report.valid) blockers.push("The imported timeline has reconciliation errors that must be corrected.");
  if (report.sourceRevisionMatches !== true) blockers.push("The source revision is not verified; rebuild or explicitly re-review against the current season plan.");
  if (report.unknownClipIds.length) blockers.push("Unknown shot identities require manual resolution.");
  if (report.unmappedClipNames.length) blockers.push("Unmapped editor clips require manual identity assignment.");
  if (report.duplicateShotIds.length) blockers.push("Duplicate shot identities must be resolved.");
  if (report.gaps.length) blockers.push("Explicit timeline gaps require an editorial decision.");
  if (report.disabledShotIds.length) blockers.push("Disabled shots require an explicit keep, restore or remove decision.");

  const hasActions = actions.length > 0;
  return {
    schemaVersion: 1,
    kind: "executive_visuals.season_otio_conform_plan",
    sourceRevisionMatches: report.sourceRevisionMatches,
    sourceRevisionVerified: report.sourceRevisionMatches === true,
    actionCount: actions.length,
    actions,
    blockers,
    eligibleForApproval: hasActions && blockers.length === 0,
    approvalRequired: true,
    requiresHumanReview: true,
    executionMode: "preview_only",
    applied: false,
    mediaImported: false,
    providerSubmitted: false,
    creditsReserved: false,
    publicationApproved: false
  };
}
