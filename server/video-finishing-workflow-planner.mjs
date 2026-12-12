import { estimateRunwayVideoCredits } from "./runway-video-pricing.mjs";

const fail=(message,code="VIDEO_FINISHING_PLAN_INVALID")=>Object.assign(new Error(message),{code});
const finite=(value,min,max)=>typeof value==="number"&&Number.isFinite(value)&&value>=min&&value<=max;
const FRAME_RATES=new Map([[24,24],[25,25],[30,30],[48,48],[50,50],[60,60],[120,120],["23_98",23.98],["29_97",29.97],["59_94",59.94]]);
const round=value=>Math.round((value+Number.EPSILON)*1e6)/1e6;
const micros=usd=>Math.round(usd*1_000_000);
const dateShape=value=>typeof value==="string"&&/^20\d{2}-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/.test(value)&&!Number.isNaN(Date.parse(value))&&new Date(value+"T00:00:00Z").toISOString().slice(0,10)===value;

/**
 * Build a planning-only finishing sequence using the exact published Runway
 * pricing formulas already maintained by the platform. This does not inspect
 * assets, contact providers, reserve credits or authorize execution.
 */
export function planVideoFinishingWorkflow({
 sourceDurationSeconds,sourceWidth,sourceHeight,sourceFrameRate,sourceDynamicRange,
 steps,resolution,targetFrameRate,maxEstimatedUsd=100,pricingDate=new Date().toISOString().slice(0,10),hdrInputWidth,hdrInputHeight
}={}){
 const maxSourceDuration=Array.isArray(steps)&&steps.some(step=>step==="upscale"||step==="hdr")?30:300;
 if(!finite(sourceDurationSeconds,0.1,maxSourceDuration))throw fail("The selected finishing operations support source clips from 0.1 to "+maxSourceDuration+" seconds.");
 if(!Number.isSafeInteger(sourceWidth)||sourceWidth<16||sourceWidth>4096||!Number.isSafeInteger(sourceHeight)||sourceHeight<16||sourceHeight>4096)throw fail("Verified source width and height between 16 and 4096 pixels are required.");
 if(!FRAME_RATES.has(sourceFrameRate))throw fail("Source frame rate must be a supported exact frame-rate value.");
 if(!["sdr","hdr"].includes(sourceDynamicRange))throw fail("Source dynamic range must be explicitly identified as sdr or hdr.");
 if(!Array.isArray(steps)||steps.length<1||steps.length>3)throw fail("Choose between one and three finishing operations.");
 if(!finite(maxEstimatedUsd,0.01,100000))throw fail("Maximum estimated spend must be between $0.01 and $100,000.");
 if(!dateShape(pricingDate))throw fail("Pricing date must be a valid YYYY-MM-DD value.");
 const allowed=new Set(["upscale","frame_rate","hdr"]);
 if(new Set(steps).size!==steps.length||steps.some(step=>!allowed.has(step)))throw fail("Finishing operations must be unique supported values: upscale, frame_rate, hdr.");
 const order=["upscale","frame_rate","hdr"];
 const normalized=order.filter(step=>steps.includes(step));
 if(normalized.join("|")!==steps.join("|"))throw fail("Finishing operations must follow the safe order: upscale, frame-rate enhancement, then HDR conversion.");
 if(steps.includes("upscale")&&!["720p","1k","2k","4k"].includes(resolution))throw fail("Choose 720p, 1k, 2k or 4k for the upscale output.");
 if(!steps.includes("upscale")&&resolution!==undefined)throw fail("An upscale resolution is only valid when the upscale step is selected.");
 if(steps.includes("frame_rate")){
  if(!FRAME_RATES.has(targetFrameRate))throw fail("Choose a documented target frame rate.");
  if(FRAME_RATES.get(targetFrameRate)<=FRAME_RATES.get(sourceFrameRate))throw fail("Frame-rate enhancement must target a rate higher than the source.");
 }else if(targetFrameRate!==undefined)throw fail("A target frame rate is only valid when frame-rate enhancement is selected.");
 if(steps.includes("hdr")&&sourceDynamicRange!=="sdr")throw fail("HDR conversion is only offered for an explicitly verified SDR source; HDR sources must not be converted again.");
 const sourceFps=FRAME_RATES.get(sourceFrameRate);
 const estimatedFrames=Math.ceil(sourceDurationSeconds*sourceFps);
 const targetLongEdge=resolution==="4k"?4096:resolution==="2k"?2048:resolution==="1k"?1024:1280;
 const dimensionScale=steps.includes("upscale")?targetLongEdge/Math.max(sourceWidth,sourceHeight):1;
 const evenDimension=value=>Math.max(2,Math.round(value/2)*2);
 const pricedHdrWidth=hdrInputWidth??evenDimension(sourceWidth*dimensionScale);
 const pricedHdrHeight=hdrInputHeight??evenDimension(sourceHeight*dimensionScale);
 if(!Number.isSafeInteger(pricedHdrWidth)||pricedHdrWidth<16||pricedHdrWidth>4096||!Number.isSafeInteger(pricedHdrHeight)||pricedHdrHeight<16||pricedHdrHeight>4096)throw fail("Estimated HDR input dimensions must be valid dimensions no greater than 4096 pixels per side.");
 const planned=[];
 const add=(id,kind,model,capability,price,config)=>planned.push(Object.freeze({
  id,kind,adapter:"runway-cloud-worker",capability,remote:true,
  estimatedCostMicros:micros(price.estimatedUsd),
  providerEstimate:Object.freeze({provider:"runway",model:price.model,estimatedCredits:price.estimatedCredits,estimatedUsd:price.estimatedUsd,currency:price.currency,pricingDate:price.pricingDate,pricingSource:price.source,formula:price.formula,evidenceType:price.evidenceType,billable:false,settlementEligible:false}),
  config:Object.freeze({...config,provider:"runway",model:price.model})
 }));
 if(steps.includes("upscale")){
  const price=estimateRunwayVideoCredits({model:"magnific_video_upscaler_creative",durationSeconds:sourceDurationSeconds,resolution,outputFrames:estimatedFrames,inputType:"video",pricingDate});
  add("upscale","upscale","magnific_video_upscaler_creative","video.upscale",price,{resolution,outputFrames:estimatedFrames,frameRate:sourceFrameRate});
 }
 if(steps.includes("frame_rate")){
  const price=estimateRunwayVideoCredits({model:"enhance_frame_rate",durationSeconds:sourceDurationSeconds,inputVideoSeconds:sourceDurationSeconds,targetFramerate:targetFrameRate,inputType:"video",pricingDate});
  add("frame-rate","frame_rate","enhance_frame_rate","video.frame-rate",price,{sourceFrameRate,targetFrameRate});
 }
 if(steps.includes("hdr")){
  const price=estimateRunwayVideoCredits({model:"ruby",durationSeconds:sourceDurationSeconds,sourceWidth:pricedHdrWidth,sourceHeight:pricedHdrHeight,sourceDynamicRange:"sdr",outputFormat:"hdr10",inputType:"video",pricingDate});
  add("hdr","hdr","ruby","video.hdr",price,{sourceDynamicRange:"sdr",outputFormat:"hdr10",sourceWidth:pricedHdrWidth,sourceHeight:pricedHdrHeight,dimensionEstimate:steps.includes("upscale")?"post-upscale estimate":"verified source probe"});
 }
 const totalEstimatedCostMicros=planned.reduce((sum,step)=>sum+step.estimatedCostMicros,0);
 if(!Number.isSafeInteger(totalEstimatedCostMicros))throw fail("Finishing estimate exceeds the supported monetary range.");
 const totalEstimatedUsd=round(totalEstimatedCostMicros/1_000_000);
 const withinBudget=totalEstimatedUsd<=maxEstimatedUsd;
 return Object.freeze({
  version:1,planningOnly:true,pricingDate,
  source:Object.freeze({durationSeconds:sourceDurationSeconds,width:sourceWidth,height:sourceHeight,frameRate:sourceFrameRate,dynamicRange:sourceDynamicRange,estimatedSourceFrames:estimatedFrames,estimatedHdrInputWidth:pricedHdrWidth,estimatedHdrInputHeight:pricedHdrHeight,hdrDimensionsEstimated:steps.includes("upscale")}),
  steps:Object.freeze(planned),
  totalEstimatedCostMicros,totalEstimatedUsd,currency:"USD",maxEstimatedUsd,withinBudget,
  summary:Object.freeze({stepCount:planned.length,estimatedProviderCostUsd:totalEstimatedUsd,withinBudget,requiresExplicitApproval:true,executionAllowed:false,providerRequestsSubmitted:false,creditsReserved:false,sourceMutationPerformed:false}),
  executionBlockers:Object.freeze(["No provider request was submitted by this planner.","Provider/model availability and current price must be revalidated at execution.","A request-bound approval and durable spend reservation are required.","A ready worker, owner-scoped source authorization, private output ingestion and verified derivative receipt are required."]),
  disclaimer:"Published provider price estimate only; not a live quote, customer credit price, invoice or settlement record. No provider calls, credit reservations, approvals or asset mutations occurred."
 });
}
