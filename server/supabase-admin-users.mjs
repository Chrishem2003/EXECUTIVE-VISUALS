import { supabaseServerAuthHeaders } from "./supabase-server-credentials.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function failure(message,code,status=502){return Object.assign(new Error(message),{code,status});}
function safeBase(value){
 let url;try{url=new URL(String(value||""));}catch{throw failure("Supabase URL is invalid.","SUPABASE_ADMIN_CONFIG_INVALID",500);}
 if(url.protocol!=="https:"&& !["localhost","127.0.0.1","::1"].includes(url.hostname))throw failure("Supabase admin requests require HTTPS.","SUPABASE_ADMIN_CONFIG_INVALID",500);
 if(url.username||url.password||url.search||url.hash)throw failure("Supabase URL must not contain credentials or query parameters.","SUPABASE_ADMIN_CONFIG_INVALID",500);
 return url.origin;
}
async function request({supabaseUrl,serviceRoleKey,path,method="GET",body,fetchImpl=fetch,profile}){
 const origin=safeBase(supabaseUrl),key=String(serviceRoleKey||"").trim();
 if(!key)throw failure("Server-side Supabase admin credentials are not configured.","SUPABASE_ADMIN_CONFIG_MISSING",503);
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
 try{
  let response;try{response=await fetchImpl(new URL(path,origin),{method,redirect:"error",signal:controller.signal,headers:{
   ...supabaseServerAuthHeaders(key),accept:"application/json",
   ...(body===undefined?{}:{"content-type":"application/json"}),
   ...(profile?{"content-profile":profile,"accept-profile":profile}:{})
  },...(body===undefined?{}:{body:JSON.stringify(body)})});}
  catch(error){throw failure(error?.name==="AbortError"?"Supabase admin request timed out.":"Supabase admin service is temporarily unavailable.",error?.name==="AbortError"?"SUPABASE_ADMIN_TIMEOUT":"SUPABASE_ADMIN_UNAVAILABLE",503);}
  const raw=await response.text();if(raw.length>1024*1024)throw failure("Supabase admin returned an oversized response.","SUPABASE_ADMIN_RESPONSE_INVALID");
  let payload={};try{payload=raw?JSON.parse(raw):{};}catch{throw failure("Supabase admin returned invalid JSON.","SUPABASE_ADMIN_RESPONSE_INVALID");}
  if(!response.ok)throw failure("Supabase admin request failed ("+response.status+").","SUPABASE_ADMIN_REQUEST_FAILED",response.status===401||response.status===403?403:502);
  return payload;
 }finally{clearTimeout(timer);}
}
export async function getSupabaseAdminUser({supabaseUrl,serviceRoleKey,userId,fetchImpl=fetch}={}){
 if(!UUID.test(String(userId||"")))throw failure("A valid account ID is required.","ADMIN_USER_ID_INVALID",400);
 const user=await request({supabaseUrl,serviceRoleKey,path:"/auth/v1/admin/users/"+encodeURIComponent(userId),fetchImpl});
 if(String(user?.id||"")!==String(userId))return null;
 return {id:String(user.id),email:String(user.email||""),emailVerified:Boolean(user.email_confirmed_at),
  bannedUntil:user.banned_until||null,isSuspended:Boolean(user.banned_until&&Date.parse(user.banned_until)>Date.now())};
}
export async function listSupabaseAdminUsers({supabaseUrl,serviceRoleKey,fetchImpl=fetch,maxPages=10}={}){
 const users=[];const perPage=100;
 for(let page=1;page<=Math.max(1,Math.min(10,Number(maxPages)||10));page++){
  const payload=await request({supabaseUrl,serviceRoleKey,path:"/auth/v1/admin/users?page="+page+"&per_page="+perPage,fetchImpl});
  const rows=Array.isArray(payload?.users)?payload.users:[];
  for(const user of rows){
   if(!user||!UUID.test(String(user.id||"")))continue;
   users.push({id:String(user.id),email:String(user.email||""),emailVerified:Boolean(user.email_confirmed_at),createdAt:user.created_at||null,lastSignInAt:user.last_sign_in_at||null,bannedUntil:user.banned_until||null,isSuspended:Boolean(user.banned_until&&Date.parse(user.banned_until)>Date.now())});
  }
  if(rows.length<perPage)break;
 }
 return users;
}
export async function setSupabaseUserBan({supabaseUrl,serviceRoleKey,userId,suspended,fetchImpl=fetch}={}){
 if(!UUID.test(String(userId||"")))throw failure("A valid account ID is required.","ADMIN_USER_ID_INVALID",400);
 const payload=await request({supabaseUrl,serviceRoleKey,path:"/auth/v1/admin/users/"+encodeURIComponent(userId),method:"PUT",body:{ban_duration:suspended?"876000h":"none"},fetchImpl});
 if(String(payload?.id||"")!==userId)throw failure("Supabase did not confirm the requested account status.","SUPABASE_ADMIN_RESPONSE_INVALID");
 const isSuspended=Boolean(payload.banned_until&&Date.parse(payload.banned_until)>Date.now());
 if(isSuspended!==Boolean(suspended))throw failure("Supabase did not confirm the requested account status.","SUPABASE_ADMIN_STATUS_UNCONFIRMED",502);
 return {userId,isSuspended,bannedUntil:payload.banned_until||null};
}
export async function writeSupabaseAdminAudit({supabaseUrl,serviceRoleKey,actorId,eventType,subjectType,subjectId,details={},fetchImpl=fetch}={}){
 if(!UUID.test(String(actorId||"")))throw failure("A valid administrator identity is required.","ADMIN_AUDIT_ACTOR_INVALID",400);
 if(!/^[a-z][a-z0-9_.-]{2,95}$/.test(String(eventType||"")))throw failure("Audit event type is invalid.","ADMIN_AUDIT_EVENT_INVALID",400);
 const safeDetails=details&&typeof details==="object"&&!Array.isArray(details)?details:{};
 const reason=String(safeDetails.reason||"Administrator security action").trim().slice(0,500);
 if(reason.length<3)throw failure("An audit reason is required.","ADMIN_AUDIT_REASON_REQUIRED",400);
 return request({supabaseUrl,serviceRoleKey,path:"/rest/v1/rpc/write_financial_admin_audit",method:"POST",profile:"executive_visuals",body:{
  p_actor_id:actorId,p_action:eventType,p_resource_type:String(subjectType||"platform").slice(0,80),
  p_resource_id:String(subjectId||"").slice(0,180),p_reason:reason,p_request_id:null,p_metadata:safeDetails
 },fetchImpl});
}
export async function revokeSupabaseUserSessions({store,userId,supabaseUrl,publishableKey,refreshSession,revokeGlobally,now=Date.now()}={}){
 if(!store||typeof store.listUserSessions!=="function"||typeof store.deleteAllForUser!=="function")throw failure("Supabase session revocation is unavailable.","SESSION_STORE_UNAVAILABLE",503);
 const sessions=store.listUserSessions(userId);
 if(!sessions.length)return {revokedSessions:0,remoteRevoked:false};
 let lastError=null;
 for(const session of sessions){
  try{
   let accessToken=session.accessToken;
   if(!accessToken||Date.parse(session.accessExpiresAt)<=now+30000){
    const refreshed=await refreshSession({supabaseUrl,publishableKey,refreshToken:session.refreshToken});
    if(!refreshed)continue;
    accessToken=refreshed.accessToken;
    if(typeof store.rotateByHash==="function")store.rotateByHash(session.tokenHash,refreshed);
   }
   await revokeGlobally({supabaseUrl,publishableKey,accessToken});
   const revokedSessions=store.deleteAllForUser(userId);
   return {revokedSessions,remoteRevoked:true};
  }catch(error){lastError=error;}
 }
 throw failure(lastError?.message||"Supabase could not confirm global session revocation.","SESSION_REVOCATION_UNCONFIRMED",503);
}

export async function writeSupabaseSecurityEvent({supabaseUrl,serviceRoleKey,actorId,eventType,subjectId="",assuranceLevel="unknown",details={},fetchImpl=fetch}={}){
 if(!UUID.test(String(actorId||"")))throw failure("A valid security event actor is required.","SECURITY_EVENT_ACTOR_INVALID",400);
 if(!/^[a-z][a-z0-9_.-]{2,95}$/.test(String(eventType||"")))throw failure("Security event type is invalid.","SECURITY_EVENT_TYPE_INVALID",400);
 const safeDetails=details&&typeof details==="object"&&!Array.isArray(details)?details:{};
 return request({supabaseUrl,serviceRoleKey,path:"/rest/v1/owner_security_events",method:"POST",profile:"executive_visuals",body:{
  actor_id:actorId,event_type:eventType,subject_id:String(subjectId||"").slice(0,180),
  assurance_level:["aal1","aal2"].includes(assuranceLevel)?assuranceLevel:"unknown",details:safeDetails
 },fetchImpl});
}
export async function listSupabaseAdminAudit({supabaseUrl,serviceRoleKey,limit=100,fetchImpl=fetch}={}){
 const bounded=Math.max(1,Math.min(200,Number.isFinite(Number(limit))?Math.trunc(Number(limit)):100));
 const [financial,security,subscriptions]=await Promise.all([
  request({supabaseUrl,serviceRoleKey,path:"/rest/v1/financial_admin_audit?select=id,actor_id,action,resource_type,resource_id,created_at&order=created_at.desc&limit="+bounded,fetchImpl,profile:"executive_visuals"}),
  request({supabaseUrl,serviceRoleKey,path:"/rest/v1/owner_security_events?select=id,actor_id,event_type,subject_id,created_at&order=created_at.desc&limit="+bounded,fetchImpl,profile:"executive_visuals"}),
  request({supabaseUrl,serviceRoleKey,path:"/rest/v1/subscription_events?select=id,subscription_id,owner_id,actor_id,event_type,source,created_at&order=created_at.desc&limit="+bounded,fetchImpl,profile:"executive_visuals"})
 ]);
 const financeRows=(Array.isArray(financial)?financial:[]).map(row=>({
  id:String(row.id||""),ownerId:String(row.actor_id||""),eventType:String(row.action||"").slice(0,100),
  subjectType:String(row.resource_type||"").slice(0,80),subjectId:String(row.resource_id||"").slice(0,180),
  createdAt:row.created_at||null,durable:true
 }));
 const securityRows=(Array.isArray(security)?security:[]).map(row=>({
  id:String(row.id||""),ownerId:String(row.actor_id||""),eventType:String(row.event_type||"").slice(0,100),
  subjectType:"owner_security",subjectId:String(row.subject_id||"").slice(0,180),
  createdAt:row.created_at||null,durable:true
 }));
 const subscriptionRows=(Array.isArray(subscriptions)?subscriptions:[]).map(row=>({
  id:String(row.id||""),ownerId:String(row.actor_id||""),customerId:String(row.owner_id||""),eventType:"subscription."+String(row.event_type||"").slice(0,80),
  subjectType:"customer_subscription",subjectId:String(row.subscription_id||"").slice(0,180),
  createdAt:row.created_at||null,durable:true
 }));
 return [...financeRows,...securityRows,...subscriptionRows].sort((a,b)=>Date.parse(b.createdAt||0)-Date.parse(a.createdAt||0)).slice(0,bounded);
}
export async function listSupabasePlatformAdminRoles({supabaseUrl,serviceRoleKey,fetchImpl=fetch}={}){
 const rows=await request({supabaseUrl,serviceRoleKey,path:"/rest/v1/platform_admins?select=user_id,role&order=role.asc&limit=500",fetchImpl,profile:"executive_visuals"});
 return (Array.isArray(rows)?rows:[]).filter(row=>UUID.test(String(row.user_id||""))).map(row=>({userId:String(row.user_id),role:String(row.role||"").slice(0,64)}));
}

export async function getSupabasePlatformAdminRole({supabaseUrl,serviceRoleKey,userId,fetchImpl=fetch}={}){
 if(!UUID.test(String(userId||"")))throw failure("A valid account ID is required.","ADMIN_USER_ID_INVALID",400);
 const path="/rest/v1/platform_admins?select=user_id,role&user_id=eq."+encodeURIComponent(userId)+"&limit=1";
 const rows=await request({supabaseUrl,serviceRoleKey,path,fetchImpl,profile:"executive_visuals"});
 const row=Array.isArray(rows)?rows[0]:null;
 return row?String(row.role||""):null;
}
