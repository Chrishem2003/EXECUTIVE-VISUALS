import type { SeasonEditAssembly } from "./season-edit-assembly.ts";

export type SeasonOtioReconciliationChange = {
  shotId: string;
  episodeId: string;
  expectedFrames: number;
  importedFrames: number;
  frameDelta: number;
  expectedIndex: number;
  importedIndex: number;
  expectedStartFrame: number;
  importedStartFrame: number;
  startFrameDelta: number;
};

export type SeasonOtioReconciliationReport = {
  schemaVersion: 1;
  valid: boolean;
  hasChanges: boolean;
  masterFrameRate: number;
  sourceRevisionMatches: boolean | null;
  expectedShotCount: number;
  importedClipCount: number;
  matchedShotCount: number;
  missingShotIds: string[];
  unknownClipIds: string[];
  unmappedClipNames: string[];
  duplicateShotIds: string[];
  durationChanges: SeasonOtioReconciliationChange[];
  reorderedShots: SeasonOtioReconciliationChange[];
  disabledShotIds: string[];
  nameFallbackClipCount: number;
  gaps: Array<{startFrame:number;durationFrames:number}>;
  warnings: string[];
  issues: string[];
  requiresHumanReview: true;
  applied: false;
  mediaImported: false;
  providerSubmitted: false;
  creditsReserved: false;
  publicationApproved: false;
};

type JsonObject = Record<string, unknown>;
const object = (value: unknown): JsonObject | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : null;
const nonBlank = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const finitePositive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;
const frameCount = (duration: unknown, fps: number): number => {
  const range = object(duration);
  if (!range || !finitePositive(range.value) || !finitePositive(range.rate)) {
    throw new Error("Every imported picture clip must have a positive rational duration.");
  }
  const exact = range.value / range.rate * fps;
  const rounded = Math.round(exact);
  if (!Number.isSafeInteger(rounded) || rounded < 1 || Math.abs(exact - rounded) > 0.0001) {
    throw new Error("Imported clip duration must resolve to whole frames at the season master frame rate.");
  }
  return rounded;
};

/**
 * Compare an editor-returned OTIO timeline with the selected season assembly.
 * This is deliberately a review-only operation: it never mutates the series,
 * timeline, cloud project, source media, credits or publication state.
 */
export function reconcileSeasonOpenTimelineIO(
  assembly: SeasonEditAssembly,
  input: unknown
): SeasonOtioReconciliationReport {
  if (!assembly || assembly.kind !== "executive_visuals.season_edit_assembly") {
    throw new TypeError("A valid season edit assembly is required.");
  }
  const fps = assembly.masterFrameRate?.numerator;
  if (!Number.isInteger(fps) || fps < 1 || assembly.masterFrameRate.denominator !== 1) {
    throw new Error("The season master frame rate is invalid.");
  }
  const root = object(input);
  if (!root || root.OTIO_SCHEMA !== "Timeline.1") {
    throw new Error("The imported file must be an OpenTimelineIO Timeline.1 document.");
  }
  const rootMetadata = object(root.metadata);
  const rootIdentity = object(rootMetadata?.executive_visuals);
  const tracksRoot = object(root.tracks);
  const stackMetadata = object(tracksRoot?.metadata);
  const stackIdentity = object(stackMetadata?.executive_visuals);
  const importedSeries = object(rootIdentity?.series);
  const importedSeason = object(rootIdentity?.season);
  const revisionTokens = [rootIdentity?.sourceRevisionToken, stackIdentity?.sourceRevisionToken].filter(nonBlank);
  const sourceRevisionMatches = revisionTokens.length
    ? revisionTokens.every(token => token === assembly.sourceRevisionToken) && new Set(revisionTokens).size === 1
    : null;
  const identityIssues: string[] = [];
  const warnings: string[] = [];
  const validateIdentity = (values: unknown[], expected: string, mismatchMessage: string, missingMessage: string) => {
    const present = values.filter(nonBlank);
    if (!present.length) warnings.push(missingMessage);
    else if (present.some(value => value !== expected)) identityIssues.push(mismatchMessage);
  };
  if (sourceRevisionMatches === false) {
    warnings.push("The series or season plan changed after this OTIO was exported, or its revision metadata conflicts. Review every difference before any future conform.");
  } else if (sourceRevisionMatches === null) {
    warnings.push("The source revision token is missing; the imported timeline cannot be proven to match the exact plan version that was exported.");
  }
  validateIdentity(
    [rootIdentity?.projectId, stackIdentity?.projectId],
    assembly.projectId,
    "The imported timeline belongs to a different private project or has conflicting project identity metadata.",
    "The editor removed project identity metadata; verify that this file belongs to the selected project."
  );
  validateIdentity(
    [importedSeries?.id, stackIdentity?.seriesId],
    assembly.series.id,
    "The imported timeline belongs to a different series or has conflicting series identity metadata.",
    "Series identity metadata is missing; shot IDs will be used for reconciliation."
  );
  validateIdentity(
    [importedSeason?.id, stackIdentity?.seasonId],
    assembly.season.id,
    "The imported timeline belongs to a different season or has conflicting season identity metadata.",
    "Season identity metadata is missing; shot IDs will be used for reconciliation."
  );
  if (identityIssues.length) throw new Error(identityIssues.join(" "));

  const tracks = Array.isArray(tracksRoot?.children) ? tracksRoot.children : [];
  const pictureTracks = tracks.filter(raw => {
    const track = object(raw);
    const metadata = object(track?.metadata);
    const custom = object(metadata?.executive_visuals);
    return custom?.lane === "picture" || (track?.kind === "Video" && track?.name === "Picture — offline planned shots");
  });
  if (pictureTracks.length !== 1) {
    throw new Error("The imported timeline must contain exactly one identifiable picture track.");
  }
  const picture = object(pictureTracks[0]);
  if (!Array.isArray(picture?.children)) throw new Error("The imported picture track has no clip sequence.");

  const expected: Array<{shotId:string;episodeId:string;durationFrames:number;index:number;startFrame:number}> = [];
  let expectedCursor = 0;
  for (const episode of assembly.sequence) {
    for (const marker of episode.timeline.markers) {
      if (marker.color !== "#29a38b") continue;
      const durationFrames = Math.round(marker.duration.value / marker.duration.rate * fps);
      if (!Number.isSafeInteger(durationFrames) || durationFrames < 1) {
        throw new Error("The source season contains an invalid shot duration.");
      }
      expected.push({shotId:marker.id,episodeId:episode.episodeId,durationFrames,index:expected.length,startFrame:expectedCursor});
      expectedCursor += durationFrames;
    }
  }
  if (!expected.length || expected.length !== assembly.summary.totalShots) {
    throw new Error("The source season shot inventory is incomplete; rebuild the season assembly before review.");
  }

  const expectedById = new Map(expected.map(item => [item.shotId,item]));
  const importedIds: string[] = [];
  const unknownClipIds: string[] = [];
  const unmappedClipNames: string[] = [];
  const duplicateShotIds: string[] = [];
  const disabledShotIds: string[] = [];
  let nameFallbackClipCount = 0;
  const durationChanges: SeasonOtioReconciliationChange[] = [];
  const reorderedShots: SeasonOtioReconciliationChange[] = [];
  const gaps: Array<{startFrame:number;durationFrames:number}> = [];
  const seen = new Set<string>();
  const encounteredShotIds = new Set<string>();
  let importedIndex = 0;
  let timelineCursorFrames = 0;
  for (const raw of picture.children) {
    const clip = object(raw);
    if (!clip) throw new Error("The imported picture track contains an invalid timeline item.");
    if (clip.OTIO_SCHEMA === "Gap.1") {
      const gapFrames = frameCount(object(clip.source_range)?.duration, fps);
      gaps.push({startFrame:timelineCursorFrames,durationFrames:gapFrames});
      timelineCursorFrames += gapFrames;
      continue;
    }
    if (clip.OTIO_SCHEMA === "Transition.1") {
      throw new Error("The imported picture track contains a transition. Transition overlaps need manual conform; export a cut-only picture track for automatic reconciliation.");
    }
    if (clip.OTIO_SCHEMA !== "Clip.1" && clip.OTIO_SCHEMA !== "Clip.2") {
      throw new Error("The imported picture track contains an unsupported item. Only clips and explicit gaps can be reconciled.");
    }
    if (clip.enabled === false) {
      const disabledMetadata = object(object(clip.metadata)?.executive_visuals);
      const disabledName = nonBlank(clip.name) ? clip.name : "Unnamed imported clip";
      const disabledNameIdentity = disabledName.match(/\\[EVSHOT:([A-Za-z0-9._:-]{1,128})\\]$/);
      const disabledShotId = nonBlank(disabledMetadata?.shotId) ? disabledMetadata.shotId : disabledNameIdentity?.[1];
      if (nonBlank(disabledShotId)) {
        if (encounteredShotIds.has(disabledShotId)) duplicateShotIds.push(disabledShotId);
        else encounteredShotIds.add(disabledShotId);
        if (!expectedById.has(disabledShotId)) unknownClipIds.push(disabledShotId);
        disabledShotIds.push(disabledShotId);
        if (!nonBlank(disabledMetadata?.shotId)) nameFallbackClipCount++;
      } else {
        unmappedClipNames.push(disabledName);
      }
      // Disabled clips still occupy timeline time and sequence position. Validate
      // their timing instead of letting a disabled malformed item bypass checks.
      const disabledFrames = frameCount(object(clip.source_range)?.duration, fps);
      timelineCursorFrames += disabledFrames;
      importedIndex++;
      continue;
    }
    const metadata = object(clip.metadata);
    const custom = object(metadata?.executive_visuals);
    const metadataShotId = custom?.shotId;
    const clipName = nonBlank(clip.name) ? clip.name : "Unnamed imported clip";
    const nameIdentity = clipName.match(/\[EVSHOT:([A-Za-z0-9._:-]{1,128})\]$/);
    const shotId = nonBlank(metadataShotId) ? metadataShotId : nameIdentity?.[1];
    if (!nonBlank(metadataShotId) && nonBlank(shotId)) nameFallbackClipCount++;
    if (!nonBlank(shotId)) {
      unmappedClipNames.push(clipName);
      const unmatchedFrames = frameCount(object(clip.source_range)?.duration, fps);
      timelineCursorFrames += unmatchedFrames;
      importedIndex++;
      continue;
    }
    if (encounteredShotIds.has(shotId)) {
      duplicateShotIds.push(shotId);
      const duplicateFrames = frameCount(object(clip.source_range)?.duration, fps);
      timelineCursorFrames += duplicateFrames;
      importedIndex++;
      continue;
    }
    encounteredShotIds.add(shotId);
    seen.add(shotId);
    importedIds.push(shotId);
    const source = expectedById.get(shotId);
    if (!source) {
      unknownClipIds.push(shotId);
      const unknownFrames = frameCount(object(clip.source_range)?.duration, fps);
      timelineCursorFrames += unknownFrames;
      importedIndex++;
      continue;
    }
    if (nonBlank(custom?.episodeId) && custom.episodeId !== source.episodeId) {
      throw new Error("Shot " + shotId + " has been moved into a different episode. Cross-episode moves require manual reconstruction.");
    }
    const importedFrames = frameCount(object(clip.source_range)?.duration, fps);
    const change: SeasonOtioReconciliationChange = {
      shotId,
      episodeId: source.episodeId,
      expectedFrames: source.durationFrames,
      importedFrames,
      frameDelta: importedFrames - source.durationFrames,
      expectedIndex: source.index,
      importedIndex,
      expectedStartFrame: source.startFrame,
      importedStartFrame: timelineCursorFrames,
      startFrameDelta: timelineCursorFrames - source.startFrame
    };
    if (change.frameDelta !== 0) durationChanges.push(change);
    if (source.index !== importedIndex || change.startFrameDelta !== 0) reorderedShots.push(change);
    timelineCursorFrames += importedFrames;
    importedIndex++;
  }

  const missingShotIds = expected.filter(item => !seen.has(item.shotId)).map(item => item.shotId);
  if (nameFallbackClipCount) warnings.push(nameFallbackClipCount + " clip(s) were matched using the stable ID embedded in the clip name because editor metadata was unavailable.");
  if (unmappedClipNames.length) warnings.push(unmappedClipNames.length + " imported clip(s) have no preserved Executive Visuals shot ID and cannot be matched automatically.");
  if (unknownClipIds.length) warnings.push(unknownClipIds.length + " imported clip(s) reference shot IDs that are not in the selected season.");
  if (disabledShotIds.length) warnings.push(disabledShotIds.length + " shot(s) are disabled in the imported editor timeline.");
  if (gaps.length) warnings.push(gaps.length + " explicit timeline gap(s) were found; their duration and position are included in the review.");
  const hasChanges = missingShotIds.length > 0 || unknownClipIds.length > 0 || unmappedClipNames.length > 0
    || duplicateShotIds.length > 0 || durationChanges.length > 0 || reorderedShots.length > 0 || disabledShotIds.length > 0 || gaps.length > 0 || sourceRevisionMatches === false;
  const issues = duplicateShotIds.length
    ? ["The imported timeline contains duplicate shot IDs; resolve duplicates before applying any editorial changes."]
    : [];
  return {
    schemaVersion:1,
    valid:issues.length===0,
    hasChanges,
    masterFrameRate:fps,
    sourceRevisionMatches,
    expectedShotCount:expected.length,
    importedClipCount:picture.children.length,
    matchedShotCount:expected.filter(item=>seen.has(item.shotId)).length,
    missingShotIds,
    unknownClipIds,
    unmappedClipNames,
    duplicateShotIds:[...new Set(duplicateShotIds)],
    durationChanges,
    reorderedShots,
    disabledShotIds,
    nameFallbackClipCount,
    gaps,
    warnings,
    issues,
    requiresHumanReview:true,
    applied:false,
    mediaImported:false,
    providerSubmitted:false,
    creditsReserved:false,
    publicationApproved:false
  };
}
