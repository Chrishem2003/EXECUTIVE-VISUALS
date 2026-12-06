import {
  buildEpisodeTimelineDocument,
  resolveEpisodeDirection,
  validateSeriesProductionPlan,
  type EpisodeTimelineDocument,
  type SeriesProductionPlan
} from "./series-production.ts";

export type SeasonEditAssembly = {
  schemaVersion: 1;
  kind: "executive_visuals.season_edit_assembly";
  createdAt: string;
  projectId: string;
  sourcePlanUpdatedAt: string;
  sourceRevisionToken: string;
  series: { id: string; title: string };
  season: { id: string; number: number; title: string };
  masterFrameRate: { numerator: number; denominator: 1 };
  dimensions: { width: number; height: number; aspectRatio: string };
  summary: {
    episodeCount: number;
    totalRuntimeSeconds: number;
    totalFrames: number;
    totalShots: number;
    totalScenes: number;
  };
  sequence: Array<{
    index: number;
    episodeId: string;
    episodeNumber: number;
    title: string;
    startFrame: number;
    endFrameExclusive: number;
    durationFrames: number;
    startSeconds: number;
    endSeconds: number;
    sourceFrameRate: { numerator: number; denominator: number };
    timelineId: string;
    timeline: EpisodeTimelineDocument;
  }>;
  editDecisionList: Array<{
    event: number;
    episodeId: string;
    sourceTimelineId: string;
    recordInFrame: number;
    recordOutFrameExclusive: number;
    sourceDurationFrames: number;
    transition: "cut";
  }>;
  safeguards: {
    planningOnly: true;
    mediaCopied: false;
    mediaRendered: false;
    providerSubmitted: false;
    creditsReserved: false;
    publicationApproved: false;
  };
};

function canonicalRevisionJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) return "[" + value.map(canonicalRevisionJson).join(",") + "]";
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined && typeof item !== "function" && typeof item !== "symbol")
      .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
    return "{" + entries.map(([key, item]) => JSON.stringify(key) + ":" + canonicalRevisionJson(item)).join(",") + "}";
  }
  return "null";
}

function buildSourceRevisionToken(series: SeriesProductionPlan, season: SeriesProductionPlan["seasons"][number]): string {
  const payload = canonicalRevisionJson({
    schemaVersion: series.schemaVersion,
    seriesId: series.id,
    seriesTitle: series.title,
    premise: series.premise,
    format: series.format,
    genre: series.genre,
    continuityNotes: series.continuityNotes,
    seriesUpdatedAt: series.updatedAt,
    defaults: series.defaults,
    storyBible: series.storyBible ?? null,
    seasonArcs: series.seasonArcs ?? null,
    season
  });
  // FNV-1a 64-bit is a deterministic change token, not a security or integrity hash.
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < payload.length; index++) {
    hash ^= BigInt(payload.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return "fnv1a64c-v1-" + hash.toString(16).padStart(16, "0");
}

/**
 * Assemble the episode timeline documents into one deterministic, gapless
 * season edit plan. Frame offsets use the series master frame rate while each
 * episode retains its own native timeline and frame rate.
 */
export function buildSeasonEditAssembly(
  series: SeriesProductionPlan,
  seasonId: string,
  projectId: string,
  now: () => Date = () => new Date()
): SeasonEditAssembly {
  if (!series || typeof series !== "object" || !Array.isArray(series.seasons)) {
    throw new TypeError("A valid series production plan is required.");
  }
  if (typeof projectId !== "string" || !projectId.trim()) {
    throw new TypeError("A cloud project is required for season timeline assembly.");
  }
  const validation = validateSeriesProductionPlan(series);
  if (!validation.valid) {
    throw new Error("Series production plan must be repaired before timeline assembly: " + validation.issues.slice(0, 8).join("; "));
  }
  const season = series.seasons.find(item => item.id === seasonId);
  if (!season) throw new Error("The selected season does not belong to this series.");
  if (!season.episodes.length) throw new Error("The selected season has no episodes to assemble.");

  const masterFps = series.defaults.frameRate;
  if (!Number.isInteger(masterFps) || masterFps < 1 || masterFps > 120) {
    throw new Error("The series master frame rate is invalid.");
  }
  const firstDirection = resolveEpisodeDirection(series, season.episodes[0]);
  const ratio = firstDirection.aspectRatio;
  const dimensions: Record<string, {width:number;height:number}> = {
    "16:9":{width:1920,height:1080}, "9:16":{width:1080,height:1920},
    "1:1":{width:1080,height:1080}, "4:3":{width:1440,height:1080},
    "3:4":{width:1080,height:1440}, "21:9":{width:2560,height:1080}
  };
  const size = dimensions[ratio];
  if (!size) throw new Error("The first episode has an unsupported master aspect ratio.");

  let cursor = 0;
  let totalShots = 0;
  let totalScenes = 0;
  const sequence: SeasonEditAssembly["sequence"] = [];
  const editDecisionList: SeasonEditAssembly["editDecisionList"] = [];

  season.episodes.forEach((episode, index) => {
    const direction = resolveEpisodeDirection(series, episode);
    if (direction.aspectRatio !== ratio) {
      throw new Error("All episodes in a season assembly must use the same aspect ratio. Align episode " + episode.number + " before export.");
    }
    const timeline = buildEpisodeTimelineDocument(series, episode, projectId);
    const durationFrames = Math.round(episode.runtimeSeconds * masterFps);
    if (durationFrames <= 0) throw new Error("Episode " + episode.number + " has an invalid assembly duration.");
    const startFrame = cursor;
    const endFrameExclusive = startFrame + durationFrames;
    const totalEpisodeShots = episode.scenes.reduce((sum, scene) => sum + scene.shots.length, 0);
    totalShots += totalEpisodeShots;
    totalScenes += episode.scenes.length;
    sequence.push({
      index: index + 1,
      episodeId: episode.id,
      episodeNumber: episode.number,
      title: episode.title,
      startFrame,
      endFrameExclusive,
      durationFrames,
      startSeconds: startFrame / masterFps,
      endSeconds: endFrameExclusive / masterFps,
      sourceFrameRate: timeline.frameRate,
      timelineId: timeline.id,
      timeline
    });
    editDecisionList.push({
      event: index + 1,
      episodeId: episode.id,
      sourceTimelineId: timeline.id,
      recordInFrame: startFrame,
      recordOutFrameExclusive: endFrameExclusive,
      sourceDurationFrames: durationFrames,
      transition: "cut"
    });
    cursor = endFrameExclusive;
  });

  const totalRuntimeSeconds = season.episodes.reduce((sum, episode) => sum + episode.runtimeSeconds, 0);
  return {
    schemaVersion: 1,
    kind: "executive_visuals.season_edit_assembly",
    createdAt: now().toISOString(),
    projectId,
    sourcePlanUpdatedAt: series.updatedAt,
    sourceRevisionToken: buildSourceRevisionToken(series, season),
    series: {id: series.id, title: series.title},
    season: {id: season.id, number: season.number, title: season.title},
    masterFrameRate: {numerator: masterFps, denominator: 1},
    dimensions: {...size, aspectRatio: ratio},
    summary: {
      episodeCount: sequence.length,
      totalRuntimeSeconds,
      totalFrames: cursor,
      totalShots,
      totalScenes
    },
    sequence,
    editDecisionList,
    safeguards: {
      planningOnly: true,
      mediaCopied: false,
      mediaRendered: false,
      providerSubmitted: false,
      creditsReserved: false,
      publicationApproved: false
    }
  };
}
