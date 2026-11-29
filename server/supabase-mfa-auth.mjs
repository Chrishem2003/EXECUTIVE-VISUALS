const fail=(message,code,status=502,details={})=>Object.assign(new Error(message),{code,status,...details});
function endpoint(base,path){
 let url;
 try{url=new URL(base);}catch{throw fail("Supabase URL is invalid.","SUPABASE_AUTH_CONFIG_INVALID",500);}
 if(url.protocol!=="https:"&&![ "localhost","127.0.0.1","::1" ].includes(url.hostname))throw fail("Supabase authentication requires HTTPS.","SUPABASE_AUTH_CONFIG_INVALID",500);
 return new URL(path,url.origin);
}
function safeProviderCode(data){
 const candidate=data?.error_code??data?.code??data?.error??"";
 const value=String(candidate).toLowerCase().replace(/[^a-z0-9_]/g,"_").replace(/_+/g,"_").slice(0,64);
 return /^[a-z][a-z0-9_]{0,63}$/.test(value)?value:"unknown";
}
async function request({supabaseUrl,publishableKey,accessToken,path,method="GET",body,fetchImpl=fetch}){
 if(!accessToken||String(accessToken).length>8192)throw fail("An authenticated session is required.","AUTH_REQUIRED",401);
 if(!publishableKey||String(publishableKey).length>4096)throw fail("Supabase publishable key is not configured.","SUPABASE_AUTH_CONFIG_INVALID",500);
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
 try{
  let response;
  try{
   response=await fetchImpl(endpoint(supabaseUrl,path),{method,redirect:"error",signal:controller.signal,headers:{apikey:String(publishableKey),authorization:"Bearer "+accessToken,"content-type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)})});
  }catch(error){
   throw fail(error?.name==="AbortError"?"Identity provider timed out.":"Identity provider is unavailable.",error?.name==="AbortError"?"SUPABASE_MFA_TIMEOUT":"SUPABASE_MFA_NETWORK_ERROR",503);
  }
  const raw=await response.text();
  if(raw.length>256*1024)throw fail("Identity provider returned an oversized response.","SUPABASE_MFA_INVALID_RESPONSE",502);
  let data={};
  try{data=raw?JSON.parse(raw):{};}catch{throw fail("Identity provider returned invalid JSON.","SUPABASE_MFA_INVALID_RESPONSE",502);}
  if(!response.ok){
   const providerCode=safeProviderCode(data);
   const status=response.status===429?429:response.status===400||response.status===422?400:response.status===401?401:response.status===403?403:response.status>=500?503:502;
   const message=status===429?"Supabase rate limit reached. Wait before retrying.":status===400?"Supabase rejected the MFA request.":status===401?(providerCode.includes("jwt")||providerCode==="session_not_found"?"Your Supabase session has expired. Sign out and sign in again.":"Supabase rejected the session or publishable key. Verify the staging credentials and sign in again."):status===403?"Supabase denied this MFA operation. Check the project's Auth MFA policy and user permissions.":status===503?"Supabase Auth is temporarily unavailable. Retry after the provider recovers.":"Supabase MFA endpoint returned an unexpected response. Verify the project URL and Auth API configuration.";
   throw fail(message,"SUPABASE_MFA_UPSTREAM_"+response.status+"_"+providerCode,status,{upstreamStatus:response.status,upstreamCode:providerCode});
  }
  return data;
 }finally{clearTimeout(timer);}
}
export function listSupabaseMfaFactors(options){return request({...options,path:"/auth/v1/factors"});}
export function enrollSupabaseTotp(options){return request({...options,path:"/auth/v1/factors",method:"POST",body:{factor_type:"totp",friendly_name:String(options.friendlyName||"Executive Visuals owner authenticator").slice(0,80)}});}
export function challengeSupabaseMfa(options){const id=String(options.factorId||"");if(!/^[0-9a-f-]{36}$/i.test(id))throw fail("A valid authenticator factor is required.","MFA_FACTOR_INVALID",400);return request({...options,path:"/auth/v1/factors/"+id+"/challenge",method:"POST",body:{}});}
export function verifySupabaseMfa(options){const id=String(options.factorId||""),challenge=String(options.challengeId||""),code=String(options.code||"").replace(/\\s/g,"");if(!/^[0-9a-f-]{36}$/i.test(id)||!/^[0-9a-f-]{36}$/i.test(challenge)||!/^[0-9]{6,8}$/.test(code))throw fail("Enter the current authenticator code.","MFA_CODE_INVALID",400);return request({...options,path:"/auth/v1/factors/"+id+"/verify",method:"POST",body:{challenge_id:challenge,code}});}
export function unenrollSupabaseMfaFactor(options){const id=String(options.factorId||"");if(!/^[0-9a-f-]{36}$/i.test(id))throw fail("A valid authenticator factor is required.","MFA_FACTOR_INVALID",400);return request({...options,path:"/auth/v1/factors/"+id,method:"DELETE"});}

export function assertSupabaseMfaFactorRemovalAllowed(factors,factorId){
 const id=String(factorId||"");
 if(!/^[0-9a-f-]{36}$/i.test(id))throw fail("A valid authenticator factor is required.","MFA_FACTOR_INVALID",400);
 const all=Array.isArray(factors)?factors:[];
 const target=all.find(f=>String(f?.id||"")===id&&f?.factor_type==="totp");
 if(!target)throw fail("That authenticator factor is not registered to this owner account.","MFA_FACTOR_NOT_FOUND",404);
 const verifiedCount=all.filter(f=>f?.factor_type==="totp"&&f?.status==="verified").length;
 if(target.status==="verified"&&verifiedCount<=1)throw fail("Add and verify a backup authenticator before removing the last verified factor.","MFA_LAST_FACTOR_PROTECTED",409);
 return {target,verifiedCount,remainingVerifiedFactors:verifiedCount-(target.status==="verified"?1:0)};
}
