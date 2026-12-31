import { createHash } from "node:crypto";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isObject=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const stable=value=>Array.isArray(value)?"["+value.map(stable).join(",")+"]":isObject(value)?"{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+stable(value[key])).join(",")+"}":JSON.stringify(value);
const sha256=value=>createHash("sha256").update(stable(value)).digest("hex");
const finite=(value,fallback=0)=>Number.isFinite(Number(value))?Number(value):fallback;

/**
 * Builds a customer-safe review dossier for one immutable timeline revision.
 * It deliberately contains no storage keys, signed URLs, internal comments,
 * credentials, provider payloads or claims of legal/certification approval.
 */
export function buildClientReviewPacket({project,timeline,reviews=[],assets=[],generatedAt=new Date().toISOString()}={}){
 if(!isObject(project)||!UUID.test(String(project.id||""))||!isObject(timeline)||!UUID.test(String(timeline.id||""))||
    timeline.projectId!==project.id||!Number.isSafeInteger(timeline.revision)||timeline.revision<1)
  throw Object.assign(new Error("A project-owned timeline revision is required."),{code:"CLIENT_REVIEW_PACKET_CONTEXT_INVALID"});
 if(!Array.isArray(reviews)||!Array.isArray(assets)||reviews.length>1000||assets.length>200)
  throw Object.assign(new Error("Review packet inputs exceed the supported limits."),{code:"CLIENT_REVIEW_PACKET_LIMIT_EXCEEDED"});
 const document=isObject(timeline.timeline)?timeline.timeline:{};
 const tracks=Array.isArray(document.tracks)?document.tracks:[];
 const clips=tracks.flatMap(track=>Array.isArray(track?.clips)?track.clips:[]);
 const assetIds=[...new Set(clips.map(clip=>clip?.assetId).filter(value=>typeof value==="string"&&UUID.test(value)))].sort();
 const frameRate=document.frameRate||{};
 const numerator=finite(frameRate.numerator),denominator=finite(frameRate.denominator,1);
 if(numerator<=0||denominator<=0)throw Object.assign(new Error("Timeline frame rate is invalid."),{code:"CLIENT_REVIEW_PACKET_TIMELINE_INVALID"});
 let durationSeconds=0;
 for(const clip of clips){
  const startRate=finite(clip?.timelineStart?.rate,1),durationRate=finite(clip?.duration?.rate,1);
  const startValue=finite(clip?.timelineStart?.value,Number.NaN),durationValue=finite(clip?.duration?.value,Number.NaN);
  const start=startValue/startRate,duration=durationValue/durationRate;
  if(!Number.isFinite(start)||!Number.isFinite(duration)||startRate<=0||durationRate<=0||start<0||duration<=0)
   throw Object.assign(new Error("Timeline contains invalid clip timing."),{code:"CLIENT_REVIEW_PACKET_TIMELINE_INVALID"});
  durationSeconds=Math.max(durationSeconds,start+duration);
 }
 const safeAssets=assets.filter(asset=>assetIds.includes(asset?.id)&&asset.projectId===project.id).map(asset=>({
  id:asset.id,name:typeof asset.name==="string"?asset.name.slice(0,240):"Untitled asset",
  mediaType:typeof asset.mediaType==="string"?asset.mediaType.slice(0,120):"application/octet-stream",
  size:Number.isSafeInteger(asset.size)&&asset.size>=0?asset.size:null,
  sha256:typeof asset.sha256==="string"&&/^[a-f0-9]{64}$/i.test(asset.sha256)?asset.sha256.toLowerCase():null,
  fingerprintStatus:typeof asset.sha256==="string"&&/^[a-f0-9]{64}$/i.test(asset.sha256)?"verified":"unavailable"
 })).sort((a,b)=>a.id.localeCompare(b.id));
 const assetById=new Set(safeAssets.map(asset=>asset.id));
 const currentReviews=reviews.filter(review=>review&&review.visibility!=="internal"&&review.timelineId===timeline.id&&review.timelineRevision===timeline.revision);
 const staleReviewCount=reviews.filter(review=>review&&review.visibility!=="internal"&&review.timelineId===timeline.id&&review.timelineRevision!==timeline.revision).length;
 const safeReviews=currentReviews.map(review=>({
  id:review.id,body:String(review.body||"").slice(0,10000),decision:review.decision,
  status:review.status,frameNumber:Number.isSafeInteger(review.frameNumber)?review.frameNumber:null,
  durationFrames:Number.isSafeInteger(review.durationFrames)?review.durationFrames:null,
  timecodeSeconds:Number.isFinite(Number(review.timecodeSeconds))?Number(review.timecodeSeconds):null,
  assetId:assetById.has(review.assetId)?review.assetId:null,
  createdAt:review.createdAt||null,updatedAt:review.updatedAt||null
 })).sort((a,b)=>String(a.createdAt||"").localeCompare(String(b.createdAt||""))||a.id.localeCompare(b.id));
 const decisionSummary={
  approvals:safeReviews.filter(review=>review.decision==="approve").length,
  changesRequested:safeReviews.filter(review=>review.decision==="request_changes").length,
  openComments:safeReviews.filter(review=>review.decision==="comment"&&review.status==="open").length,
  resolvedComments:safeReviews.filter(review=>review.status==="resolved").length
 };
 const packet={
  schemaVersion:1,generatedAt,project:{id:project.id,name:String(project.name||"Project").slice(0,160)},
  timeline:{id:timeline.id,name:String(timeline.name||"Timeline").slice(0,160),revision:timeline.revision,
   width:Number.isSafeInteger(document.width)?document.width:null,height:Number.isSafeInteger(document.height)?document.height:null,
   frameRate:{numerator,denominator},durationSeconds:Number(durationSeconds.toFixed(3)),trackCount:tracks.length,clipCount:clips.length,
   assetCount:assetIds.length,unresolvedAssetCount:assetIds.filter(id=>!assetById.has(id)).length},
  assets:safeAssets,reviews:safeReviews,staleReviewCount,decisionSummary,
  approvalSemantics:"This is a summary of authenticated project review records for this exact timeline revision. It is not a legal sign-off, rights clearance, certification or proof that a client approved the work.",
  limitations:["Only project-visible review records are included.","Feedback attached to another timeline revision is excluded from the current decision summary.","Asset fingerprints are shown only when the server has a valid SHA-256 value."]
 };
 return{packet,fingerprint:sha256(packet),integrity:{algorithm:"SHA-256",signed:false,meaning:"Integrity fingerprint for this exported packet; not a digital signature or certification."}};
}
