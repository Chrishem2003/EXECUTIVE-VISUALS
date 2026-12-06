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

/** Client-side Seedance reference preflight; server authorization and probes remain authoritative. */
export function normalizeSeedanceReferenceSelection({
  model = "seedance2_5", operation = "generate", sourceVideoAssetId = "", startFrameAssetId = "",
  referenceImageAssetIds = [], referenceVideoAssetIds = [], referenceAudioAssetIds = []
} = {}) {
  const profile = model === "seedance2_5" ? { images: 30, videos: 10, audio: 10 }
    : model === "seedance2_5_flash" ? { images: 10, videos: 5, audio: 5 } : null;
  if (!profile) throw new Error("Select a supported Seedance model before attaching references.");
  const sourceVideo = typeof sourceVideoAssetId === "string" ? sourceVideoAssetId.trim() : "";
  const startFrame = typeof startFrameAssetId === "string" ? startFrameAssetId.trim() : "";
  if (operation === "video-to-video" && !sourceVideo) throw new Error("Choose a private source video before attaching video-edit references.");
  const imageLimit = profile.images - (startFrame ? 1 : 0);
  const videoLimit = profile.videos - (operation === "video-to-video" ? 1 : 0);
  const images = normalizeAssetIds(referenceImageAssetIds, "Seedance reference images", imageLimit);
  const videos = normalizeAssetIds(referenceVideoAssetIds, "Seedance reference videos", videoLimit);
  const audio = normalizeAssetIds(referenceAudioAssetIds, "Seedance reference audio", profile.audio);
  if (startFrame && videos.length) throw new Error("Video references cannot be combined with a first-frame image-to-video input.");
  if (operation === "image-to-video" && videos.length) throw new Error("Seedance image-to-video reference mode does not accept reference videos.");
  const all = [sourceVideo, startFrame, ...images, ...videos, ...audio].filter(Boolean);
  if (new Set(all).size !== all.length) throw new Error("A private asset cannot be assigned to more than one Seedance source/reference role.");
  return Object.freeze({
    referenceImageAssetIds: Object.freeze(images),
    referenceVideoAssetIds: Object.freeze(videos),
    referenceAudioAssetIds: Object.freeze(audio)
  });
}
