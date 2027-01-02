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
 async function rpc(name,body){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   const headers={apikey:serviceRoleKey,"accept-profile":"executive_visuals","content-profile":"executive_visuals","content-type":"application/json"};
   if(!String(serviceRoleKey).startsWith("sb_secret_"))headers.authorization="Bearer "+serviceRoleKey;
   const response=await fetchImpl(base+"/rest/v1/rpc/"+name,{method:"POST",headers,body:JSON.stringify(body),signal:controller.signal});
   const raw=await response.text();let data=null;if(raw){try{data=JSON.parse(raw);}catch{if(response.ok)throw new Error("Delivery grant RPC returned invalid JSON.");}}
   if(!response.ok)throw Object.assign(new Error("Delivery grant transaction failed (HTTP "+response.status+")."),{code:"DELIVERY_GRANT_RPC_HTTP_"+response.status,status:response.status});
   return data;
  }finally{clearTimeout(timer);}
 }
 return Object.freeze({
  async create({ownerId,projectId,campaignId,deliveryPackageId,manifestDigest,recipientEmail=null,assetBindings,expiresAt,idempotencyKey=null}={}){
   validUuid(ownerId,"ownerId");validUuid(projectId,"projectId");
   if(!clean(campaignId)||!clean(deliveryPackageId)||!SHA256.test(String(manifestDigest||""))||!Array.isArray(assetBindings)||!assetBindings.length||assetBindings.length>20||assetBindings.some((item,index)=>!item||!Number.isSafeInteger(item.deliverableIndex)||item.deliverableIndex<0||item.deliverableIndex>19||!UUID.test(String(item.assetId||""))||!SHA256.test(String(item.sha256||""))||assetBindings.findIndex(other=>other?.deliverableIndex===item.deliverableIndex)!==index))fail("DELIVERY_GRANT_INPUT_INVALID","A valid package, manifest digest and one-to-one asset binding list are required.");
   const expiry=new Date(expiresAt),now=clock();if(!(now instanceof Date)||!Number.isFinite(now.getTime())||!Number.isFinite(expiry.getTime())||expiry<=now)fail("DELIVERY_GRANT_EXPIRY_INVALID","Grant expiry must be in the future.");
   if(idempotencyKey!==null)validUuid(idempotencyKey,"idempotencyKey");\n   const token=randomBytes(32).toString("base64url"),tokenHash=hashToken(token),requestKey=idempotencyKey||randomUUID();
   const result=await rpc("create_customer_delivery_grant",{p_owner_id:ownerId,p_project_id:projectId,p_campaign_id:campaignId,p_delivery_package_id:deliveryPackageId,p_manifest_digest:manifestDigest.toLowerCase(),p_token_hash:tokenHash,p_recipient_email:normalizeEmail(recipientEmail),p_asset_bindings:assetBindings,p_expires_at:expiry.toISOString(),p_idempotency_key:requestKey});
   if(result?.status!=="created"||!result?.grant?.id||result.grant.token_hash)fail("DELIVERY_GRANT_PERSISTENCE_INVALID","Atomic grant creation did not return a new safe grant.");
   const row=result.grant;
   return {grant:{id:row.id,projectId:row.project_id,deliveryPackageId:row.delivery_package_id,manifestDigest:row.manifest_digest,recipientEmail:row.recipient_email,expiresAt:row.expires_at,createdAt:row.created_at},token};
  },
  async resolve(token,{actorId=null}={}){
   if(typeof token!=="string"||!TOKEN.test(token))fail("DELIVERY_GRANT_INVALID","Customer delivery link is invalid.");
   if(actorId!==null)validUuid(actorId,"actorId");
   const result=await rpc("resolve_customer_delivery_grant",{p_token_hash:hashToken(token),p_actor_id:actorId});
   if(result?.status==="not_found")fail("DELIVERY_GRANT_NOT_FOUND","Customer delivery grant was not found.");
   if(result?.status==="revoked")fail("DELIVERY_GRANT_REVOKED","This customer delivery link has been revoked.");
   if(result?.status==="expired")fail("DELIVERY_GRANT_EXPIRED","This customer delivery link has expired.");
   const grant=result?.grant;if(result?.status!=="authorized"||!grant?.id||!Array.isArray(grant.asset_bindings))fail("DELIVERY_GRANT_PERSISTENCE_INVALID","Atomic grant resolution returned an invalid record.");
   return {id:grant.id,ownerId:grant.owner_id,projectId:grant.project_id,campaignId:grant.campaign_id,deliveryPackageId:grant.delivery_package_id,manifestDigest:grant.manifest_digest,recipientEmail:grant.recipient_email,assetBindings:grant.asset_bindings,expiresAt:grant.expires_at,createdAt:grant.created_at};
  },
  async revoke({grantId,ownerId,projectId,actorId}={}){
   validUuid(grantId,"grantId");validUuid(ownerId,"ownerId");validUuid(projectId,"projectId");validUuid(actorId,"actorId");
   const result=await rpc("revoke_customer_delivery_grant",{p_grant_id:grantId,p_owner_id:ownerId,p_project_id:projectId,p_actor_id:actorId});
   if(typeof result?.revoked!=="boolean")fail("DELIVERY_GRANT_PERSISTENCE_INVALID","Atomic revocation returned an invalid result.");
   return result;
  },
  async list({ownerId,projectId,limit=50,before=null}={}){
   validUuid(ownerId,"ownerId");validUuid(projectId,"projectId");
   if(!Number.isSafeInteger(limit)||limit<1||limit>100)fail("DELIVERY_GRANT_LIMIT_INVALID","Grant listing limit is invalid.");
   const result=await rpc("list_customer_delivery_grants",{p_owner_id:ownerId,p_project_id:projectId,p_limit:limit,p_before:before});
   if(!result||!Array.isArray(result.items))fail("DELIVERY_GRANT_PERSISTENCE_INVALID","Grant listing returned an invalid result.");
   return result.items;
  }
 });
}
