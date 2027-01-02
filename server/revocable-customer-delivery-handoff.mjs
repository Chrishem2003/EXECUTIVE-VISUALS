import {createCustomerDeliveryHandoffService} from "./customer-delivery-handoff.mjs";

const SHA256=/^[a-f0-9]{64}$/i;
function fail(code,message){throw Object.assign(new Error(message),{code});}
function safeUrl(value){try{const url=new URL(value);return url.protocol==="https:"&&!url.username&&!url.password&&!url.hash&&!["localhost","127.0.0.1"].includes(url.hostname)?url.toString():null;}catch{return null;}}

/**
 * Wraps verified handoffs in durable grants. The customer-facing URL is an
 * application proxy; each request rechecks grant state and the private asset
 * before issuing a short-lived storage redirect.
 */
export function createRevocableCustomerDeliveryHandoffService({assets,grantStore,clock=()=>new Date(),maxTtlSeconds=300}={}){
 if(!grantStore||typeof grantStore.create!=="function"||typeof grantStore.resolve!=="function"||typeof grantStore.revoke!=="function")throw new TypeError("Revocable delivery handoff requires a durable grant store.");
 const base=createCustomerDeliveryHandoffService({assets,clock,maxTtlSeconds});
 return Object.freeze({
  create:base.create,
  async createGrant(input={}){
   const handoff=await base.create(input);
   const downloads=handoff.downloads.map(({deliverableIndex,assetId,sha256,channel,format,name,mediaType,size})=>({deliverableIndex,assetId,sha256,channel,format,name,mediaType,size}));
   const created=await grantStore.create({
    ownerId:input.ownerId,projectId:input.projectId,campaignId:input.campaign?.id,
    deliveryPackageId:input.deliveryPackage?.id,manifestDigest:handoff.manifestDigest,
    recipientEmail:input.recipientEmail||null,assetBindings:downloads,idempotencyKey:input.idempotencyKey||null,
    expiresAt:handoff.manifest.expiresAt
   });
   const proxyDownloads=downloads.map(item=>({...item,url:"/api/customer-delivery/download/"+created.token+"/"+item.deliverableIndex,expiresAt:handoff.manifest.expiresAt}));
   const manifest={...handoff.manifest,expiresAt:handoff.manifest.expiresAt,downloads};
   return {status:"ready_for_customer_download",grant:created.grant,manifest,manifestDigest:handoff.manifestDigest,downloads:proxyDownloads,providerCalls:0,creditsReserved:0,creditsDeducted:0,published:false};
  },
  async resolveDownload({token,deliverableIndex}={}){
   if(!Number.isSafeInteger(deliverableIndex)||deliverableIndex<0||deliverableIndex>20)fail("DELIVERY_GRANT_ASSET_NOT_FOUND","Requested deliverable is invalid.");
   const grant=await grantStore.resolve(token);
   const binding=grant.assetBindings.find(item=>item?.deliverableIndex===deliverableIndex);
   if(!binding||!SHA256.test(String(binding.sha256||"")))fail("DELIVERY_GRANT_ASSET_NOT_FOUND","Requested deliverable is not part of this grant.");
   let verified;
   try{verified=await assets.verifyStoredObject({ownerId:grant.ownerId,assetId:binding.assetId});}
   catch{fail("DELIVERY_GRANT_ASSET_UNAVAILABLE","The granted asset is no longer available.");}
   const asset=verified?.asset,receipt=verified?.receipt;
   if(verified?.verified!==true||asset?.id!==binding.assetId||(asset.projectId||null)!==grant.projectId||asset.sha256!==binding.sha256||asset.mediaType!=="video/mp4"||receipt?.sha256!==binding.sha256||receipt?.size!==asset.size||receipt?.bucket!=="executive-visuals-media"||receipt?.path!==grant.projectId+"/"+binding.assetId+"/original.mp4")fail("DELIVERY_GRANT_ASSET_CHANGED","The granted asset no longer matches the approved delivery snapshot.");
   const metadata=asset.metadata&&typeof asset.metadata==="object"&&!Array.isArray(asset.metadata)?asset.metadata:{};
   const now=clock();
   const validAttestation=(value,status)=>value&&value.status===status&&typeof value.reference==="string"&&value.reference.trim()&&(!value.expiresAt||Date.parse(value.expiresAt)>now.getTime());
   if(!validAttestation(metadata.rights,"cleared")||(metadata.rights?.requiresSubjectConsent===true&&!validAttestation(metadata.subjectConsent,"granted")))fail("DELIVERY_GRANT_RIGHTS_REVOKED","Current rights and consent evidence is required to download this asset.");
   const finalGrant=await grantStore.resolve(token);
   if(finalGrant.id!==grant.id||finalGrant.projectId!==grant.projectId||!finalGrant.assetBindings.some(item=>item.deliverableIndex===deliverableIndex&&item.assetId===binding.assetId&&item.sha256===binding.sha256))fail("DELIVERY_GRANT_REVOKED","Customer delivery access changed during download authorization.");
   let signed;try{signed=await assets.createSignedUrl({ownerId:grant.ownerId,assetId:asset.id,expiresIn:90});}catch{fail("DELIVERY_GRANT_SIGNING_FAILED","A private download could not be issued.");}
   const url=safeUrl(signed?.url);
   if(!url||signed?.asset?.id!==asset.id||signed.asset.sha256!==asset.sha256||signed.asset.size!==asset.size)fail("DELIVERY_GRANT_SIGNED_ASSET_MISMATCH","Private storage returned a different asset.");
   return {url,expiresInSeconds:90,grantId:grant.id,assetId:asset.id};
  },
  revoke:args=>grantStore.revoke(args)
 });
}
