import {
  buildEpisodeShotPackage,
  validateSeriesProductionPlan,
  type SeriesProductionPlan
} from "./series-production.ts";
import { auditSeriesContinuity } from "./series-continuity-audit.ts";
import { auditSeriesShotReadiness } from "./series-shot-readiness-audit.ts";
import { buildSeriesProductionPreflight } from "./series-production-preflight.ts";

export type SeriesSeasonProductionPack = {
  schemaVersion: 1;
  kind: "executive_visuals.series_season_production_pack";
  createdAt: string;
  series: {
    id: string;
    title: string;
    premise: string;
    format: SeriesProductionPlan["format"];
    genre: string;
    continuityNotes: string;
    defaults: SeriesProductionPlan["defaults"];
    storyBible: SeriesProductionPlan["storyBible"] | null;
  };
  season: { id: string; number: number; title: string };
  summary: {
    episodeCount: number;
    sceneCount: number;
    shotCount: number;
    totalRuntimeSeconds: number;
    totalShotSeconds: number;
    continuityCoveragePercent: number;
    shotReadinessPercent: number;
    blockerCount: number;
    warningCount: number;
  };
  preflight: ReturnType<typeof buildSeriesProductionPreflight>;
  episodes: Array<{
    episodeId: string;
    episodeNumber: number;
    title: string;
    shotPackage: ReturnType<typeof buildEpisodeShotPackage>;
    continuity: ReturnType<typeof auditSeriesContinuity>["episodes"][number] | null;
    shotReadiness: ReturnType<typeof auditSeriesShotReadiness>["episodes"][number] | null;
  }>;
  safeguards: {
    planningOnly: true;
    providerSubmitted: false;
    creditsReserved: false;
    mediaRendered: false;
    publicationApproved: false;
  };
};

/**
 * Assemble a season-wide, portable production handoff from the existing
 * validated episode shot packages. This is a deterministic planning export:
 * it does not call a provider, reserve credits, render media or publish.
 */
export function buildSeriesSeasonProductionPack(
  series: SeriesProductionPlan,
  seasonId: string,
  now: () => Date = () => new Date()
): SeriesSeasonProductionPack {
  if (!series || typeof series !== "object" || !Array.isArray(series.seasons)) {
    throw new TypeError("A valid series production plan is required.");
  }
  const validation = validateSeriesProductionPlan(series);
  if (!validation.valid) {
    throw new Error("Series production plan must be repaired before export: " + validation.issues.slice(0, 8).join("; "));
  }
  if (typeof seasonId !== "string" || !seasonId.trim()) {
    throw new TypeError("A season ID is required.");
  }
  const season = series.seasons.find(item => item.id === seasonId);
  if (!season) throw new Error("The selected season does not belong to this series.");
  if (!season.episodes.length) throw new Error("The selected season has no episodes to export.");

  const continuity = auditSeriesContinuity(series);
  const shotReadiness = auditSeriesShotReadiness(series);
  const preflight = buildSeriesProductionPreflight(series);
  const continuityByEpisode = new Map(continuity.episodes.map(item => [item.episodeId, item]));
  const readinessByEpisode = new Map(shotReadiness.episodes.map(item => [item.episodeId, item]));
  const episodes = season.episodes.map(episode => ({
    episodeId: episode.id,
    episodeNumber: episode.number,
    title: episode.title,
    shotPackage: buildEpisodeShotPackage(series, episode),
    continuity: continuityByEpisode.get(episode.id) || null,
    shotReadiness: readinessByEpisode.get(episode.id) || null
  }));

  const sceneCount = episodes.reduce((sum, item) => sum + item.shotPackage.shots.reduce((sceneSum, shot) => {
    return sceneSum + (shot.sequence === 1 || item.shotPackage.shots.find(previous => previous.sequence === shot.sequence - 1)?.sceneId !== shot.sceneId ? 1 : 0);
  }, 0), 0);
  const shotCount = episodes.reduce((sum, item) => sum + item.shotPackage.shotCount, 0);
  const totalRuntimeSeconds = episodes.reduce((sum, item) => sum + item.shotPackage.runtimeSeconds, 0);
  const totalShotSeconds = episodes.reduce((sum, item) => sum + item.shotPackage.totalShotSeconds, 0);
  const seasonContinuity = episodes.map(item => item.continuity).filter(Boolean);
  const seasonReadiness = episodes.map(item => item.shotReadiness).filter(Boolean);
  const continuityShots = seasonContinuity.reduce((sum, item) => sum + (item?.shotCount || 0), 0);
  const linkedShots = seasonContinuity.reduce((sum, item) => sum + (item?.linkedShotCount || 0), 0);
  const readinessShots = seasonReadiness.reduce((sum, item) => sum + (item?.shotCount || 0), 0);
  const readyShots = seasonReadiness.reduce((sum, item) => sum + (item?.readyShotCount || 0), 0);
  const seasonEpisodeIds = new Set(season.episodes.map(item => item.id));
  const seasonIssues = [
    ...continuity.issues.filter(issue => issue.episodeId && seasonEpisodeIds.has(issue.episodeId)),
    ...shotReadiness.issues.filter(issue => issue.episodeId && seasonEpisodeIds.has(issue.episodeId))
  ];

  return {
    schemaVersion: 1,
    kind: "executive_visuals.series_season_production_pack",
    createdAt: now().toISOString(),
    series: {
      id: series.id,
      title: series.title,
      premise: series.premise,
      format: series.format,
      genre: series.genre,
      continuityNotes: series.continuityNotes,
      defaults: { ...series.defaults },
      storyBible: series.storyBible ? JSON.parse(JSON.stringify(series.storyBible)) : null
    },
    season: { id: season.id, number: season.number, title: season.title },
    summary: {
      episodeCount: episodes.length,
      sceneCount,
      shotCount,
      totalRuntimeSeconds,
      totalShotSeconds,
      continuityCoveragePercent: continuityShots ? Math.round(linkedShots / continuityShots * 100) : 0,
      shotReadinessPercent: readinessShots ? Math.round(readyShots / readinessShots * 100) : 0,
      blockerCount: seasonIssues.filter(issue => issue.severity === "blocker").length,
      warningCount: seasonIssues.filter(issue => issue.severity === "warning").length
    },
    preflight,
    episodes,
    safeguards: {
      planningOnly: true,
      providerSubmitted: false,
      creditsReserved: false,
      mediaRendered: false,
      publicationApproved: false
    }
  };
}
