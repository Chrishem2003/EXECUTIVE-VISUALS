const PROFILES = Object.freeze({
  seedance2_5: Object.freeze({ images: 30, videos: 10, videoEditVideos: 9, audio: 10 }),
  seedance2_5_flash: Object.freeze({ images: 10, videos: 5, videoEditVideos: 4, audio: 5 })
});

function normalizeAssetIds(value, label, maximum) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > maximum ||
      value.some(item => typeof item !== "string" || !item.trim())) {
    throw new Error(label + " accepts at most " + maximum + " non-empty private asset IDs.");
  }
  const ids = value.map(item => item.trim());
  if (new Set(ids).size !== ids.length) throw new Error(label + " cannot contain duplicate assets.");
  return ids;
}

/**
 * Client-side selection guard for Seedance text/image/video generation.
 * The server still authorizes every asset, probes media, validates limits and prices.
 */
export function normalizeSeedanceVideoReferenceSelection({
  model,
  operation = "text-to-video",
  startFrameAssetId = "",
  referenceImageAssetIds = [],
  referenceVideoAssetIds = [],
  referenceAudioAssetIds = []
} = {}) {
  const limits = PROFILES[model];
  if (!limits) throw new Error("Choose a verified Seedance 2.5 or Seedance 2.5 Flash profile.");
  if (!["text-to-video", "image-to-video", "video-to-video"].includes(operation)) {
    throw new Error("Seedance reference selection requires a supported video operation.");
  }
  const startFrame = typeof startFrameAssetId === "string" ? startFrameAssetId.trim() : "";
  if (operation === "video-to-video" && startFrame) {
    throw new Error("A source-video edit cannot also select a first-frame image.");
  }
  const maxImages = limits.images;
  const maxVideos = operation === "video-to-video" ? limits.videoEditVideos : limits.videos;
  const images = normalizeAssetIds(referenceImageAssetIds, "Seedance reference images", maxImages);
  const videos = normalizeAssetIds(referenceVideoAssetIds, "Seedance reference videos", maxVideos);
  const audio = normalizeAssetIds(referenceAudioAssetIds, "Seedance reference audio", limits.audio);
  if (operation === "image-to-video" && videos.length) {
    throw new Error("Seedance image-to-video does not accept reference videos.");
  }
  if (operation === "image-to-video" && startFrame && (images.length || audio.length)) {
    throw new Error("Seedance first/last-frame mode cannot be mixed with reference images or audio.");
  }
  const all = [startFrame, ...images, ...videos, ...audio].filter(Boolean);
  if (new Set(all).size !== all.length) {
    throw new Error("A private asset cannot be selected for more than one Seedance reference role.");
  }
  return Object.freeze({
    referenceImageAssetIds: Object.freeze(images),
    referenceVideoAssetIds: Object.freeze(videos),
    referenceAudioAssetIds: Object.freeze(audio)
  });
}
