import { createHash } from "node:crypto";
import { normalizeVideoGenerationRequest } from "./video-generation-contract.mjs";
import { buildRunwayVideoPayload, buildRunwayImageToVideoPayload } from "./runway-video-gateway.mjs";

const fail = (message, code = "VIDEO_WORKFLOW_CLOUD_CONTRACT_INVALID") =>
  Object.assign(new Error(message), { code });

function firstString(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function assetList(value, label, maximum) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > maximum ||
      value.some(item => typeof item !== "string" || !item.trim())) {
    throw fail(label + " must contain at most " + maximum + " non-empty asset IDs.");
  }
  const ids = value.map(item => item.trim());
  if (new Set(ids).size !== ids.length) throw fail(label + " cannot contain duplicate asset IDs.");
  return ids;
}

const DIRECT_RUNWAY_MODELS=new Set(["gen4.5","seedance2_5","kling_4","kling_4_flash","kling3.0_standard","kling3.0_pro","kling3.0_4k","gemini_omni_flash_1.2","aleph2"]);
function createRunwayDirectWorkflowRequest({values,config,projectId,requestId,model}){
 const draftEnhancement=config.operation==="draft-enhancement";
 const prompt=draftEnhancement?"Enhance approved Seedance 2.5 preview to 1080p":firstString(values.prompt,values.text,values.input,config.prompt);
 const sourceVideoAssetId=draftEnhancement?"":firstString(values.sourceVideoAssetId,values.sourceVideo,values.video,config.sourceVideoAssetId);
 const startFrameAssetId=draftEnhancement?"":firstString(values.startFrameAssetId,values["start-frame"],values.image,values.referenceImage,values.reference,config.startFrameAssetId,config.referenceAssetId);
 if(draftEnhancement&&(model!=="seedance2_5"||!/^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.test(String(config.draftTaskId||""))||
    !/^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.test(String(config.sourceDraftJobId||""))))
  throw fail("Seedance draft enhancement requires a verified source job and provider task ID.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 if(sourceVideoAssetId&&startFrameAssetId)throw fail("Runway direct source-video edits and first-frame generation must be separate operations.","VIDEO_WORKFLOW_CLOUD_OPERATION_MISMATCH");
 const operation=draftEnhancement?"text-to-video":sourceVideoAssetId?"video-to-video":startFrameAssetId?"image-to-video":"text-to-video";
 if(model==="aleph2"&&operation!=="video-to-video")throw fail("Aleph 2.0 is available only for source-video editing in this workflow.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 if((sourceVideoAssetId||startFrameAssetId)&&config.rightsConfirmed!==true)throw fail("Confirm rights to use direct Runway source media before quoting or approving generation.","MEDIA_RIGHTS_REQUIRED");
 const requestedOperation=firstString(config.operation);
 if(!draftEnhancement&&requestedOperation&&requestedOperation!=="generate"&&requestedOperation!==operation)throw fail("Configured operation does not match the connected source asset.","VIDEO_WORKFLOW_CLOUD_OPERATION_MISMATCH");
 if(requestedOperation==="generate"&&operation==="video-to-video")throw fail("Choose the explicit video-to-video operation when a source video is connected.","VIDEO_WORKFLOW_CLOUD_OPERATION_MISMATCH");
 if(model==="gen4.5"&&operation==="video-to-video")throw fail("Gen-4.5 direct worker does not support source-video editing.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 if(model==="kling3.0_4k"&&operation==="video-to-video")throw fail("Kling 3.0 4K does not expose video-to-video in this adapter.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 if(model.startsWith("kling3.0_")&&operation==="video-to-video")throw fail("Kling 3.0 profiles do not expose video-to-video in this adapter.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 if(!prompt)throw fail("Runway direct generation requires a non-empty prompt.","PROMPT_REQUIRED");
 const promptLimit=model==="seedance2_5"?15000:["kling_4","kling_4_flash"].includes(model)?26000:model==="gemini_omni_flash_1.2"?4000:model.startsWith("kling3.0_")?2500:1000;
 if(prompt.length>promptLimit)throw fail("Prompt exceeds the selected Runway model limit of "+promptLimit+" characters.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 const mode=String(config.mode||"reference");
 const durationValue=config.duration;
 let durationSeconds=Number(config.durationSeconds??5);
 if(model==="seedance2_5"&&operation==="video-to-video"){
  if(!["reference","extend","edit"].includes(mode))throw fail("Seedance video mode must be reference, extend or edit.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  if(mode==="edit"){
   if(durationValue!=="auto")throw fail("Seedance edit mode requires duration='auto'.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
   durationSeconds=30;
  }else if(mode==="extend"){
   if(durationValue!=="auto"&&(!Number.isInteger(durationValue)||durationValue<4||durationValue>30))throw fail("Seedance extend duration must be auto or 4–30 seconds.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
   durationSeconds=durationValue==="auto"?30:durationValue;
  }else if(!Number.isInteger(durationSeconds)||durationSeconds<4||durationSeconds>30){
   throw fail("Seedance reference mode duration must be 4–30 seconds.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  }
 }else if(model==="gemini_omni_flash_1.2"&&operation==="video-to-video"){
  if(!["reference","extend","edit"].includes(mode))throw fail("Gemini Omni 1.2 video mode must be reference, extend or edit.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  if(mode==="edit"){
   if(durationValue!=="auto")throw fail("Gemini Omni 1.2 edit mode requires duration='auto'.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
   durationSeconds=15;
  }else if(mode==="extend"){
   if(durationValue!=="auto"&&(!Number.isInteger(durationValue)||durationValue<3||durationValue>15))throw fail("Gemini Omni 1.2 extend duration must be auto or 3–15 seconds.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
   durationSeconds=durationValue==="auto"?15:durationValue;
  }else if(!Number.isInteger(durationSeconds)||durationSeconds<3||durationSeconds>15){
   throw fail("Gemini Omni 1.2 reference duration must be 3–15 seconds.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  }
 }else if(model==="kling_4"&&operation==="video-to-video"){
  durationSeconds=30;
 }else{
  const limits=model==="seedance2_5"?[4,30]:model==="kling_4"?[3,30]:model==="aleph2"?[2,30]:model==="kling_4_flash"?[3,20]:model==="gemini_omni_flash_1.2"?[3,15]:model.startsWith("kling3.0_")?[3,15]:[2,10];
  if(!Number.isInteger(durationSeconds)||durationSeconds<limits[0]||durationSeconds>limits[1])throw fail("Duration is outside the selected Runway model range.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 }
 const aspectRatio=String(config.aspectRatio||"16:9");
 const requestedResolution=String(config.resolution||"provider_default");
 const draft=config.draft===true;
 const draftTargetResolution=draft?String(config.draftTargetResolution||(requestedResolution==="provider_default"?"1080p":requestedResolution)):"";
 if(draft&&draftTargetResolution!=="1080p")throw fail("Seedance draft enhancement is fixed at 1080p; 4K requires a separate full generation.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 if(config.draft!==undefined&&typeof config.draft!=="boolean")throw fail("Seedance draft mode must be a boolean.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 if(draft&&model!=="seedance2_5")throw fail("Draft previews are supported only by Seedance 2.5.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 const resolution=draft?"480p":draftEnhancement?"1080p":model==="seedance2_5"?(requestedResolution==="provider_default"?"720p":requestedResolution):
  model==="kling_4"||model==="kling_4_flash"||model==="gemini_omni_flash_1.2"?(requestedResolution==="provider_default"?"720p":requestedResolution):"provider_default";
 const audio=["seedance2_5","kling3.0_standard","kling3.0_pro","kling3.0_4k"].includes(model)
  ?(typeof config.audio==="boolean"?config.audio:true):undefined;
 const multiPrompt=config.multiPrompt;
 const shotType=String(config.shotType||"customize");
 if(multiPrompt!==undefined&&multiPrompt!==null){
  if(!model.startsWith("kling3.0_"))throw fail("Multi-shot prompts are supported only by Kling 3.0 models.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  if(operation==="video-to-video")throw fail("Kling 3.0 multi-shot is supported for text and image generation, not video edits.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 }
 if(model==="seedance2_5"&&operation==="video-to-video"&&mode!=="reference"){
  // Extend and edit keep the source framing and do not accept a ratio or output resolution.
 }else if(operation==="image-to-video"){
  buildRunwayImageToVideoPayload({model,prompt,promptImage:"data:image/png;base64,AA==",durationSeconds,aspectRatio,resolution,multiPrompt,shotType,draft});
 }else if(!(["aleph2","kling_4","kling_4_flash"].includes(model)&&operation==="video-to-video")){
  buildRunwayVideoPayload({model,prompt,durationSeconds,aspectRatio,resolution,multiPrompt,shotType,draft});
 }
 const audioMode=model==="kling_4"?"provider_default":audio===false?"none":audio===true?"generated":"provider_default";
 const normalized=normalizeVideoGenerationRequest({
  requestId,projectId:projectId.trim(),provider:"runway",model,operation,prompt,
  durationSeconds,aspectRatio,resolution,audioMode,outputFormat:"mp4",
  ...(sourceVideoAssetId?{sourceVideoAssetId}:{}),
  ...(startFrameAssetId?{startFrameAssetId}:{})
 });
 const input={
  ...normalized,provider:"runway",model,operation,
  ...(audio!==undefined?{audio}:{}),
  ...(draft?{draft:true,draftTargetResolution}:{}),
  ...(draftEnhancement?{draftTaskId:String(config.draftTaskId),sourceDraftJobId:String(config.sourceDraftJobId),draftEnhancement:true,
    ...(config.sourceDraftVideoAssetId?{sourceDraftVideoAssetId:String(config.sourceDraftVideoAssetId)}:{})}:{}),
  ...(multiPrompt?{multiPrompt,shotType}:{}),
  ...(["seedance2_5","gemini_omni_flash_1.2"].includes(model)&&operation==="video-to-video"?{mode,...(durationValue!==undefined?{duration:durationValue}:{})}:{})
 };
 const requestHash=createHash("sha256").update(JSON.stringify(input)).digest("hex");
 const frozenInput=deepFreeze({...input,requestHash});
 return deepFreeze({provider:"runway",model,operation,requestId,projectId:projectId.trim(),requestHash,input:frozenInput});
}
function createGoogleOmniWorkflowRequest({node,values,config,projectId,requestId}){
  const prompt=firstString(values.prompt,values.text,values.input,config.prompt);
  const sourceVideoAssetId=firstString(values.sourceVideoAssetId,values.sourceVideo,values.video,config.sourceVideoAssetId);
  const startFrameAssetId=firstString(values.startFrameAssetId,values["start-frame"],values.image,values.referenceImage,values.reference,
    config.firstFrameAssetId,config.startFrameAssetId,config.referenceAssetId);
  const referenceImageAssetIds=assetList(
    config.referenceImageAssetIds??values.referenceImageAssetIds??values.references,
    "Gemini Omni reference images",5
  );
  const referenceVideoAssetIds=assetList(
    config.referenceVideoAssetIds??values.referenceVideoAssetIds,
    "Gemini Omni reference videos",3
  );
  const referenceAudioAssetIds=assetList(
    config.referenceAudioAssetIds??values.referenceAudioAssetIds,
    "Gemini Omni reference audio",1
  );
  const previousInteractionId=firstString(config.previousInteractionId,values.previousInteractionId);
  if(firstString(config.lastFrameAssetId,config.endFrameAssetId,values.lastFrameAssetId,values.endFrameAssetId,values["last-frame"]))
    throw fail("Gemini Omni last-frame locking is not yet supported by the workflow contract.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  const operation=firstString(config.operation)||(sourceVideoAssetId||previousInteractionId?"edit":"generate");
  const allAssetIds=[sourceVideoAssetId,startFrameAssetId,...referenceImageAssetIds,...referenceVideoAssetIds,...referenceAudioAssetIds].filter(Boolean);
  if(new Set(allAssetIds).size!==allAssetIds.length)throw fail("A Gemini Omni asset cannot be assigned to more than one source/reference role.","VIDEO_WORKFLOW_CLOUD_ASSET_ROLE_CONFLICT");
  if(!prompt)throw fail("Gemini Omni video generation requires a non-empty prompt.","PROMPT_REQUIRED");
  if(!["generate","edit","extend"].includes(operation))throw fail("Gemini Omni operation must be generate, edit or extend.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  if(operation==="generate"&&(sourceVideoAssetId||previousInteractionId))throw fail("Gemini Omni generate mode cannot include a source video or previous interaction.","VIDEO_WORKFLOW_CLOUD_OPERATION_MISMATCH");
  if(["edit","extend"].includes(operation)&&!sourceVideoAssetId&&!previousInteractionId)throw fail("Gemini Omni edit and extend require a source video or previous interaction.","VIDEO_WORKFLOW_CLOUD_OPERATION_MISMATCH");
  if(sourceVideoAssetId&&startFrameAssetId)throw fail("Gemini Omni source-video and first-frame inputs must be separate operations.","VIDEO_WORKFLOW_CLOUD_OPERATION_MISMATCH");
  if(referenceAudioAssetIds.length||config.audioMode==="reference"||values.audioMode==="reference")throw fail("Gemini Omni workflow quotes do not yet support reference-audio inputs.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  const durationSeconds=Number(config.durationSeconds??config.duration??5);
  if(!Number.isInteger(durationSeconds)||durationSeconds<3||durationSeconds>10)throw fail("Gemini Omni duration must be between 3 and 10 seconds.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  const aspectRatio=String(config.aspectRatio??"16:9");
  if(!["16:9","9:16"].includes(aspectRatio))throw fail("Gemini Omni supports 16:9 or 9:16 output only.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  const resolution=String(config.resolution??"720p");
  if(!["provider_default","720p"].includes(resolution))throw fail("Gemini Omni workflow quotes currently support 720p output only.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  if(1+(sourceVideoAssetId?1:0)+(startFrameAssetId?1:0)+referenceImageAssetIds.length+referenceVideoAssetIds.length>10)
    throw fail("Gemini Omni workflow input exceeds the ten-part limit.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  const normalized={
    requestId,projectId:projectId.trim(),provider:"google",model:"gemini-omni-1.1-flash",
    operation,prompt,durationSeconds,aspectRatio,resolution,
    rightsConfirmed:config.rightsConfirmed===true,
    outputFormat:"mp4",
    ...(sourceVideoAssetId?{sourceVideoAssetId}:{}),
    ...(startFrameAssetId?{startFrameAssetId}:{}),
    ...(referenceImageAssetIds.length?{referenceImageAssetIds}:{}),
    ...(referenceVideoAssetIds.length?{referenceVideoAssetIds}:{}),
    ...(previousInteractionId?{previousInteractionId}:{})
  };
  const requestHash=createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
  const input=deepFreeze({...normalized,requestHash});
  return deepFreeze({
    provider:"google",model:"gemini-omni-1.1-flash",operation,
    requestId,projectId:projectId.trim(),requestHash,input
  });
}

function createLumaWorkflowRequest({values,config,projectId,requestId}){
 const prompt=firstString(values.prompt,values.text,values.input,config.prompt);
 const requestedOperation=String(config.operation??"generate");
 if(!["generate","edit","reframe"].includes(requestedOperation))
  throw fail("Luma Workflow Canvas supports generation, video edit and video reframe; extension remains gated until source-generation ownership is verified.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 const startFrameAssetId=firstString(values.startFrameAssetId,values["start-frame"],values.image,values.referenceImage,values.reference,
  config.startFrameAssetId,config.referenceAssetId);
 const endFrameAssetId=firstString(values.endFrameAssetId,values["end-frame"],config.endFrameAssetId);
 const sourceVideoAssetId=firstString(values.sourceVideoAssetId,values.sourceVideo,values.video,config.sourceVideoAssetId);
 const keyframeAssetIds=assetList(config.keyframeAssetIds??values.keyframeAssetIds,"Luma keyframe assets",64);
 const keyframeIndexes=config.keyframeIndexes??values.keyframeIndexes;
 const referenceAssetIds=assetList(config.referenceAssetIds??values.referenceAssetIds??values.references,"Luma generic references",1);
 if(referenceAssetIds.length)throw fail("Luma Ray 3.2 workflow quotes accept explicit private frame assets, not a generic reference list.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 if(!prompt)throw fail("Luma Ray 3.2 requires a non-empty prompt.","PROMPT_REQUIRED");
 const durationSeconds=Number(config.durationSeconds??config.duration??5);
 if(!Number.isSafeInteger(durationSeconds))throw fail("Luma duration must be a whole number of seconds.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 const aspectRatio=String(config.aspectRatio??"16:9");
 if(!["16:9","9:16","1:1","4:3","3:4","21:9"].includes(aspectRatio))throw fail("Luma Ray 3.2 aspect ratio is unsupported.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 const resolution=String(config.resolution??"720p");
 if(!["360p","540p","720p","1080p"].includes(resolution))throw fail("Luma Ray 3.2 supports quoted 360p, 540p, 720p or 1080p output.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 const editStrength=String(config.editStrength??"flex_2");
 if(requestedOperation==="generate"){
  if(sourceVideoAssetId)throw fail("Luma generation cannot include a source video; choose Edit or Reframe instead.","VIDEO_WORKFLOW_CLOUD_OPERATION_MISMATCH");
  if(![5,10].includes(durationSeconds))throw fail("Luma Ray 3.2 generation duration must be 5 or 10 seconds.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  if(durationSeconds===10&&(startFrameAssetId||endFrameAssetId))throw fail("Luma 10-second generation requires multi-keyframe mode instead of single start/end frame inputs.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  if(keyframeAssetIds.length){
   if(!Array.isArray(keyframeIndexes)||keyframeIndexes.length!==keyframeAssetIds.length)
    throw fail("Each Luma keyframe asset requires a matching output-frame index.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
   const maxFrame=durationSeconds*24;let previous=-1;
   for(const index of keyframeIndexes){
    if(!Number.isSafeInteger(index)||index<0||index>maxFrame||index<=previous)
     throw fail("Luma keyframe indexes must be unique, strictly increasing output-frame positions within the selected duration.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
    previous=index;
   }
   if(startFrameAssetId||endFrameAssetId)throw fail("Luma multi-keyframe mode cannot be combined with separate start/end frame inputs.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  }else if(keyframeIndexes!==undefined)throw fail("Luma keyframe indexes require matching keyframe assets.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 }else{
  if(!sourceVideoAssetId)throw fail("Luma video edit and reframe require a private source-video asset from this project.","VIDEO_WORKFLOW_CLOUD_OPERATION_MISMATCH");
  if(startFrameAssetId||endFrameAssetId||keyframeAssetIds.length||keyframeIndexes!==undefined)
   throw fail("Luma source-video edit/reframe cannot be combined with generation frame anchors.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  if(requestedOperation==="edit"){
   if(![5,10].includes(durationSeconds))throw fail("Luma video edit quotes currently support the published 5- or 10-second pricing tiers; longer source edits remain blocked until pricing is verified.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
   if(!["adhere_1","adhere_2","adhere_3","flex_1","flex_2","flex_3","reimagine_1","reimagine_2","reimagine_3"].includes(editStrength))
    throw fail("Luma edit strength is unsupported.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  }else{
   if(durationSeconds<2||durationSeconds>10)throw fail("Luma reframe source duration must be 2–10 seconds.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
   if(resolution==="1080p")throw fail("Luma 1080p reframe is not enabled for this workflow until the provider account capability is verified.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  }
 }
 const sourcePosition=config.sourcePosition;
 if(sourcePosition!==undefined){
  if(requestedOperation!=="reframe"||!sourcePosition||typeof sourcePosition!=="object"||Array.isArray(sourcePosition)||
   !Number.isFinite(sourcePosition.x_norm)||sourcePosition.x_norm< -2||sourcePosition.x_norm>2||
   !Number.isFinite(sourcePosition.y_norm)||sourcePosition.y_norm< -2||sourcePosition.y_norm>2||
   !Number.isFinite(sourcePosition.w_norm)||sourcePosition.w_norm<=0||sourcePosition.w_norm>2||
   !Number.isFinite(sourcePosition.h_norm)||sourcePosition.h_norm<=0||sourcePosition.h_norm>2)
   throw fail("Luma sourcePosition is valid only for reframe and requires normalized coordinates with positive width and height.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 }
 if((startFrameAssetId||endFrameAssetId||keyframeAssetIds.length||sourceVideoAssetId)&&config.rightsConfirmed!==true)
  throw fail("Explicit rights clearance is required for Luma source media.","MEDIA_RIGHTS_REQUIRED");
 const allAssetIds=[startFrameAssetId,endFrameAssetId,sourceVideoAssetId,...keyframeAssetIds].filter(Boolean);
 if(new Set(allAssetIds).size!==allAssetIds.length)throw fail("A Luma source asset cannot be assigned to more than one input role.","VIDEO_WORKFLOW_CLOUD_ASSET_ROLE_CONFLICT");
 const normalized={...normalizeVideoGenerationRequest({
  requestId,projectId:projectId.trim(),provider:"luma",model:"ray-3.2",
  prompt,operation:requestedOperation,durationSeconds,aspectRatio,resolution,audioMode:"none",
  ...(startFrameAssetId?{startFrameAssetId}:{}),
  ...(endFrameAssetId?{endFrameAssetId}:{})
 }),rightsConfirmed:config.rightsConfirmed===true,operation:requestedOperation};
 if(sourceVideoAssetId)normalized.sourceVideoAssetId=sourceVideoAssetId;
 if(requestedOperation==="edit")normalized.editStrength=editStrength;
 if(sourcePosition!==undefined)normalized.sourcePosition={...sourcePosition};
 if(keyframeAssetIds.length){
  normalized.keyframeAssetIds=keyframeAssetIds;
  normalized.keyframeIndexes=[...keyframeIndexes];
 }
 const operation=requestedOperation==="edit"?"video_edit":requestedOperation==="reframe"?"video_reframe":"generate";
 const requestHash=createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
 const input=deepFreeze({...normalized,requestHash});
 return deepFreeze({provider:"luma",model:"ray-3.2",operation,requestId,projectId:projectId.trim(),requestHash,input});
}

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function createGoogleVeoWorkflowRequest({values,config,projectId,requestId,model}){
 const prompt=firstString(values.prompt,values.text,values.input,config.prompt);
 if(!prompt||prompt.length>1000)throw fail("Google Veo requires a prompt of at most 1,000 characters.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 const durationSeconds=Number(config.durationSeconds??config.duration??8);
 if(![4,6,8].includes(durationSeconds))throw fail("Google Veo duration must be 4, 6 or 8 seconds.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 const resolution=String(config.resolution??"720p");
 if(!["720p","1080p"].includes(resolution))throw fail("Google Veo supports 720p or 1080p output.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 const aspectRatio=String(config.aspectRatio??"16:9");
 if(!["16:9","9:16"].includes(aspectRatio))throw fail("Google Veo supports 16:9 or 9:16 output.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 const generateAudio=config.generateAudio!==false;
 if(typeof generateAudio!=="boolean")throw fail("Google Veo generateAudio must be a boolean.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 const sampleCount=Number(config.sampleCount??1);
 if(!Number.isInteger(sampleCount)||sampleCount<1||sampleCount>4)throw fail("Google Veo sampleCount must be an integer from 1 to 4.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 const negativePrompt=firstString(config.negativePrompt,values.negativePrompt);
 if(negativePrompt.length>1000)throw fail("Google Veo negative prompt exceeds 1,000 characters.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 const seed=config.seed;
 if(seed!==undefined&&(!Number.isSafeInteger(seed)||seed<0||seed>4294967295))throw fail("Google Veo seed must be an unsigned 32-bit integer.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 const personGeneration=String(config.personGeneration??"allow_adult");
 if(!["allow_adult","disallow"].includes(personGeneration))throw fail("Google Veo person-generation setting is unsupported.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 const referenceImageAssetIds=assetList(config.referenceImageAssetIds??values.referenceImageAssetIds??values.references,"Google Veo reference images",3);
 if(referenceImageAssetIds.some(id=>!UUID.test(id)))throw fail("Google Veo references must be private project image asset IDs.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
 if(referenceImageAssetIds.length&&config.rightsConfirmed!==true)throw fail("Confirm rights to use every Google Veo reference image before generation.","MEDIA_RIGHTS_REQUIRED");
 const providerInput={prompt,durationSeconds,resolution,aspectRatio,generateAudio,sampleCount,personGeneration,
  ...(referenceImageAssetIds.length?{referenceImageAssetIds}:{}),
  ...(negativePrompt?{negativePrompt}:{}),...(seed!==undefined?{seed}:{})};
 const normalized={requestId,projectId:projectId.trim(),provider:"google-veo",model,operation:"video.generate",...providerInput};
 const requestHash=createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
 const input=deepFreeze({...normalized,providerInput,requestHash});
 return deepFreeze({provider:"google-veo",model,operation:"video.generate",requestId,projectId:projectId.trim(),requestHash,input});
}

function createHeyGenWorkflowRequest({values,config,projectId,requestId,model}){
  if(!["avatar-iv","avatar-v"].includes(model))throw fail("HeyGen workflow generation supports only explicitly registered Avatar IV or Avatar V models.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  const prompt=firstString(values.script,values.prompt,values.text,config.script,config.prompt);
  const voiceId=firstString(values.voiceId,values.voice_id,config.voiceId,config.voice_id);
  const durationSeconds=Number(config.durationSeconds??config.duration??values.durationSeconds);
  if(!/^[A-Za-z0-9_-]{1,160}$/.test(voiceId))throw fail("HeyGen requires a valid voice ID.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  if(!prompt||prompt.length>50000)throw fail("HeyGen requires a non-empty script of at most 50,000 characters.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  if(!Number.isFinite(durationSeconds)||durationSeconds<1||durationSeconds>300)throw fail("HeyGen requires an explicit duration estimate between 1 and 300 seconds.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  const resolution=String(config.resolution??"1080p"),aspectRatio=String(config.aspectRatio??"auto");
  if(!["720p","1080p"].includes(resolution)||!["auto","16:9","9:16","4:5","5:4","1:1"].includes(aspectRatio))
   throw fail("HeyGen resolution or aspect ratio is unsupported.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  let providerInput;
  if(model==="avatar-iv"){
   const imageAssetId=firstString(values.imageAssetId,values.image_asset_id,values.image,config.imageAssetId,config.image_asset_id);
   if(!UUID.test(imageAssetId))throw fail("HeyGen Avatar IV requires a project-owned image asset ID.","VIDEO_WORKFLOW_CLOUD_ASSET_REQUIRED");
   const expressiveness=String(config.expressiveness??"low");
   if(!["low","medium","high"].includes(expressiveness))throw fail("HeyGen Avatar IV expressiveness is unsupported.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
   const motionPrompt=firstString(config.motionPrompt,config.motion_prompt);
   if(motionPrompt.length>1000)throw fail("HeyGen motion prompt exceeds 1,000 characters.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
   providerInput={type:"image",image_asset_id:imageAssetId,script:prompt,voice_id:voiceId,durationSeconds,resolution,aspect_ratio:aspectRatio,expressiveness,
    ...(motionPrompt?{motion_prompt:motionPrompt}:{})};
  }else{
   const avatarId=firstString(config.avatarLookId,config.avatar_look_id,config.avatarId,config.avatar_id),referenceLookId=firstString(config.referenceLookId,config.reference_look_id);
   if(!/^[A-Za-z0-9_-]{1,160}$/.test(avatarId)||!/^[A-Za-z0-9_-]{1,160}$/.test(referenceLookId))
    throw fail("HeyGen Avatar V requires an explicitly selected avatar ID and reference look ID.","VIDEO_WORKFLOW_CLOUD_AVATAR_REQUIRED");
   if(config.moreBlinking!==undefined&&typeof config.moreBlinking!=="boolean")
    throw fail("HeyGen Avatar V moreBlinking must be a boolean.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
   const motionPrompt=firstString(config.motionPrompt,config.motion_prompt);
   if(motionPrompt.length>1000)throw fail("HeyGen motion prompt exceeds 1,000 characters.","VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
   providerInput={type:"avatar",avatar_id:avatarId,script:prompt,voice_id:voiceId,durationSeconds,resolution,aspect_ratio:aspectRatio,
    engine:{type:"avatar_v",reference_look_id:referenceLookId,more_blinking:config.moreBlinking===true},
    ...(motionPrompt?{motion_prompt:motionPrompt}:{})};
  }
  const normalized={requestId,projectId:projectId.trim(),provider:"heygen",model,operation:"video.generate",providerInput};
  const requestHash=createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
  const input=deepFreeze({...normalized,requestHash});
  return deepFreeze({provider:"heygen",model,operation:"video.generate",requestId,projectId:projectId.trim(),requestHash,input});
}
/**
 * Build the immutable, provider-bound input for a governed cloud video job.
 *
 * This is deliberately a contract builder, not an enqueue shortcut: callers
 * must still authenticate/authorize the project, resolve assets server-side,
 * obtain a quote, bind an explicit approval, reserve funds and use the durable
 * cloud enqueue/ledger. No provider or storage network calls occur here.
 *
 * Runway Model Router and Luma Ray 3.2 have dedicated governed quote/approval
 * adapters, private-source resolution, durable workers and task-level settlement.
 */
function createReplicateWorkflowRequest({values,config,projectId,requestId,model}){
 if(typeof projectId!=="string"||!projectId.trim()||projectId.length>160)throw fail("A saved project ID is required for Replicate workflow execution.","VIDEO_WORKFLOW_CLOUD_PROJECT_REQUIRED");
 if(typeof requestId!=="string"||!/^[A-Za-z0-9._:-]{1,160}$/.test(requestId))throw fail("A stable workflow request ID is required for Replicate execution.","VIDEO_WORKFLOW_CLOUD_REQUEST_ID_REQUIRED");
 const raw=config.providerInput;
 if(!raw||typeof raw!=="object"||Array.isArray(raw))throw fail("Replicate workflow requires a model-specific providerInput object.","VIDEO_WORKFLOW_CLOUD_INPUT_INVALID");
 const prompt=firstString(values.prompt,values.text,values.input,config.prompt,raw.prompt);
 if(!prompt||prompt.length>12000)throw fail("Replicate workflow requires a resolved prompt of at most 12,000 characters.","PROMPT_REQUIRED");
 const durationSeconds=Number(config.durationSeconds??raw.durationSeconds);
 const estimatedRuntimeSeconds=Number(config.estimatedRuntimeSeconds);
 if(!Number.isFinite(durationSeconds)||durationSeconds<=0||durationSeconds>180)throw fail("Replicate workflow requires a bounded output duration.","VIDEO_WORKFLOW_CLOUD_INPUT_INVALID");
 if(!Number.isFinite(estimatedRuntimeSeconds)||estimatedRuntimeSeconds<=0||estimatedRuntimeSeconds>1800)throw fail("Replicate workflow requires an explicit estimatedRuntimeSeconds between 1 and 1,800.","VIDEO_WORKFLOW_CLOUD_INPUT_INVALID");
 const forbidden=new Set(["version","webhook","webhook_events_filter","webhook_url","callback_url","api_token","authorization","owner_id","project_id","request_id","image","video","start_image","reference_image","reference_images","image_url","video_url"]);
 const inspect=(value,depth=0)=>{
  if(depth>4)throw fail("Replicate providerInput nesting is too deep.","VIDEO_WORKFLOW_CLOUD_INPUT_INVALID");
  if(typeof value==="string"){if(value.length>12000||/^(?:https?:\/\/|data:)/i.test(value))throw fail("Replicate providerInput cannot contain remote URLs or raw data URLs.","VIDEO_WORKFLOW_CLOUD_INPUT_INVALID");return;}
  if(value===null||typeof value==="boolean")return;
  if(typeof value==="number"){if(!Number.isFinite(value))throw fail("Replicate providerInput contains a non-finite number.","VIDEO_WORKFLOW_CLOUD_INPUT_INVALID");return;}
  if(Array.isArray(value)){if(value.length>32)throw fail("Replicate providerInput array is too large.","VIDEO_WORKFLOW_CLOUD_INPUT_INVALID");for(const item of value)inspect(item,depth+1);return;}
  if(value&&typeof value==="object"){for(const [key,item] of Object.entries(value)){if(!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key)||forbidden.has(key.toLowerCase()))throw fail("Replicate providerInput contains a reserved or invalid key.","VIDEO_WORKFLOW_CLOUD_INPUT_INVALID");inspect(item,depth+1);}return;}
  throw fail("Replicate providerInput contains an unsupported value.","VIDEO_WORKFLOW_CLOUD_INPUT_INVALID");
 };
 inspect(raw);
 const providerInput={...raw,prompt};
 if(Buffer.byteLength(JSON.stringify(providerInput),"utf8")>24000)throw fail("Replicate providerInput exceeds the 24 KiB limit.","VIDEO_WORKFLOW_CLOUD_INPUT_INVALID");
 return deepFreeze({provider:"replicate",model,projectId,requestId,prompt,durationSeconds,estimatedRuntimeSeconds,providerInput});
}

export function createVideoWorkflowCloudRequest({
  node, values = {}, projectId, requestId
} = {}) {
  if (!node || node.kind !== "video.generate") {
    throw fail("Only video.generate workflow nodes are supported by this cloud contract.", "VIDEO_WORKFLOW_CLOUD_NODE_UNSUPPORTED");
  }
  if (!values || typeof values !== "object" || Array.isArray(values)) {
    throw fail("Workflow node values must be an object.");
  }
  const config = node.config && typeof node.config === "object" && !Array.isArray(node.config)
    ? node.config : {};
  const provider = firstString(config.provider);
  const model = firstString(config.model);
  if(provider==="google-veo"&&["veo-3.1-generate-001","veo-3.1-fast-generate-001"].includes(model)){
    if(typeof projectId!=="string"||!projectId.trim()||projectId.length>160)throw fail("A saved project ID is required for Google Veo workflow execution.","VIDEO_WORKFLOW_CLOUD_PROJECT_REQUIRED");
    if(typeof requestId!=="string"||!/^[A-Za-z0-9._:-]{1,160}$/.test(requestId))throw fail("A stable workflow request ID is required for idempotent cloud execution.","VIDEO_WORKFLOW_CLOUD_REQUEST_ID_REQUIRED");
    return createGoogleVeoWorkflowRequest({values,config,projectId,requestId,model});
  }
  if(provider==="heygen"&&["avatar-iv","avatar-v"].includes(model)){
    if(typeof projectId!=="string"||!projectId.trim()||projectId.length>160)throw fail("A saved project ID is required for HeyGen workflow execution.","VIDEO_WORKFLOW_CLOUD_PROJECT_REQUIRED");
    if(typeof requestId!=="string"||!/^[A-Za-z0-9._:-]{1,160}$/.test(requestId))throw fail("A stable workflow request ID is required for idempotent cloud execution.","VIDEO_WORKFLOW_CLOUD_REQUEST_ID_REQUIRED");
    return createHeyGenWorkflowRequest({values,config,projectId,requestId,model});
  }
  if(provider==="replicate"&&/^[a-z0-9][a-z0-9._/-]{1,180}$/i.test(model)&&!model.includes("..")){
    return createReplicateWorkflowRequest({values,config,projectId,requestId,model});
  }
  if(provider==="luma"&&model==="ray-3.2"){
    if(typeof projectId!=="string"||!projectId.trim()||projectId.length>160)throw fail("A saved project ID is required for Luma cloud video execution.","VIDEO_WORKFLOW_CLOUD_PROJECT_REQUIRED");
    if(typeof requestId!=="string"||!/^[A-Za-z0-9._:-]{1,160}$/.test(requestId))throw fail("A stable workflow request ID is required for idempotent cloud execution.","VIDEO_WORKFLOW_CLOUD_REQUEST_ID_REQUIRED");
    return createLumaWorkflowRequest({values,config,projectId,requestId});
  }
  if(provider==="runway"&&DIRECT_RUNWAY_MODELS.has(model)){
    if(typeof projectId!=="string"||!projectId.trim()||projectId.length>160)throw fail("A saved project ID is required for direct Runway cloud execution.","VIDEO_WORKFLOW_CLOUD_PROJECT_REQUIRED");
    if(typeof requestId!=="string"||!/^[A-Za-z0-9._:-]{1,160}$/.test(requestId))throw fail("A stable workflow request ID is required for idempotent cloud execution.","VIDEO_WORKFLOW_CLOUD_REQUEST_ID_REQUIRED");
    return createRunwayDirectWorkflowRequest({values,config,projectId,requestId,model});
  }
  if (provider === "google" && model === "gemini-omni-1.1-flash") {
    if (typeof projectId !== "string" || !projectId.trim() || projectId.length > 160) {
      throw fail("A saved project ID is required for cloud video workflow execution.", "VIDEO_WORKFLOW_CLOUD_PROJECT_REQUIRED");
    }
    if (typeof requestId !== "string" || !/^[A-Za-z0-9._:-]{1,160}$/.test(requestId)) {
      throw fail("A stable workflow request ID is required for idempotent cloud execution.", "VIDEO_WORKFLOW_CLOUD_REQUEST_ID_REQUIRED");
    }
    return createGoogleOmniWorkflowRequest({node,values,config,projectId,requestId});
  }
  if (provider !== "runway" || model !== "model-router") {
    throw fail("Only registered Runway, Google Omni, Google Veo, HeyGen and Luma workflow adapters are supported.", "VIDEO_WORKFLOW_CLOUD_ADAPTER_UNAVAILABLE");
  }
  if (typeof projectId !== "string" || !projectId.trim() || projectId.length > 160) {
    throw fail("A saved project ID is required for cloud video workflow execution.", "VIDEO_WORKFLOW_CLOUD_PROJECT_REQUIRED");
  }
  if (typeof requestId !== "string" || !/^[A-Za-z0-9._:-]{1,160}$/.test(requestId)) {
    throw fail("A stable workflow request ID is required for idempotent cloud execution.", "VIDEO_WORKFLOW_CLOUD_REQUEST_ID_REQUIRED");
  }

  const prompt = firstString(values.prompt, values.text, values.input, config.prompt);
  const sourceVideoAssetId = firstString(
    values.sourceVideoAssetId, values.sourceVideo, values.video,
    config.sourceVideoAssetId
  );
  const startFrameAssetId = firstString(
    values.startFrameAssetId, values["start-frame"], values.image, values.referenceImage, values.reference, config.startFrameAssetId, config.referenceAssetId
  );
  const referenceAssetIds = assetList(
    config.referenceImageAssetIds ?? values.referenceImageAssetIds ?? values.references,
    "Reference images", 4
  );
  const referenceVideoAssetIds = assetList(
    config.referenceVideoAssetIds ?? values.referenceVideoAssetIds,
    "Reference videos", 1
  );
  const referenceAudioAssetIds = assetList(
    config.referenceAudioAssetIds ?? values.referenceAudioAssetIds ??
      (firstString(values.referenceAudioAssetId, config.referenceAudioAssetId)
        ? [firstString(values.referenceAudioAssetId, config.referenceAudioAssetId)] : []),
    "Reference audio", 1
  );

  const allAssetIds = [
    sourceVideoAssetId,
    startFrameAssetId,
    ...referenceAssetIds,
    ...referenceVideoAssetIds,
    ...referenceAudioAssetIds
  ].filter(Boolean);
  if (new Set(allAssetIds).size !== allAssetIds.length) {
    throw fail(
      "A workflow asset cannot be assigned to more than one source/reference role.",
      "VIDEO_WORKFLOW_CLOUD_ASSET_ROLE_CONFLICT"
    );
  }

  const derivedOperation = sourceVideoAssetId
    ? "video-to-video"
    : startFrameAssetId || referenceAssetIds.length
      ? "image-to-video"
      : "text-to-video";
  const requestedOperation = firstString(config.operation);
  if (requestedOperation && requestedOperation !== derivedOperation) {
    throw fail("Configured operation does not match the connected source assets.", "VIDEO_WORKFLOW_CLOUD_OPERATION_MISMATCH");
  }
  if (!prompt) throw fail("Video generation requires a non-empty prompt.", "PROMPT_REQUIRED");
  if (startFrameAssetId && referenceAssetIds.includes(startFrameAssetId)) {
    throw fail("The first-frame asset cannot also appear in the reference-image list.");
  }
  if (startFrameAssetId && referenceAssetIds.length > 3) {
    throw fail("Runway Model Router accepts at most four images including the first frame.");
  }
  if (derivedOperation !== "video-to-video" && referenceVideoAssetIds.length) {
    throw fail("Reference videos require a source video and the video-to-video operation.");
  }
  const audioMode = config.audioMode ?? "provider_default";
  if (audioMode === "reference" && referenceAudioAssetIds.length !== 1) {
    throw fail("Reference audio mode requires exactly one connected reference-audio asset.");
  }
  if (audioMode !== "reference" && referenceAudioAssetIds.length) {
    throw fail("Reference-audio assets require audioMode=reference.");
  }

  const normalized = normalizeVideoGenerationRequest({
    requestId,
    projectId: projectId.trim(),
    provider,
    model,
    operation: derivedOperation,
    prompt,
    negativePrompt: config.negativePrompt ?? values.negativePrompt,
    durationSeconds: Number(config.durationSeconds ?? config.duration ?? 5),
    aspectRatio: config.aspectRatio ?? "16:9",
    resolution: config.resolution ?? "provider_default",
    audioMode,
    referenceAssetIds,
    referenceVideoAssetIds,
    referenceAudioAssetIds,
    ...(sourceVideoAssetId ? { sourceVideoAssetId } : {}),
    ...(startFrameAssetId ? { startFrameAssetId } : {}),
    ...(config.seed != null ? { seed: config.seed } : {})
  });

  if (normalized.durationSeconds < 2 || normalized.durationSeconds > 30) {
    throw fail("Runway Model Router duration must be between 2 and 30 seconds.", "VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  }
  if (!["provider_default", "480p", "720p", "1080p", "4k"].includes(normalized.resolution)) {
    throw fail("Runway Model Router resolution is unsupported.", "VIDEO_WORKFLOW_CLOUD_CAPABILITY_UNSUPPORTED");
  }

  const requestHash = createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
  const input = deepFreeze({ ...normalized, requestHash });
  return deepFreeze({
    provider,
    model,
    operation: derivedOperation,
    requestId,
    projectId: projectId.trim(),
    requestHash,
    input
  });
}
