import {createHash,randomBytes,randomUUID,timingSafeEqual} from "node:crypto";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256=/^[a-f0-9]{64}$/i;
const TOKEN=/^[A-Za-z0-9_-]{40,128}$/;
const clean=(value,max=256)=>typeof value==="string"&&value.trim()&&value.length<=max?value.trim():null;
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
const hashToken=token=>createHash("sha256").update(token,"utf8").digest("hex");
function validUuid(value,label){if(!UUID.test(String(value||"")))fail("DELIVERY_GRANT_SCOPE_INVALID",label+" must be a UUID.");return value;}
function normalizeEmail(value){if(value===null||value===undefined||value==="")return null;const email=clean(value,320);if(!email||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail("DELIVERY_GRANT_RECIPIENT_INVALID","Recipient email is invalid.");return email.toLowerCase();}

/**
 * Service-role-only REST adapter for the durable grant and append-only event
 * tables. Raw bearer tokens are returned once to the caller and never stored.
 */
export function createCustomerDeliveryGrantStore({url,serviceRoleKey,fetchImpl=globalThis.fetch,clock=()=>new Date(),timeoutMs=10000}={}){
 if(!url||!serviceRoleKey||typeof fetchImpl!=="function")throw new TypeError("Delivery grant store requires Supabase server credentials and fetch.");
 let base;try{const parsed=new URL(url);if(parsed.protocol!=="https:"&&!["localhost","127.0.0.1","[::1]"].includes(parsed.hostname))throw 0;if(parsed.username||parsed.password||parsed.search||parsed.hash)throw 0;base=parsed.origin;}catch{throw new TypeError("Delivery grant store URL must be a safe HTTPS origin.");}
 async function request(table,{method="GET",query="",body=null,prefer}={}){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   const headers={apikey:serviceRoleKey,"accept-profile":"executive_visuals","content-profile":"executive_visuals"};
   if(!String(serviceRoleKey).startsWith("sb_secret_"))headers.authorization="Bearer "+serviceRoleKey;
   if(body!==null)headers["content-type"]="application/json";if(prefer)headers.prefer=prefer;
   const response=await fetchImpl(base+"/rest/v1/"+table+(query?"?"+query:""),{method,headers,...(body===null?{}:{body:JSON.stringify(body)}),signal:controller.signal});
   const raw=await response.text();let data=null;if(raw){try{data=JSON.parse(raw);}catch{if(response.ok)throw new Error("Delivery grant store returned invalid JSON.");}}
   if(!response.ok)throw Object.assign(new Error("Delivery grant persistence failed (HTTP "+response.status+")."),{code:"DELIVERY_GRANT_STORE_HTTP_"+response.status,status:response.status});
   return data;
  }finally{clearTimeout(timer);}
 }
 async function event(grant,eventType,actorId=null,metadata={}){
  await request("customer_delivery_handoff_events",{method:"POST",prefer:"return=minimal",body:{grant_id:grant.id,owner_id:grant.owner_id,project_id:grant.project_id,event_type:eventType,actor_id:actorId,event_metadata:metadata}});
 }
 return Object.freeze({
  async create({ownerId,projectId,campaignId,deliveryPackageId,manifestDigest,recipientEmail=null,assetBindings,expiresAt}={}){
   validUuid(ownerId,"ownerId");validUuid(projectId,"projectId");
   if(!clean(campaignId)||!clean(deliveryPackageId)||!SHA256.test(String(manifestDigest||""))||!Array.isArray(assetBindings)||!assetBindings.length||assetBindings.length>20||assetBindings.some((item,index)=>!item||!Number.isSafeInteger(item.deliverableIndex)||item.deliverableIndex<0||item.deliverableIndex>19||!UUID.test(String(item.assetId||""))||!SHA256.test(String(item.sha256||""))||assetBindings.findIndex(other=>other?.deliverableIndex===item.deliverableIndex)!==index))fail("DELIVERY_GRANT_INPUT_INVALID","A valid package, manifest digest and one-to-one asset binding list are required.");
   const expiry=new Date(expiresAt);const now=clock();if(!(now instanceof Date)||!Number.isFinite(now.getTime())||!Number.isFinite(expiry.getTime())||expiry<=now)fail("DELIVERY_GRANT_EXPIRY_INVALID","Grant expiry must be in the future.");
   const token=randomBytes(32).toString("base64url"),tokenHash=hashToken(token);
   const rows=await request("customer_delivery_handoff_grants",{method:"POST",prefer:"return=representation",body:{owner_id:ownerId,project_id:projectId,campaign_id:campaignId,delivery_package_id:deliveryPackageId,manifest_digest:manifestDigest.toLowerCase(),token_hash:tokenHash,recipient_email:normalizeEmail(recipientEmail),asset_bindings:assetBindings,expires_at:expiry.toISOString()}});
   const grant=Array.isArray(rows)?rows[0]:null;if(!grant?.id||grant.token_hash!==tokenHash)fail("DELIVERY_GRANT_PERSISTENCE_INVALID","The durable grant was not persisted as expected.");
   await event(grant,"created",ownerId,{assetCount:assetBindings.length,recipientBound:Boolean(grant.recipient_email)});
   return {grant:{id:grant.id,projectId:grant.project_id,deliveryPackageId:grant.delivery_package_id,manifestDigest:grant.manifest_digest,recipientEmail:grant.recipient_email,expiresAt:grant.expires_at,createdAt:grant.created_at},token};
  },
  async resolve(token,{actorId=null}={}){
   if(typeof token!=="string"||!TOKEN.test(token))fail("DELIVERY_GRANT_INVALID","Customer delivery link is invalid.");
   const tokenHash=hashToken(token);
   const rows=await request("customer_delivery_handoff_grants",{query:"select=id,owner_id,project_id,campaign_id,delivery_package_id,manifest_digest,token_hash,recipient_email,asset_bindings,expires_at,revoked_at,created_at&token_hash=eq."+tokenHash+"&limit=1"});
   const grant=Array.isArray(rows)?rows[0]:null;
   if(!grant){fail("DELIVERY_GRANT_NOT_FOUND","Customer delivery grant was not found.");}
   const now=clock();if(!(now instanceof Date)||!Number.isFinite(now.getTime()))fail("DELIVERY_GRANT_CLOCK_INVALID","Grant clock is invalid.");
   if(grant.revoked_at){await event(grant,"download_denied",actorId,{reason:"revoked"});fail("DELIVERY_GRANT_REVOKED","This customer delivery link has been revoked.");}
   if(Date.parse(grant.expires_at)<=now.getTime()){await event(grant,"expired",actorId,{});fail("DELIVERY_GRANT_EXPIRED","This customer delivery link has expired.");}
   const a=Buffer.from(tokenHash,"hex"),b=Buffer.from(grant.token_hash,"hex");if(a.length!==b.length||!timingSafeEqual(a,b))fail("DELIVERY_GRANT_INVALID","Customer delivery link is invalid.");
   await event(grant,"download_authorized",actorId,{assetCount:Array.isArray(grant.asset_bindings)?grant.asset_bindings.length:0});
   return {id:grant.id,ownerId:grant.owner_id,projectId:grant.project_id,campaignId:grant.campaign_id,deliveryPackageId:grant.delivery_package_id,manifestDigest:grant.manifest_digest,recipientEmail:grant.recipient_email,assetBindings:grant.asset_bindings,expiresAt:grant.expires_at,createdAt:grant.created_at};
  },
  async revoke({grantId,ownerId,projectId,actorId}={}){
   validUuid(grantId,"grantId");validUuid(ownerId,"ownerId");validUuid(projectId,"projectId");validUuid(actorId,"actorId");
   const now=clock();if(!(now instanceof Date)||!Number.isFinite(now.getTime()))fail("DELIVERY_GRANT_CLOCK_INVALID","Grant clock is invalid.");
   const rows=await request("customer_delivery_handoff_grants",{method:"PATCH",query:"id=eq."+grantId+"&owner_id=eq."+ownerId+"&project_id=eq."+projectId+"&revoked_at=is.null&select=id,owner_id,project_id,revoked_at",body:{revoked_at:now.toISOString(),revoked_by:actorId},prefer:"return=representation"});
   const grant=Array.isArray(rows)?rows[0]:null;if(!grant)return {revoked:false};
   await event(grant,"revoked",actorId,{});
   return {revoked:true,grantId:grant.id,revokedAt:grant.revoked_at};
  }
 });
}
