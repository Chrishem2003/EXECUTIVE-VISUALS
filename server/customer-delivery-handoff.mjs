import {createHash} from "node:crypto";
import {verifyCustomerDeliveryPackage} from "../src/core/customer-delivery-package.ts";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256=/^[a-f0-9]{64}$/i;
function fail(code,message){throw Object.assign(new Error(message),{code});}
function canonical(value){
 if(Array.isArray(value))return value.map(canonical);
 if(value&&typeof value==="object")return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));
 return value;
}
function digest(value){return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");}
function attestation(value,status,now){
 if(!value||typeof value!=="object"||Array.isArray(value)||value.status!==status||typeof value.reference!=="string"||!value.reference.trim()||value.reference.length>500)return false;
 if(value.expiresAt!==undefined&&value.expiresAt!==null){const expiry=Date.parse(value.expiresAt);if(!Number.isFinite(expiry)||expiry<=now.getTime())return false;}
 return true;
}
function safeSignedUrl(value){
 try{const url=new URL(value);return url.protocol==="https:"&&!url.username&&!url.password&&!url.hash&&!["localhost","127.0.0.1"].includes(url.hostname)?url.toString():null;}catch{return null;}
}

/**
 * Creates a short-lived customer handoff only after package, asset, checksum,
 * rights and consent evidence are independently verified. URLs are direct
 * private-storage signatures and expire; this service never publishes assets.
 */
export function createCustomerDeliveryHandoffService({assets,clock=()=>new Date(),maxTtlSeconds=300}={}){
 if(!assets||typeof assets.get!=="function"||typeof assets.verifyStoredObject!=="function"||typeof assets.createSignedUrl!=="function")throw new TypeError("Customer delivery handoff requires the private cloud asset repository with stored-object verification.");
 if(typeof clock!=="function")throw new TypeError("Customer delivery handoff clock must be a function.");
 if(!Number.isInteger(maxTtlSeconds)||maxTtlSeconds<30||maxTtlSeconds>300)throw new TypeError("Customer delivery handoff maximum URL lifetime must be 30–300 seconds.");
 return Object.freeze({
  async create({ownerId,projectId,deliveryPackage,campaign,distributionPlan,assetBindings,expiresInSeconds=120}={}){
   if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||"")))fail("DELIVERY_HANDOFF_SCOPE_INVALID","A verified owner and project scope are required.");
   if(!Number.isInteger(expiresInSeconds)||expiresInSeconds<30||expiresInSeconds>maxTtlSeconds)fail("DELIVERY_HANDOFF_TTL_INVALID","Customer download links must expire within the configured short lifetime.");
   const now=clock();if(!(now instanceof Date)||!Number.isFinite(now.getTime()))fail("DELIVERY_HANDOFF_CLOCK_INVALID","Handoff clock is invalid.");
   if(deliveryPackage?.status!=="approved_for_delivery")fail("DELIVERY_HANDOFF_SIGNOFF_REQUIRED","The delivery package must have a valid human sign-off before handoff.");
   const integrity=await verifyCustomerDeliveryPackage({deliveryPackage,campaign,distributionPlan});
   if(!integrity.valid)fail("DELIVERY_HANDOFF_PACKAGE_INVALID","The approved delivery package failed integrity or source-lineage verification: "+integrity.reason+".");
   if(!Array.isArray(assetBindings)||assetBindings.length!==deliveryPackage.deliverables.length)fail("DELIVERY_HANDOFF_BINDINGS_INCOMPLETE","Bind exactly one verified final media asset to every delivery item.");
   const byIndex=new Map();
   for(const binding of assetBindings){
    if(!binding||!Number.isInteger(binding.deliverableIndex)||binding.deliverableIndex<0||binding.deliverableIndex>=deliveryPackage.deliverables.length||!UUID.test(String(binding.assetId||""))||byIndex.has(binding.deliverableIndex))fail("DELIVERY_HANDOFF_BINDING_INVALID","Asset bindings must contain unique valid deliverable indexes and asset IDs.");
    byIndex.set(binding.deliverableIndex,binding.assetId);
   }
   if(byIndex.size!==deliveryPackage.deliverables.length)fail("DELIVERY_HANDOFF_BINDINGS_INCOMPLETE","Every delivery item requires one asset binding.");
   const downloads=[];
   for(let index=0;index<deliveryPackage.deliverables.length;index++){
    const spec=deliveryPackage.deliverables[index],assetId=byIndex.get(index);
    let result;
    try{result=await assets.verifyStoredObject({ownerId,assetId});}catch(error){fail(error?.code||"DELIVERY_HANDOFF_ASSET_VERIFY_FAILED","A bound private asset could not be independently verified.");}
    const asset=result?.asset,receipt=result?.receipt;
    if(result?.verified!==true||!asset||asset.id!==assetId||(asset.projectId||null)!==projectId||!Number.isSafeInteger(asset.size)||asset.size<1||!SHA256.test(String(asset.sha256||""))||receipt?.size!==asset.size||receipt?.sha256!==asset.sha256||receipt?.path===undefined||receipt?.bucket!=="executive-visuals-media"||receipt?.contentType!==asset.mediaType)fail("DELIVERY_HANDOFF_ASSET_IDENTITY_INVALID","A bound asset's project, storage receipt or checksum identity is invalid.");
    if(asset.mediaType!=="video/mp4")fail("DELIVERY_HANDOFF_MEDIA_PROFILE_MISMATCH","Every customer delivery master must be an MP4 asset.");
    const metadata=asset.metadata&&typeof asset.metadata==="object"&&!Array.isArray(asset.metadata)?asset.metadata:{};
    const probe=metadata.probe,video=Array.isArray(probe?.streams)?probe.streams.find(stream=>stream?.codec_type==="video"):null;
    const width=Number(video?.width),height=Number(video?.height),fpsValue=String(video?.avg_frame_rate||video?.r_frame_rate||"").split("/").map(Number),fps=fpsValue.length===2&&fpsValue[1]>0?fpsValue[0]/fpsValue[1]:Number(fpsValue[0]);
    const expected=[Number(spec.resolution.split("x")[0]),Number(spec.resolution.split("x")[1])];
    if(!video||width!==expected[0]||height!==expected[1]||!Number.isFinite(fps)||Math.abs(fps-spec.frameRate)>0.01)fail("DELIVERY_HANDOFF_MEDIA_QC_FAILED","A final asset does not match the approved resolution and frame-rate profile.");
    if(!attestation(metadata.rights,"cleared",now))fail("DELIVERY_HANDOFF_RIGHTS_NOT_CLEARED","Every delivered asset needs current rights clearance with a supporting reference.");
    if(metadata.rights.requiresSubjectConsent===true&&!attestation(metadata.subjectConsent,"granted",now))fail("DELIVERY_HANDOFF_CONSENT_NOT_CLEARED","An asset requiring subject consent must have current granted consent evidence.");
    let signed;
    try{signed=await assets.createSignedUrl({ownerId,assetId,expiresIn:expiresInSeconds});}catch{fail("DELIVERY_HANDOFF_SIGNING_FAILED","A short-lived private download link could not be issued.");}
    const url=safeSignedUrl(signed?.url);
    if(!url||signed?.asset?.id!==assetId||signed.asset.sha256!==asset.sha256||signed.asset.size!==asset.size||(signed.asset.projectId||null)!==projectId)fail("DELIVERY_HANDOFF_SIGNED_ASSET_MISMATCH","The signed download link does not resolve to the verified asset.");
    downloads.push({deliverableIndex:index,channel:spec.channel,format:spec.format,assetId,name:asset.name,mediaType:asset.mediaType,size:asset.size,sha256:asset.sha256,url,expiresAt:new Date(now.getTime()+expiresInSeconds*1000).toISOString()});
   }
   const manifest={schemaVersion:1,deliveryPackageId:deliveryPackage.id,campaignId:campaign.id,projectId,market:deliveryPackage.market,locale:deliveryPackage.locale,packageDigest:deliveryPackage.manifestDigest,createdAt:now.toISOString(),expiresAt:new Date(now.getTime()+expiresInSeconds*1000).toISOString(),downloads:downloads.map(({url,...item})=>item)};
   return {status:"ready_for_customer_download",manifest,manifestDigest:digest(manifest),downloads,expiresInSeconds,providerCalls:0,creditsReserved:0,creditsDeducted:0,published:false};
  }
 });
}
