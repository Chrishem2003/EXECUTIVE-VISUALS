function normalizedEmail(value){return String(value||"").trim().toLowerCase();}
export function decodeSupabaseAssurance(accessToken){
 try{const parts=String(accessToken||"").split(".");if(parts.length!==3)return {assuranceLevel:"aal1",authMethods:[]};const claims=JSON.parse(Buffer.from(parts[1],"base64url").toString("utf8"));const methods=Array.isArray(claims.amr)?claims.amr.filter(item=>item&&typeof item.method==="string").slice(0,8).map(item=>({method:String(item.method).slice(0,32),timestamp:Number.isFinite(Number(item.timestamp))?Number(item.timestamp):null})):[];return {assuranceLevel:claims.aal==="aal2"?"aal2":"aal1",authMethods:methods,authTime:Number.isFinite(Number(claims.auth_time))?Number(claims.auth_time):null};}catch{return {assuranceLevel:"aal1",authMethods:[]};}
}
export function isPlatformOwnerIdentity(user,env=process.env){
 const configured=normalizedEmail(env.PLATFORM_OWNER_EMAIL);
 return Boolean(configured&&user?.emailVerified===true&&normalizedEmail(user.email)===configured);
}
export function isPlatformOwner(user,env=process.env){
 return isPlatformOwnerIdentity(user,env)&&user?.assuranceLevel==="aal2";
}
export function isPlatformAdministrator(user,env=process.env){
 return isPlatformOwner(user,env);
}

export function isRecentOwnerAal2(user,{now=Date.now(),maxAgeSeconds=600,clockSkewSeconds=30,env=process.env}={}){
 if(!isPlatformAdministrator(user,env))return false;
 const authTime=Number(user?.authTime);
 if(!Number.isFinite(authTime)||authTime<=0)return false;
 const ageSeconds=now/1000-authTime;
 return ageSeconds>=-clockSkewSeconds&&ageSeconds<=maxAgeSeconds;
}

export function isRecentOwnerIdentityAuth(user,{now=Date.now(),maxAgeSeconds=600,clockSkewSeconds=30}={}){
 if(!isPlatformOwnerIdentity(user))return false;
 const authTime=Number(user?.authTime);
 if(!Number.isFinite(authTime)||authTime<=0)return false;
 const ageSeconds=now/1000-authTime;
 return ageSeconds>=-clockSkewSeconds&&ageSeconds<=maxAgeSeconds;
}

/** A separately provisioned platform operator may act only with a verified, fresh AAL2 session. */
export function isRecentPlatformAdminAal2(user,{now=Date.now(),maxAgeSeconds=600,clockSkewSeconds=30}={}){
 if(user?.emailVerified!==true||user?.assuranceLevel!=="aal2")return false;
 const authTime=Number(user?.authTime);
 if(!Number.isFinite(authTime)||authTime<=0)return false;
 const ageSeconds=now/1000-authTime;
 return ageSeconds>=-clockSkewSeconds&&ageSeconds<=maxAgeSeconds;
}
