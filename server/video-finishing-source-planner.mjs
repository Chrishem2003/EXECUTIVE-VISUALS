import { planVideoFinishingWorkflow } from "./video-finishing-workflow-planner.mjs";
import { createVideoFinishingOutputAcceptanceContract } from "./video-finishing-output-acceptance.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
const fail=(message,code="VIDEO_FINISHING_SOURCE_INVALID")=>Object.assign(new Error(message),{code});
const plain=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const TRANSFER_HDR=new Set(["smpte2084","arib-std-b67"]);
const TRANSFER_SDR=new Set(["bt709","smpte170m","iec61966-2-1","bt2020-10","bt2020-12"]);

function parseRate(value){
 if(typeof value!=="string"||value.length>40)return null;
 const match=value.match(/^([0-9]+)\/([0-9]+)$/);
 const rate=match?Number(match[1])/Number(match[2]):Number(value);
 if(!Number.isFinite(rate)||rate<=0||rate>240)return null;
 const supported=[[23.98,"23_98"],[24,24],[25,25],[29.97,"29_97"],[30,30],[48,48],[50,50],[59.94,"59_94"],[60,60],[120,120]];
 return supported.find(([candidate])=>Math.abs(rate-candidate)<0.03)?.[1]??null;
}
function dynamicRange(stream){
 const transfer=String(stream.color_transfer||"").toLowerCase();
 if(TRANSFER_HDR.has(transfer))return "hdr";
 if(TRANSFER_SDR.has(transfer))return "sdr";
 return null;
}
function outputDimensions(width,height,resolution){
 const longEdge=resolution==="4k"?4096:resolution==="2k"?2048:resolution==="1k"?1024:1280;
 const scale=longEdge/Math.max(width,height);
 const even=value=>Math.max(2,Math.round(value/2)*2);
 return {width:even(width*scale),height:even(height*scale)};
}

/**
 * Build a finishing estimate only from a project-scoped cloud asset and the
 * immutable ffprobe metadata stored by the cloud media worker.
 */
export function planVideoFinishingForCloudAsset({asset,ownerId,projectId,steps,resolution,targetFrameRate,maxEstimatedUsd=100,pricingDate=new Date().toISOString().slice(0,10)}={}){
 if(!asset||asset.id==null||!UUID.test(String(asset.id))||asset.ownerId!==ownerId||asset.projectId!==projectId||!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||"")))
  throw fail("The source asset is not available in the authorized cloud project.","VIDEO_FINISHING_SOURCE_SCOPE_INVALID");
 if(!String(asset.mediaType||"").startsWith("video/")||!HASH.test(String(asset.sha256||"")))
  throw fail("A verified video asset with a SHA-256 digest is required.","VIDEO_FINISHING_SOURCE_INVALID");
 const probe=asset.metadata?.probe;
 if(!plain(probe)||!plain(probe.format)||!Array.isArray(probe.streams))
  throw fail("Run the cloud media probe on this source before planning finishing.","VIDEO_FINISHING_SOURCE_NOT_PROBED");
 const stream=probe.streams.find(item=>item?.codec_type==="video");
 if(!plain(stream))throw fail("The source probe did not find a video stream.","VIDEO_FINISHING_SOURCE_INVALID");
 const duration=Number(probe.format.duration);
 const width=Number(stream.width),height=Number(stream.height);
 const maxDuration=Array.isArray(steps)&&steps.some(step=>step==="upscale"||step==="hdr")?30:300;
 if(!Number.isFinite(duration)||duration<=0||duration>maxDuration||!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<16||height<16||width>4096||height>4096)
  throw fail("The probed source must be 0.1–"+maxDuration+" seconds and have valid video dimensions no greater than 4096 pixels per side.","VIDEO_FINISHING_SOURCE_UNSUPPORTED");
 const frameRate=parseRate(stream.avg_frame_rate)||parseRate(stream.r_frame_rate);
 if(frameRate===null)throw fail("The source frame rate is missing or outside supported delivery rates.","VIDEO_FINISHING_SOURCE_UNSUPPORTED");
 const range=dynamicRange(stream);
 if(range===null)throw fail("The source transfer characteristic is unknown. A verified SDR or HDR color transfer is required.","VIDEO_FINISHING_SOURCE_DYNAMIC_RANGE_UNKNOWN");
 const target=steps?.includes("upscale")?outputDimensions(width,height,resolution):{width,height};
 const plan=planVideoFinishingWorkflow({
  sourceDurationSeconds:duration,sourceWidth:width,sourceHeight:height,sourceFrameRate:frameRate,sourceDynamicRange:range,
  steps,resolution,targetFrameRate,maxEstimatedUsd,pricingDate,
  hdrInputWidth:target.width,hdrInputHeight:target.height
 });
 return Object.freeze({
  ...plan,
  sourceEvidence:Object.freeze({
   assetId:asset.id,projectId:asset.projectId,sha256:asset.sha256,mediaType:asset.mediaType,
   probeMethod:"ffprobe-cloud-media-worker",probed:true,
   durationSeconds:duration,width,height,frameRate,dynamicRange:range,
   colorTransfer:String(stream.color_transfer||""),colorPrimaries:String(stream.color_primaries||""),
   estimatedPostUpscaleWidth:target.width,estimatedPostUpscaleHeight:target.height,
   dimensionsAfterUpscaleAreEstimates:steps.includes("upscale")
  }),
  outputAcceptanceContracts:Object.freeze(plan.steps.map(step=>createVideoFinishingOutputAcceptanceContract({step,sourceEvidence:{durationSeconds:duration,width,height,frameRate,dynamicRange:range}}))),
  executionBlockers:Object.freeze([...plan.executionBlockers,"The source asset and SHA-256 must be re-resolved at execution; provider output metadata must be re-probed before downstream steps.","Upscaler output dimensions are estimates for cost planning only; downstream HDR price tier must be recalculated from the actual upscaler output probe before execution."])
 });
}
