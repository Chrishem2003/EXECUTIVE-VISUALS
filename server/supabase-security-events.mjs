import { supabaseServerAuthHeaders } from "./supabase-server-credentials.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function writeSupabaseSecurityEvent({
  supabaseUrl,serviceRoleKey,actorId,eventType,subjectId="",assuranceLevel="unknown",details={},fetchImpl=fetch
}={}){
  if(!UUID.test(String(actorId||"")))throw Object.assign(new Error("A valid security event actor is required."),{code:"SECURITY_EVENT_ACTOR_INVALID",status:400});
  if(!/^[a-z][a-z0-9_.-]{2,95}$/.test(String(eventType||"")))throw Object.assign(new Error("Security event type is invalid."),{code:"SECURITY_EVENT_TYPE_INVALID",status:400});
  if(typeof serviceRoleKey!=="string"||!serviceRoleKey.trim())throw Object.assign(new Error("Server-side Supabase security audit credentials are not configured."),{code:"SECURITY_EVENT_AUDIT_UNAVAILABLE",status:503});
  let origin;
  try{const url=new URL(String(supabaseUrl||""));if(url.protocol!=="https:"&&!["localhost","127.0.0.1","::1"].includes(url.hostname))throw new Error();if(url.username||url.password||url.search||url.hash)throw new Error();origin=url.origin;}
  catch{throw Object.assign(new Error("Supabase security audit URL is invalid."),{code:"SECURITY_EVENT_CONFIG_INVALID",status:503});}
  if(typeof fetchImpl!=="function")throw new TypeError("A fetch implementation is required.");
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
  try{
    let response;
    try{
      response=await fetchImpl(new URL("/rest/v1/owner_security_events",origin),{
        method:"POST",redirect:"error",signal:controller.signal,
        headers:{...supabaseServerAuthHeaders(serviceRoleKey),accept:"application/json","content-type":"application/json","content-profile":"executive_visuals","accept-profile":"executive_visuals",prefer:"return=minimal"},
        body:JSON.stringify({actor_id:actorId,event_type:eventType,subject_id:String(subjectId||"").slice(0,180),assurance_level:["aal1","aal2"].includes(assuranceLevel)?assuranceLevel:"unknown",details:details&&typeof details==="object"&&!Array.isArray(details)?details:{}})
      });
    }catch(error){
      throw Object.assign(new Error(error?.name==="AbortError"?"Supabase security audit timed out.":"Supabase security audit service is unavailable."),{code:error?.name==="AbortError"?"SECURITY_EVENT_AUDIT_TIMEOUT":"SECURITY_EVENT_AUDIT_UNAVAILABLE",status:503});
    }
    if(!response.ok)throw Object.assign(new Error("Supabase security audit failed ("+response.status+")."),{code:"SECURITY_EVENT_AUDIT_FAILED",status:503});
    return {recorded:true};
  }finally{clearTimeout(timer);}
}
