import { validateSeriesProductionPlan, type SeriesProductionPlan } from "./series-production";
import { auditSeriesContinuity, type SeriesContinuityAudit } from "./series-continuity-audit";
import { auditSeriesShotReadiness, type SeriesShotReadinessAudit } from "./series-shot-readiness-audit";
import { buildProductionReadinessReport, type ProductionReadinessReport, type ProductionCheckEvidence } from "./production-readiness";

export type SeriesProductionPreflight = {
  schemaVersion: 1;
  report: ProductionReadinessReport;
  continuity: SeriesContinuityAudit | null;
  shots: SeriesShotReadinessAudit | null;
  sequenceIssues: string[];
  planningOnly: true;
  providerSubmitted: false;
  creditsReserved: false;
  mediaRendered: false;
  publicationApproved: false;
};

const notRun = (summary: string): ProductionCheckEvidence => ({ status: "not_run", summary });

/**
 * Combines deterministic planning evidence for a series into the eight-gate
 * production readiness report. It deliberately does not infer source-media,
 * rights, caption, audio or delivery approval from a storyboard.
 */
export function buildSeriesProductionPreflight(plan: SeriesProductionPlan): SeriesProductionPreflight {
  let sequenceValid = false;
  let sequenceIssues: string[] = [];
  let continuity: SeriesContinuityAudit | null = null;
  let shots: SeriesShotReadinessAudit | null = null;

  try {
    const validation = validateSeriesProductionPlan(plan);
    sequenceValid = validation.valid;
    sequenceIssues = validation.issues;
  } catch (error) {
    sequenceIssues = [error instanceof Error ? error.message : "Series structure could not be validated."];
  }

  const checks: ProductionReadinessReport["checks"] = [];
  const evidence: Record<string, ProductionCheckEvidence> = {
    sequence: sequenceValid
      ? { status: "passed", summary: "Series, episode, scene and shot structure passed validation." }
      : { status: "blocked", summary: "Series structure must be repaired before production review.", findings: sequenceIssues.map((detail, index) => ({ code: "SERIES_STRUCTURE_" + (index + 1), detail })) },
    source_media: notRun("No source-media integrity receipt was supplied to this planning audit."),
    shot_capability: notRun("Shot capability evidence is unavailable until every shot has complete direction and compatible engine selection."),
    continuity: notRun("Continuity evidence is unavailable until a story bible and shot bindings are audited."),
    rights: notRun("Rights, likeness and asset permissions require explicit evidence; a storyboard cannot establish consent."),
    captions: notRun("Caption and localization evidence has not been supplied."),
    audio: notRun("Audio quality and accessibility evidence has not been supplied."),
    delivery: notRun("Export specification and delivery evidence has not been supplied.")
  };

  if (sequenceValid) {
    try {
      continuity = auditSeriesContinuity(plan);
      shots = auditSeriesShotReadiness(plan);

      const continuityStatus = continuity.blockerCount > 0 ? "blocked"
        : continuity.warningCount > 0 || !continuity.storyBibleEntryCount || !continuity.shotCount ? "review"
        : "passed";
      evidence.continuity = {
        status: continuityStatus,
        summary: continuityStatus === "passed"
          ? "Story-bible references are structurally linked across the planned shots."
          : "Continuity needs review: " + continuity.blockerCount + " blockers, " + continuity.warningCount + " warnings.",
        findings: continuity.issues.slice(0, 30).map(issue => ({ code: issue.code, detail: issue.detail }))
      };

      const shotStatus = shots.blockerCount > 0 ? "blocked"
        : shots.readyShotCount === shots.shotCount && shots.shotCount > 0 ? "passed"
        : "review";
      evidence.shot_capability = {
        status: shotStatus,
        summary: shots.shotCount
          ? shots.readyShotCount + " of " + shots.shotCount + " shots meet the current creative-direction readiness threshold."
          : "No planned shots are available for capability review.",
        findings: shots.issues.slice(0, 30).map(issue => ({ code: issue.code, detail: issue.detail }))
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Planning audit could not be completed.";
      evidence.continuity = { status: "blocked", summary: detail, findings: [{ code: "CONTINUITY_AUDIT_FAILED", detail }] };
      evidence.shot_capability = { status: "blocked", summary: detail, findings: [{ code: "SHOT_AUDIT_FAILED", detail }] };
    }
  }

  const report = buildProductionReadinessReport({ checks: evidence });
  return {
    schemaVersion: 1,
    report,
    continuity,
    shots,
    sequenceIssues,
    planningOnly: true,
    providerSubmitted: false,
    creditsReserved: false,
    mediaRendered: false,
    publicationApproved: false
  };
}
