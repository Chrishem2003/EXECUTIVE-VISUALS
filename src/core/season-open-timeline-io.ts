import type { SeasonEditAssembly } from "./season-edit-assembly.ts";

type RationalTime = { OTIO_SCHEMA: "RationalTime.1"; value: number; rate: number };
type TimeRange = { OTIO_SCHEMA: "TimeRange.1"; start_time: RationalTime; duration: RationalTime };
type OtioMissingReference = {
  OTIO_SCHEMA: "MissingReference.1";
  name: string;
  available_range: null;
  metadata: Record<string, unknown>;
};
type OtioClipV1 = {
  OTIO_SCHEMA: "Clip.1";
  name: string;
  source_range: TimeRange;
  media_reference: OtioMissingReference;
  effects: [];
  markers: [];
  metadata: Record<string, unknown>;
};
type OtioClipV2 = {
  OTIO_SCHEMA: "Clip.2";
  name: string;
  source_range: TimeRange;
  active_media_reference_key: "DEFAULT_MEDIA";
  media_references: { DEFAULT_MEDIA: OtioMissingReference };
  effects: [];
  markers: [];
  metadata: Record<string, unknown>;
};
type OtioClip = OtioClipV1 | OtioClipV2;
export type SeasonOpenTimelineIOOptions = { clipSchema?: "Clip.1" | "Clip.2" };
type OtioTrack = {
  OTIO_SCHEMA: "Track.1";
  name: string;
  kind: "Video" | "Audio";
  children: OtioClip[];
  effects: [];
  markers: [];
  metadata: Record<string, unknown>;
};
export type SeasonOpenTimelineIO = {
  OTIO_SCHEMA: "Timeline.1";
  name: string;
  global_start_time: RationalTime;
  tracks: {
    OTIO_SCHEMA: "Stack.1";
    name: string;
    children: OtioTrack[];
    metadata: Record<string, unknown>;
  };
  metadata: Record<string, unknown>;
};

const rational = (value: number, rate: number): RationalTime => ({
  OTIO_SCHEMA: "RationalTime.1", value, rate
});
const timeRange = (durationFrames: number, rate: number): TimeRange => ({
  OTIO_SCHEMA: "TimeRange.1",
  start_time: rational(0, rate),
  duration: rational(durationFrames, rate)
});

/**
 * Convert the asset-free season edit assembly to OpenTimelineIO JSON.
 * Shot clips intentionally use MissingReference:1 until real approved media
 * exists. This creates an editor-readable offline sequence without inventing
 * file paths or pretending planned shots are rendered footage.
 */
export function buildSeasonOpenTimelineIO(assembly: SeasonEditAssembly, options: SeasonOpenTimelineIOOptions = {}): SeasonOpenTimelineIO {
  if (!assembly || assembly.kind !== "executive_visuals.season_edit_assembly" || !Array.isArray(assembly.sequence)) {
    throw new TypeError("A valid season edit assembly is required.");
  }
  const clipSchema = options.clipSchema ?? "Clip.2";
  if (clipSchema !== "Clip.1" && clipSchema !== "Clip.2") throw new Error("Select a supported OpenTimelineIO clip schema.");
  const fps = assembly.masterFrameRate?.numerator;
  if (!Number.isInteger(fps) || fps < 1 || assembly.masterFrameRate.denominator !== 1) {
    throw new Error("The season master frame rate is invalid.");
  }
  if (!Number.isInteger(assembly.summary?.episodeCount) || assembly.summary.episodeCount !== assembly.sequence.length) {
    throw new Error("Season episode summary does not match the sequence.");
  }
  if (!Number.isInteger(assembly.dimensions?.width) || assembly.dimensions.width < 1
    || !Number.isInteger(assembly.dimensions?.height) || assembly.dimensions.height < 1) {
    throw new Error("Season delivery dimensions are invalid.");
  }

  let expectedEpisodeStart = 0;
  const clips: OtioClip[] = [];
  const audioPlans: Array<Record<string, unknown>> = [];
  const captionPlans: Array<Record<string, unknown>> = [];
  const episodeRecords: Array<Record<string, unknown>> = [];

  for (const episode of assembly.sequence) {
    if (episode.startFrame !== expectedEpisodeStart || episode.endFrameExclusive - episode.startFrame !== episode.durationFrames
      || episode.durationFrames <= 0) {
      throw new Error("Season episode offsets must be positive, ordered and gapless.");
    }
    if (!episode.timeline || episode.timeline.projectId !== assembly.projectId) {
      throw new Error("Episode timeline does not belong to the season's private project.");
    }
    const markers = episode.timeline.markers.filter(marker => marker.color === "#29a38b");
    if (!markers.length) throw new Error("Episode " + episode.episodeNumber + " has no shot markers to export.");
    let expectedShotStartSeconds = 0;
    for (const marker of markers) {
      if (!Number.isFinite(marker.start?.value) || marker.start.rate !== 1
        || !Number.isFinite(marker.duration?.value) || marker.duration.rate !== 1
        || marker.duration.value <= 0 || Math.abs(marker.start.value - expectedShotStartSeconds) > 0.000001) {
        throw new Error("Episode " + episode.episodeNumber + " contains invalid or non-contiguous shot markers.");
      }
      const durationFrames = Math.round(marker.duration.value * fps);
      const recordStartFrame = episode.startFrame + Math.round(marker.start.value * fps);
      const recordEndFrameExclusive = recordStartFrame + durationFrames;
      if (durationFrames <= 0 || recordEndFrameExclusive > episode.endFrameExclusive) {
        throw new Error("Shot " + marker.id + " exceeds its episode's allocated season range.");
      }
      const clipName = "E" + String(episode.episodeNumber).padStart(2, "0") + " · " + marker.name + " [EVSHOT:" + marker.id + "]";
      const mediaReference: OtioMissingReference = {
        OTIO_SCHEMA: "MissingReference.1",
        name: "Offline planned shot — media not generated",
        available_range: null,
        metadata: { executive_visuals: { planningPlaceholder: true, shotId: marker.id } }
      };
      const clipMetadata = {
        executive_visuals: {
          episodeId: episode.episodeId,
          episodeNumber: episode.episodeNumber,
          sceneId: episode.timeline.markers.find(item => item.id !== marker.id && item.color === "#6c8cff"
            && item.start.value <= marker.start.value
            && item.start.value + item.duration.value >= marker.start.value + marker.duration.value)?.id ?? null,
          shotId: marker.id,
          shotPrompt: marker.note,
          recordStartFrame,
          recordEndFrameExclusive,
          masterFrameRate: fps,
          planningOnly: true,
          mediaGenerated: false
        }
      };
      const common = {
        name: clipName,
        source_range: timeRange(durationFrames, fps),
        effects: [] as [],
        markers: [] as [],
        metadata: clipMetadata
      };
      clips.push(clipSchema === "Clip.1"
        ? { OTIO_SCHEMA: "Clip.1", ...common, media_reference: mediaReference }
        : {
            OTIO_SCHEMA: "Clip.2",
            ...common,
            active_media_reference_key: "DEFAULT_MEDIA",
            media_references: { DEFAULT_MEDIA: mediaReference }
          });
      expectedShotStartSeconds += marker.duration.value;
    }
    if (Math.round(expectedShotStartSeconds * fps) !== episode.durationFrames) {
      throw new Error("Shot markers do not cover the full runtime of episode " + episode.episodeNumber + ".");
    }
    audioPlans.push({
      episodeId: episode.episodeId,
      episodeNumber: episode.episodeNumber,
      startFrame: episode.startFrame,
      durationFrames: episode.durationFrames,
      sourceTimelineId: episode.timelineId,
      audioTrack: "Dialogue / music / effects",
      mediaGenerated: false
    });
    captionPlans.push({
      episodeId: episode.episodeId,
      episodeNumber: episode.episodeNumber,
      startFrame: episode.startFrame,
      durationFrames: episode.durationFrames,
      sourceTimelineId: episode.timelineId,
      captionTrack: "Captions / subtitles",
      mediaGenerated: false
    });
    episodeRecords.push({
      episodeId: episode.episodeId,
      episodeNumber: episode.episodeNumber,
      title: episode.title,
      startFrame: episode.startFrame,
      endFrameExclusive: episode.endFrameExclusive,
      durationFrames: episode.durationFrames,
      sourceFrameRate: episode.sourceFrameRate
    });
    expectedEpisodeStart = episode.endFrameExclusive;
  }

  if (expectedEpisodeStart !== assembly.summary.totalFrames || clips.length !== assembly.summary.totalShots) {
    throw new Error("Season edit assembly totals do not match the exported shot sequence.");
  }

  const videoTrack: OtioTrack = {
    OTIO_SCHEMA: "Track.1",
    name: "Picture — offline planned shots",
    kind: "Video",
    children: clips,
    effects: [],
    markers: [],
    metadata: { executive_visuals: { lane: "picture", containsOfflinePlaceholders: true } }
  };
  const audioTrack: OtioTrack = {
    OTIO_SCHEMA: "Track.1",
    name: "Dialogue, music & effects — pending media",
    kind: "Audio",
    children: [],
    effects: [],
    markers: [],
    metadata: { executive_visuals: { lane: "audio", episodePlans: audioPlans } }
  };
  const captionTrack: OtioTrack = {
    OTIO_SCHEMA: "Track.1",
    name: "Captions & subtitles — pending media",
    kind: "Video",
    children: [],
    effects: [],
    markers: [],
    metadata: { executive_visuals: { lane: "captions", episodePlans: captionPlans } }
  };
  const overlayTrack: OtioTrack = {
    OTIO_SCHEMA: "Track.1",
    name: "Titles & overlays — pending media",
    kind: "Video",
    children: [],
    effects: [],
    markers: [],
    metadata: { executive_visuals: { lane: "overlays", planningOnly: true } }
  };

  return {
    OTIO_SCHEMA: "Timeline.1",
    name: assembly.series.title + " — " + assembly.season.title,
    global_start_time: rational(0, fps),
    tracks: {
      OTIO_SCHEMA: "Stack.1",
      name: "Season edit",
      children: [videoTrack, overlayTrack, captionTrack, audioTrack],
      metadata: { executive_visuals: { projectId: assembly.projectId, seriesId: assembly.series.id, seasonId: assembly.season.id, sourcePlanUpdatedAt: assembly.sourcePlanUpdatedAt, sourceRevisionToken: assembly.sourceRevisionToken } }
    },
    metadata: {
      executive_visuals: {
        schemaVersion: 1,
        clipSchema,
        projectId: assembly.projectId,
        sourcePlanUpdatedAt: assembly.sourcePlanUpdatedAt,
        sourceRevisionToken: assembly.sourceRevisionToken,
        series: { ...assembly.series },
        season: { ...assembly.season },
        frameRate: { numerator: fps, denominator: 1 },
        dimensions: assembly.dimensions,
        summary: { ...assembly.summary, exportedShotClipCount: clips.length },
        episodes: episodeRecords,
        planningOnly: true,
        mediaCopied: false,
        mediaRendered: false,
        providerSubmitted: false,
        creditsReserved: false,
        publicationApproved: false,
        interchangeNotes: "Shot clips are offline placeholders with MissingReference media references. Audio, captions and overlays remain planning metadata until approved source media exists."
      }
    }
  };
}
