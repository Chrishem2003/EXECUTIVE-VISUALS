import { validateSeriesProductionPlan, auditStoryBibleReferenceAssets, type SeriesProductionPlan, type StoryBibleReferenceAsset, type StoryBibleReferenceAudit } from "./series-production.ts";
import { auditSeriesContinuity, type SeriesContinuityAudit } from "./series-continuity-audit.ts";
import { auditSeriesShotReadiness, type SeriesShotReadinessAudit } from "./series-shot-readiness-audit.ts";
import { buildProductionReadinessReport, type ProductionReadinessReport, type ProductionCheckEvidence } from "./production-readiness.ts";

export type SeriesProductionPreflight = {
  schemaVersion: 1;
  report: ProductionReadinessReport;
  continuity: SeriesContinuityAudit | null;
  shots: SeriesShotReadinessAudit | null;
  referenceAssets: StoryBibleReferenceAudit | null;
  referenceAssetCatalogueAvailable: boolean;
  sequenceIssues: string[];
  planningOnly: true;
  providerSubmitted: false;
  creditsReserved: false;
  mediaRendered: false;
  publicationApproved: false;
};

export type SeriesProductionPreflightOptions = {
  /** True only after the selected private project's asset catalogue has loaded successfully. */
  assetCatalogueAvailable?: boolean;
  /** Minimal metadata from the selected private project's asset catalogue. */
  assets?: readonly StoryBibleReferenceAsset[];
  /** The exact selected private project; cross-project references fail closed. */
  projectId?: string;
};

const notRun = (summary: string): ProductionCheckEvidence => ({ status: "not_run", summary });

/**
 * Combines deterministic planning evidence and, when available, the selected
 * private project's asset catalogue into the production readiness report.
 * An unverified, missing, non-image or cross-project visual reference can
 * never be reported as a continuity pass.
 */
export function buildSeriesProductionPreflight(
  plan: SeriesProductionPlan,
  options: SeriesProductionPreflightOptions = {}
): SeriesProductionPreflight {
  let sequenceValid = false;
  let sequenceIssues: string[] = [];
  let continuity: SeriesContinuityAudit | null = null;
  let shots: SeriesShotReadinessAudit | null = null;
  let referenceAssets: StoryBibleReferenceAudit | null = null;

  try {
    const validation = validateSeriesProductionPlan(plan);
    sequenceValid = validation.valid;
    sequenceIssues = validation.issues;
  } catch (error) {
    sequenceIssues = [error instanceof Error ? error.message : "Series structure could not be validated."];
  }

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
      const referenceCount = (plan.storyBible?.entries || []).reduce((sum, entry) => sum + (entry.referenceAssetIds || []).length, 0);
      const catalogueAvailable = options.assetCatalogueAvailable === true
        && typeof options.projectId === "string" && options.projectId.trim().length > 0;
      if (catalogueAvailable) {
        referenceAssets = auditStoryBibleReferenceAssets(plan, options.assets || [], options.projectId);
      }

      const assetFindings: Array<{code:string;detail:string}> = [];
      if (referenceAssets) {
        for (const id of referenceAssets.missingAssetIds) assetFindings.push({code:"REFERENCE_ASSET_MISSING",detail:"Reference asset "+id+" is not available in the selected private project."});
        for (const id of referenceAssets.nonImageAssetIds) assetFindings.push({code:"REFERENCE_ASSET_NOT_IMAGE",detail:"Reference asset "+id+" is not an image and cannot be used as a visual identity reference."});
        for (const id of referenceAssets.crossProjectAssetIds) assetFindings.push({code:"REFERENCE_ASSET_CROSS_PROJECT",detail:"Reference asset "+id+" belongs to a different private project."});
      } else if (referenceCount > 0) {
        assetFindings.push({code:"REFERENCE_ASSET_CATALOGUE_UNAVAILABLE",detail:"Saved visual references exist, but the selected private project's asset catalogue has not been verified."});
      }

      const assetBlocked = Boolean(referenceAssets && !referenceAssets.valid);
      const assetUnverified = referenceCount > 0 && !referenceAssets;
      const continuityStatus = continuity.blockerCount > 0 || assetBlocked ? "blocked"
        : continuity.warningCount > 0 || !continuity.storyBibleEntryCount || !continuity.shotCount || assetUnverified ? "review"
        : "passed";
      evidence.continuity = {
        status: continuityStatus,
        summary: assetBlocked
          ? "Visual reference integrity failed. Repair missing, non-image or cross-project assets before production review."
          : assetUnverified
            ? "Saved visual references are not verified against the selected private project's asset catalogue."
            : continuityStatus === "passed"
              ? "Story-bible links and selected-project visual references passed structural integrity checks."
              : "Continuity needs review: " + continuity.blockerCount + " blockers, " + continuity.warningCount + " warnings.",
        findings: [
          ...continuity.issues.slice(0, 30).map(issue => ({ code: issue.code, detail: issue.detail })),
          ...assetFindings.slice(0, 30)
        ]
      };

      const shotStatus = shots.blockerCount > 0 ? "blocked" : "review";
      evidence.shot_capability = {
        status: shotStatus,
        summary: shots.shotCount
          ? shots.readyShotCount + " of " + shots.shotCount + " shots meet the creative-direction threshold. Engine compatibility remains unverified until a provider/model is selected."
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
    referenceAssets,
    referenceAssetCatalogueAvailable: options.assetCatalogueAvailable === true && Boolean(options.projectId),
    sequenceIssues,
    planningOnly: true,
    providerSubmitted: false,
    creditsReserved: false,
    mediaRendered: false,
    publicationApproved: false
  };
}
