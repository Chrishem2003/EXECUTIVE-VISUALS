const HASH=/^[a-f0-9]{64}$/i;
const MODEL="cloud-timeline-renderer";
const PROVIDER="ffmpeg";
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
const text=(value,label,max)=>{if(typeof value!=="string"||!value.trim()||value.trim().length>max)fail("WORKFLOW_FFMPEG_RATE_CARD_CONFIG_INVALID",label+" is required and bounded.");return value.trim();};
const timestamp=(value,label)=>{if(typeof value!=="string"||!Number.isFinite(Date.parse(value)))fail("WORKFLOW_FFMPEG_RATE_CARD_CONFIG_INVALID",label+" must be an ISO timestamp.");return new Date(value).toISOString();};
const integer=(value,label,{min=0,max=1_000_000_000}={})=>{const n=Number(value);if(!Number.isSafeInteger(n)||n<min||n>max)fail("WORKFLOW_FFMPEG_RATE_CARD_CONFIG_INVALID",label+" must be a bounded integer.");return n;};

/**
 * Source-controlled configuration adapter for an owner-attested internal FFmpeg
 * render rate card. No default price is supplied: the feature remains disabled
 * until an operator explicitly provides a reviewed rate and evidence.
 */
export function createNeonWorkflowFfmpegQuoteConfiguration({env=process.env}={}){
 if(env.NEON_WORKFLOW_TIMELINE_RENDER_ENABLED!=="true"||env.NEON_WORKFLOW_FFMPEG_RATE_CARD_ENABLED!=="true")return null;
 const version=text(env.NEON_WORKFLOW_FFMPEG_RATE_CARD_VERSION,"FFmpeg rate-card version",80);
 const sourceReference=text(env.NEON_WORKFLOW_FFMPEG_RATE_SOURCE_REFERENCE,"FFmpeg rate-card source reference",240);
 const sourceFingerprint=String(env.NEON_WORKFLOW_FFMPEG_RATE_SOURCE_FINGERPRINT||"").trim().toLowerCase();
 if(!HASH.test(sourceFingerprint))fail("WORKFLOW_FFMPEG_RATE_CARD_CONFIG_INVALID","FFmpeg rate-card source fingerprint must be SHA-256.");
 const sourceCheckedAt=timestamp(env.NEON_WORKFLOW_FFMPEG_RATE_CHECKED_AT,"FFmpeg rate-card checked-at");
 const effectiveFrom=timestamp(env.NEON_WORKFLOW_FFMPEG_RATE_EFFECTIVE_FROM,"FFmpeg rate-card effective-from");
 const effectiveTo=env.NEON_WORKFLOW_FFMPEG_RATE_EFFECTIVE_TO?timestamp(env.NEON_WORKFLOW_FFMPEG_RATE_EFFECTIVE_TO,"FFmpeg rate-card effective-to"):null;
 if(effectiveTo&&Date.parse(effectiveTo)<=Date.parse(effectiveFrom))fail("WORKFLOW_FFMPEG_RATE_CARD_CONFIG_INVALID","FFmpeg rate-card effective-to must follow effective-from.");
 const renderSecondMinor=integer(env.NEON_WORKFLOW_FFMPEG_RENDER_SECOND_MINOR,"FFmpeg render-second minor-unit rate",{min:1});
 const minGenerationMinor=env.NEON_WORKFLOW_FFMPEG_MIN_GENERATION_MINOR==null||env.NEON_WORKFLOW_FFMPEG_MIN_GENERATION_MINOR===""
  ?0:integer(env.NEON_WORKFLOW_FFMPEG_MIN_GENERATION_MINOR,"FFmpeg minimum generation amount");
 const sourceUrl=String(env.NEON_WORKFLOW_FFMPEG_RATE_SOURCE_URL||"").trim();
 if(sourceUrl&&(!/^https:\/\//i.test(sourceUrl)||sourceUrl.length>1000))fail("WORKFLOW_FFMPEG_RATE_CARD_CONFIG_INVALID","FFmpeg rate-card source URL must be HTTPS and bounded.");
 const card=Object.freeze({
  provider:PROVIDER,model:MODEL,currency:"USD",rateCardVersion:version,billingUnit:"render_second",
  sourceType:"admin_verified",verificationStatus:"admin_attested",sourceReference,sourceUrl,
  sourceCheckedAt,sourceFingerprint,effectiveFrom,effectiveTo,
  pricingDimensions:Object.freeze({renderSecondMinor,minGenerationMinor})
 });
 return Object.freeze({
  provider:PROVIDER,model:MODEL,rateCard:card,
  resolveRateCard:async({provider,model,currency}={})=>
   provider===PROVIDER&&model===MODEL&&currency==="USD"?card:null,
  describeNode:async({node}={})=>{
   if(node?.kind!=="timeline")return null;
   const config=node.config&&typeof node.config==="object"&&!Array.isArray(node.config)?node.config:{};
   const timelineId=String(config.timelineId||"").trim();
   const timelineRevision=Number(config.timelineRevision);
   const estimatedRenderSeconds=Number(config.estimatedRenderSeconds);
   if(!timelineId||timelineId.length>256||!Number.isSafeInteger(timelineRevision)||timelineRevision<1)
    fail("WORKFLOW_TIMELINE_REVISION_REQUIRED","A priced timeline render requires a saved timeline ID and positive revision.");
   if(!Number.isFinite(estimatedRenderSeconds)||estimatedRenderSeconds<1||estimatedRenderSeconds>21600||Math.round(estimatedRenderSeconds*1_000_000)!==estimatedRenderSeconds*1_000_000)
    fail("WORKFLOW_FFMPEG_RENDER_ESTIMATE_REQUIRED","Enter a render-time estimate between 1 and 21,600 seconds before requesting a timeline budget.");
   return Object.freeze({
    provider:PROVIDER,model:MODEL,currency:"USD",
    request:Object.freeze({timelineId,timelineRevision,estimatedRenderSeconds}),
    usage:Object.freeze({renderSeconds:estimatedRenderSeconds})
   });
  }
 });
}
