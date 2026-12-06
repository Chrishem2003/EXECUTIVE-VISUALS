const MAX_REFERENCE_IMAGES = 10;
const MAX_REFERENCE_VIDEOS = 5;
const MAX_REFERENCE_AUDIO = 5;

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
 * Client-side guard for the Seedance Flash reference picker. The server still
 * performs authoritative ownership, media, duration, resolution and price checks.
 */
export function normalizeSeedanceFlashReferenceSelection({
  operation = "generate",
  startFrameAssetId = "",
  referenceImageAssetIds = [],
  referenceVideoAssetIds = [],
  referenceAudioAssetIds = []
} = {}) {
  const images = normalizeAssetIds(referenceImageAssetIds, "Flash reference images", MAX_REFERENCE_IMAGES);
  const videos = normalizeAssetIds(referenceVideoAssetIds, "Flash reference videos", MAX_REFERENCE_VIDEOS);
  const audio = normalizeAssetIds(referenceAudioAssetIds, "Flash reference audio", MAX_REFERENCE_AUDIO);
  const startFrame = typeof startFrameAssetId === "string" ? startFrameAssetId.trim() : "";
  if (startFrame && images.length >= MAX_REFERENCE_IMAGES) {
    throw new Error("A first-frame image uses one of the 10 available image-reference slots.");
  }
  if (operation === "video-to-video" && (images.length || videos.length || audio.length)) {
    throw new Error("Additional Flash reference collections are not enabled for video-to-video yet.");
  }
  if (startFrame && videos.length) {
    throw new Error("Video references are supported only for Flash text-to-video, not first-frame generation.");
  }
  const all = [startFrame, ...images, ...videos, ...audio].filter(Boolean);
  if (new Set(all).size !== all.length) throw new Error("A private asset cannot be selected for more than one reference role.");
  return Object.freeze({
    referenceImageAssetIds: Object.freeze(images),
    referenceVideoAssetIds: Object.freeze(videos),
    referenceAudioAssetIds: Object.freeze(audio)
  });
}
