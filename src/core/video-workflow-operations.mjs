const GENERATE = Object.freeze({ id: "generate", label: "Generate (text or first frame)" });
const VIDEO_EDIT = Object.freeze({ id: "video-to-video", label: "Transform source video" });
const DRAFT_ENHANCE = Object.freeze({ id: "draft-enhancement", label: "Enhance completed draft to 1080p" });

/**
 * Return the single source of truth for video operation choices in the
 * workflow editor and its dynamic form refresh handler.
 */
export function getVideoWorkflowOperationOptions(provider, model) {
  if (provider === "luma") {
    return [
      { id: "generate", label: "Generate new video" },
      { id: "edit", label: "Edit existing video" },
      { id: "reframe", label: "Reframe existing video" }
    ];
  }
  if (provider !== "runway") return [{ id: "generate", label: "Generate new video" }];
  if (model === "model-router") return [
    { id: "text-to-video", label: "Generate from text" },
    { id: "image-to-video", label: "Generate from first frame" },
    { id: "video-to-video", label: "Transform source video" }
  ];
  if (model === "seedance2_5") return [GENERATE, VIDEO_EDIT, DRAFT_ENHANCE].map(value => ({ ...value }));
  if (["happywan","happywan_prime"].includes(model)) return [GENERATE, VIDEO_EDIT].map(value => ({ ...value }));
  if (model === "aleph2") return [{ ...VIDEO_EDIT }];
  if (["kling_4", "kling_4_flash", "gemini_omni_flash_1.2"].includes(model)) {
    return [GENERATE, VIDEO_EDIT].map(value => ({ ...value }));
  }
  return [{ id: "generate", label: "Generate new video" }];
}


/**
 * Validate the source-video input contract for a Runway Model Router edit.
 * Asset ownership and media verification remain server-side responsibilities.
 */
export function validateRunwayRouterVideoSourceInput({
  sourceVideoAssetId,
  rightsConfirmed,
  startFrameAssetId,
  endFrameAssetId,
  referenceImageAssetIds = [],
  keyframeIndexes = []
} = {}) {
  const sourceId = typeof sourceVideoAssetId === "string" ? sourceVideoAssetId.trim() : "";
  if (!sourceId) throw new Error("Choose a private source-video asset from this project.");
  if (rightsConfirmed !== true) throw new Error("Confirm rights to use the source video before saving this operation.");
  if (!Array.isArray(referenceImageAssetIds) || !Array.isArray(keyframeIndexes)) {
    throw new Error("Source-video reference selections are invalid.");
  }
  if (startFrameAssetId || endFrameAssetId || referenceImageAssetIds.some(value => String(value || "").trim()) || keyframeIndexes.length) {
    throw new Error("Source-video transformations cannot be combined with image or keyframe inputs.");
  }
  return sourceId;
}

/**
 * Validate the customer Video Studio's typed HappyWan references before
 * quote/preflight submission. The server still performs authoritative
 * project ownership, media-type, probe and provider-contract validation.
 */
export function validateHappyWanReferenceSelection({
  operation,
  mode = "reference",
  sourceVideoAssetId = "",
  firstFrameAssetId = "",
  referenceAssetIds = [],
  referenceVideoAssetIds = [],
  referenceAudioAssetIds = []
} = {}) {
  const normalize = (values, label, maximum) => {
    if (!Array.isArray(values) || values.length > maximum) {
      throw new Error(label + " exceeds the supported selection limit of " + maximum + ".");
    }
    const ids = values.map(value => typeof value === "string" ? value.trim() : "");
    if (ids.some(id => !id) || new Set(ids).size !== ids.length) {
      throw new Error(label + " must contain unique, non-empty asset IDs.");
    }
    return ids;
  };
  const sourceId = typeof sourceVideoAssetId === "string" ? sourceVideoAssetId.trim() : "";
  const firstFrameId = typeof firstFrameAssetId === "string" ? firstFrameAssetId.trim() : "";
  if ((sourceVideoAssetId && !sourceId) || (firstFrameAssetId && !firstFrameId)) {
    throw new Error("HappyWan source and first-frame asset IDs must be valid strings.");
  }
  if (operation === "video-to-video" && !sourceId) {
    throw new Error("Choose a private source video for HappyWan video-to-video.");
  }
  if (operation !== "video-to-video" && sourceId) {
    throw new Error("A HappyWan source video requires the video-to-video operation.");
  }
  if (operation === "video-to-video" && !["reference", "edit", "extend"].includes(mode)) {
    throw new Error("Choose a supported HappyWan source-video mode.");
  }
  const images = normalize(referenceAssetIds, "HappyWan image references", 50);
  const videos = normalize(referenceVideoAssetIds, "HappyWan video references", sourceId ? 9 : 10);
  const audio = normalize(referenceAudioAssetIds, "HappyWan audio references", 10);
  if (firstFrameId && (images.length || videos.length || audio.length)) {
    throw new Error("Use either a single first-frame image or typed reference collections, not both.");
  }
  const allIds = [sourceId, firstFrameId, ...images, ...videos, ...audio].filter(Boolean);
  if (new Set(allIds).size !== allIds.length) {
    throw new Error("A HappyWan asset cannot be used in more than one input role.");
  }
  if (operation === "video-to-video" && mode === "edit" && videos.length) {
    throw new Error("HappyWan edit mode accepts image and audio references, but no additional video references.");
  }
  if (operation === "video-to-video" && mode === "extend" && (images.length || videos.length || audio.length || firstFrameId)) {
    throw new Error("HappyWan extend mode accepts only the source video and prompt, with no additional references.");
  }
  return Object.freeze({
    sourceVideoAssetId: sourceId,
    firstFrameAssetId: firstFrameId,
    referenceAssetIds: Object.freeze(images),
    referenceVideoAssetIds: Object.freeze(videos),
    referenceAudioAssetIds: Object.freeze(audio)
  });
}
