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
  if (["kling_4", "kling_4_flash", "gemini_omni_flash_1.2"].includes(model)) {
    return [GENERATE, VIDEO_EDIT].map(value => ({ ...value }));
  }
  return [{ id: "generate", label: "Generate new video" }];
}


/**
 * Validate the source-video input contract for a Runway Model Router edit.
 * Asset ownership and media verification remain server-side responsibilities.
 */
function normalizeRouterAssetIds(values,label,max){
  if(!Array.isArray(values))throw new Error(label+" selections are invalid.");
  const ids=values.map(value=>typeof value==="string"?value.trim():"").filter(Boolean);
  if(ids.length>max||new Set(ids).size!==ids.length)throw new Error(label+" must contain no more than "+max+" distinct private assets.");
  return ids;
}

export function validateRunwayRouterAudioReferenceInput({referenceAudioAssetIds=[],audioMode="provider_default"}={}){
  const ids=normalizeRouterAssetIds(referenceAudioAssetIds,"Reference audio",1);
  if(!["provider_default","reference"].includes(audioMode))throw new Error("Choose a supported Runway audio mode.");
  if(audioMode==="reference"&&ids.length!==1)throw new Error("Reference audio mode requires exactly one private audio asset.");
  if(audioMode!=="reference"&&ids.length)throw new Error("A private audio asset requires reference audio mode.");
  return {audioMode,referenceAudioAssetIds:ids};
}

export function validateRunwayRouterImageSourceInput({
  startFrameAssetId,
  rightsConfirmed,
  referenceImageAssetIds=[],
  referenceAudioAssetIds=[],
  audioMode="provider_default"
}={}){
  const startId=typeof startFrameAssetId==="string"?startFrameAssetId.trim():"";
  const imageIds=normalizeRouterAssetIds(referenceImageAssetIds,"Reference images",4);
  const audio=validateRunwayRouterAudioReferenceInput({referenceAudioAssetIds,audioMode});
  if(!startId&&!imageIds.length)throw new Error("Choose a private first-frame image or at least one private reference image.");
  if(startId&&imageIds.length>3)throw new Error("A first frame plus reference images is limited to four images.");
  if(startId&&imageIds.includes(startId))throw new Error("The first-frame asset cannot also be a reference image.");
  if(rightsConfirmed!==true)throw new Error("Confirm rights to use every connected image and audio asset before saving.");
  const all=[startId,...imageIds,...audio.referenceAudioAssetIds].filter(Boolean);
  if(new Set(all).size!==all.length)throw new Error("A private asset cannot be assigned to more than one source/reference role.");
  return {startFrameAssetId:startId,referenceImageAssetIds:imageIds,...audio};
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
  referenceImageAssetIds=[],
  referenceVideoAssetIds=[],
  referenceAudioAssetIds=[],
  audioMode="provider_default",
  keyframeIndexes=[]
}={}){
  const sourceId=typeof sourceVideoAssetId==="string"?sourceVideoAssetId.trim():"";
  if(!sourceId)throw new Error("Choose a private source-video asset from this project.");
  if(rightsConfirmed!==true)throw new Error("Confirm rights to use the source video and every connected reference asset before saving.");
  const images=normalizeRouterAssetIds(referenceImageAssetIds,"Reference images",4);
  const videos=normalizeRouterAssetIds(referenceVideoAssetIds,"Reference videos",1);
  const audio=validateRunwayRouterAudioReferenceInput({referenceAudioAssetIds,audioMode});
  if(!Array.isArray(keyframeIndexes)||keyframeIndexes.length||startFrameAssetId||endFrameAssetId){
    throw new Error("Source-video transformations cannot be combined with first/last-frame or keyframe inputs.");
  }
  if(new Set([sourceId,...images,...videos,...audio.referenceAudioAssetIds]).size!==1+images.length+videos.length+audio.referenceAudioAssetIds.length){
    throw new Error("A private asset cannot be assigned to more than one source/reference role.");
  }
  return sourceId;
}
