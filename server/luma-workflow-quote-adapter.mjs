import { estimateLumaRay32Cost } from "./luma-video-pricing.mjs";

const fail=(message,code)=>Object.assign(new Error(message),{code});
const RATE=/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,9})?$/;

/**
 * Non-billable Luma quote adapter. It validates the exact Ray 3.2 request
 * contract locally and estimates published credits at the account's configured
 * USD-per-credit rate. It never uploads files or calls Luma's network API.
 */
export function createLumaWorkflowQuoteAdapter({client,usdPerCredit,sourceMetadataResolver=null,now=()=>new Date()}={}){
 if(!client||typeof client.prepareInput!=="function")throw new TypeError("Luma workflow quote adapter requires a Ray 3.2 request validator.");
 const rateText=String(usdPerCredit??"").trim();
 if(!RATE.test(rateText)||Number(rateText)<=0||Number(rateText)>1000)throw fail("LUMA_USD_PER_CREDIT must be an explicit positive account/contract rate.","LUMA_BILLING_RATE_REQUIRED");
 if(typeof now!=="function")throw new TypeError("Luma quote clock must be a function.");
 async function prepareInput(input,{job}={}){
  if(!input||typeof input!=="object"||Array.isArray(input)||input.provider!=="luma"||input.model!=="ray-3.2")
   throw fail("Luma workflow quote requires the exact provider/model contract.","VIDEO_WORKFLOW_CLOUD_ADAPTER_UNAVAILABLE");
  const prepared={...input,user_id:job?.owner_id,workflowDurationSeconds:input.durationSeconds};
  if(input.sourceVideoAssetId){
   if(typeof input.sourceVideoAssetId!=="string"||!input.sourceVideoAssetId.trim())
    throw fail("Luma source-video asset ID is invalid.","VIDEO_WORKFLOW_CLOUD_ASSET_INVALID");
   prepared.sourceVideo={file_id:input.sourceVideoAssetId};
  }
  if(input.startFrameAssetId){
   if(typeof input.startFrameAssetId!=="string")throw fail("Luma first-frame asset ID is invalid.","VIDEO_WORKFLOW_CLOUD_ASSET_INVALID");
   prepared.startFrame={file_id:input.startFrameAssetId};
  }
  if(input.endFrameAssetId){
   if(typeof input.endFrameAssetId!=="string")throw fail("Luma last-frame asset ID is invalid.","VIDEO_WORKFLOW_CLOUD_ASSET_INVALID");
   prepared.endFrame={file_id:input.endFrameAssetId};
  }
  if(input.editKeyframeAssetIds!==undefined){
   if(!Array.isArray(input.editKeyframeAssetIds)||input.editKeyframeAssetIds.length<1||input.editKeyframeAssetIds.length>64||
      !Array.isArray(input.editKeyframeIndexes)||input.editKeyframeIndexes.length!==input.editKeyframeAssetIds.length)
    throw fail("Luma edit keyframe assets and indexes must contain 1–64 matching entries.","VIDEO_WORKFLOW_CLOUD_ASSET_INVALID");
   prepared.editKeyframes=input.editKeyframeAssetIds.map(assetId=>{
    if(typeof assetId!=="string"||!assetId.trim())throw fail("Luma edit keyframe asset ID is invalid.","VIDEO_WORKFLOW_CLOUD_ASSET_INVALID");
    return {file_id:assetId};
   });
   prepared.editKeyframeIndexes=[...input.editKeyframeIndexes];
  }
  if(input.keyframeAssetIds!==undefined){
   if(!Array.isArray(input.keyframeAssetIds)||input.keyframeAssetIds.length<1||input.keyframeAssetIds.length>64||
      !Array.isArray(input.keyframeIndexes)||input.keyframeIndexes.length!==input.keyframeAssetIds.length)
    throw fail("Luma keyframe assets and indexes must contain 1–64 matching entries.","VIDEO_WORKFLOW_CLOUD_ASSET_INVALID");
   prepared.keyframes=input.keyframeAssetIds.map(assetId=>{
    if(typeof assetId!=="string"||!assetId.trim())throw fail("Luma keyframe asset ID is invalid.","VIDEO_WORKFLOW_CLOUD_ASSET_INVALID");
    return {file_id:assetId};
   });
   prepared.keyframeIndexes=[...input.keyframeIndexes];
  }
  const payload=await client.prepareInput(prepared);
  let sourceMetadata=null;
  if(input.operation==="edit"&&typeof sourceMetadataResolver==="function"){
   sourceMetadata=await sourceMetadataResolver({
    ownerId:job?.owner_id,projectId:job?.project_id||null,assetId:input.sourceVideoAssetId
   });
  }
  return {...payload,workflowDurationSeconds:input.durationSeconds,...(sourceMetadata?{sourceMetadata}:{})};
 }
 async function preflight(prepared,{sourceMetadata=prepared?.sourceMetadata||null}={}){
  if(!prepared||prepared.model!=="ray-3.2"||!["video","video_edit","video_reframe"].includes(prepared.type)||!prepared.video)
   throw fail("Luma quote input did not normalize to a supported Ray 3.2 video operation.","VIDEO_WORKFLOW_QUOTE_INVALID");
  const operation=prepared.type;
  const sourceDurationSeconds=Number(sourceMetadata?.sourceDurationSeconds??sourceMetadata?.durationSeconds);
  let duration;
  if(operation==="video_reframe")duration=Math.ceil(sourceDurationSeconds);
  else if(operation==="video_edit"){
   if(!Number.isFinite(sourceDurationSeconds)||sourceDurationSeconds<=0)
    throw fail("Luma video edits require a server-verified source duration before pricing.","VIDEO_WORKFLOW_QUOTE_INVALID");
   if(sourceDurationSeconds>10)
    throw fail("Luma publishes edit prices only for 5- and 10-second tiers; sources longer than 10 seconds are blocked until an applicable rate is published.","LUMA_EDIT_PRICING_DURATION_UNSUPPORTED");
   duration=sourceDurationSeconds<=5?5:10;
   if(Number(prepared.workflowDurationSeconds)!==duration)
    throw fail("Luma edit quote tier must cover the verified source duration; refusing an underpriced edit.","LUMA_EDIT_QUOTE_DURATION_MISMATCH");
  }else duration=Number(String(prepared.video.duration||"").replace(/s$/,""));
  const resolution=prepared.video.resolution;
  if(!Number.isFinite(duration)||duration<=0)
   throw fail("Luma operation quote requires a verified source duration.","VIDEO_WORKFLOW_QUOTE_INVALID");
  const estimate=estimateLumaRay32Cost({operation,resolution,durationSeconds:duration,pricingDate:new Date(now()).toISOString().slice(0,10)});
  const estimatedUsd=Number((estimate.credits*Number(rateText)).toFixed(6));
  if(!Number.isSafeInteger(estimate.credits)||estimate.credits<=0||!Number.isFinite(estimatedUsd)||estimatedUsd<=0)
   throw fail("Luma quote could not be converted using the configured account rate.","VIDEO_WORKFLOW_QUOTE_INVALID");
  return Object.freeze({
   provider:"luma",model:"ray-3.2",estimatedCredits:estimate.credits,estimatedUsd,
   currency:"USD",billable:false,configId:"luma-ray32",
   pricingSource:"luma_ray32_published_credits_contract_rate",pricingUrl:estimate.pricingSource,pricingDate:estimate.pricingDate,
   pricingFormula:estimate.pricingFormula,creditToUsdRate:rateText,
   pricingStatus:estimate.pricingStatus
  });
 }
 return Object.freeze({prepareInput,preflight});
}
