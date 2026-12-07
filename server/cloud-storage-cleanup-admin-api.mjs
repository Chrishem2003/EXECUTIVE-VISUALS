import { supabaseServerAuthHeaders } from "./supabase-server-credentials.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FIELDS="id,storage_bucket,object_path,reason,attempts,next_attempt_at,last_error,created_at,dead_lettered_at";

function safeUrl(value){
 let parsed;
 try{parsed=new URL(value);}catch{throw new Error("Storage cleanup admin URL must be an absolute URL.");}
 const local=["localhost","127.0.0.1","::1","[::1]"].includes(parsed.hostname.toLowerCase());
 if((parsed.protocol!=="https:"&&!(local&&parsed.protocol==="http:"))||parsed.username||parsed.password||parsed.search||parsed.hash)
  throw new Error("Storage cleanup admin URL must use HTTPS and contain no credentials, query or fragment.");
 return parsed.origin;
}
function parseDate(value,label){
 const match=typeof value==="string"&&value.length<=40
  ?value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:\d{2})$/)
  :null;
 if(!match)throw new Error("Storage cleanup admin "+label+" must be an ISO timestamp with an explicit timezone.");
 const [,year,month,day,hour,minute,second="0"]=match;
 const y=Number(year),m=Number(month),d=Number(day),h=Number(hour),min=Number(minute),sec=Number(second);
 const daysInMonth=m>=1&&m<=12?new Date(Date.UTC(y,m,0)).getUTCDate():0;
 if(d<1||d>daysInMonth||h>23||min>59||sec>59||!Number.isFinite(Date.parse(value)))
  throw new Error("Storage cleanup admin "+label+" must be a valid calendar timestamp.");
 return new Date(value).toISOString();
}
function safeLimit(value){
 if(value===undefined||value===null||value==="")return 50;
 if(!/^\d{1,3}$/.test(String(value)))throw new Error("Storage cleanup admin limit must be an integer between 1 and 100.");
 const n=Number(value);
 if(!Number.isInteger(n)||n<1||n>100)throw new Error("Storage cleanup admin limit must be an integer between 1 and 100.");
 return n;
}
function encodeCursor(row){
 return Buffer.from(JSON.stringify({at:row.dead_lettered_at,id:row.id}),"utf8").toString("base64url");
}
function decodeCursor(value){
 if(!value)return null;
 if(typeof value!=="string"||value.length>512||!/^[A-Za-z0-9_-]+$/.test(value))throw new Error("Storage cleanup admin cursor is invalid.");
 let parsed;
 try{parsed=JSON.parse(Buffer.from(value,"base64url").toString("utf8"));}catch{throw new Error("Storage cleanup admin cursor is invalid.");}
 if(!parsed||typeof parsed!=="object"||typeof parsed.id!=="string"||!UUID.test(parsed.id))throw new Error("Storage cleanup admin cursor is invalid.");
 return{at:parseDate(parsed.at,"cursor timestamp"),id:parsed.id};
}
function publicRecord(row){
 return{
  id:String(row.id||""),
  bucket:String(row.storage_bucket||"").slice(0,120),
  objectPath:typeof row.object_path==="string"?row.object_path.slice(0,1024):"",
  reason:String(row.reason||"").slice(0,100),
  attempts:Math.max(0,Number(row.attempts)||0),
  nextAttemptAt:row.next_attempt_at||null,
  lastError:String(row.last_error||"").slice(0,100),
  createdAt:row.created_at||null,
  quarantinedAt:row.dead_lettered_at||null,
  status:"quarantined"
 };
}

/**
 * Read-only operator view of permanently quarantined storage-cleanup records.
 * It deliberately has no retry, delete, or completion operation.
 */
export function createCloudStorageCleanupAdminApi({
 url=process.env.SUPABASE_URL,
 serviceRoleKey=process.env.SUPABASE_SERVICE_ROLE_KEY,
 adminEmails=process.env.CLOUD_STORAGE_CLEANUP_ADMIN_EMAILS||"",
 fetchImpl=globalThis.fetch,
 timeoutMs=10000
}={}){
 if(!url||!serviceRoleKey)throw new Error("Storage cleanup admin API requires server-side Supabase credentials.");
 if(typeof fetchImpl!=="function")throw new Error("Storage cleanup admin API requires fetch.");
 if(!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>60000)throw new Error("Storage cleanup admin API timeout is invalid.");
 const base=safeUrl(url);
 const admins=new Set(String(adminEmails).split(",").map(value=>value.trim().toLowerCase()).filter(Boolean));
 if(!admins.size)throw new Error("Storage cleanup admin API requires an explicit administrator email allowlist.");
 async function queryRows(params){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   const response=await fetchImpl(base+"/rest/v1/asset_storage_cleanup?"+params.toString(),{
    method:"GET",
    headers:{...supabaseServerAuthHeaders(serviceRoleKey),"accept-profile":"executive_visuals",accept:"application/json"},
    signal:controller.signal
   });
   if(!response.ok)throw new Error("Storage cleanup quarantine query failed (HTTP "+response.status+").");
   const rows=await response.json();
   if(!Array.isArray(rows))throw new Error("Storage cleanup quarantine returned an invalid response.");
   return rows;
  }catch(error){
   if(error?.name==="AbortError")throw new Error("Storage cleanup quarantine query timed out.");
   throw error;
  }finally{clearTimeout(timer);}
 }
 async function checkReadiness(){
  const params=new URLSearchParams({select:"id,dead_lettered_at",dead_lettered_at:"not.is.null",limit:"0"});
  await queryRows(params);
  return true;
 }
 async function handle({method,path,user,query={}}={}){
  if(path!=="/api/admin/storage-cleanup/quarantine")return null;
  if(method!=="GET")return{status:405,body:{error:{code:"METHOD_NOT_ALLOWED",message:"Storage cleanup quarantine history is read-only."}}};
  if(!user?.id||!user?.email)return{status:401,body:{error:{code:"AUTH_REQUIRED",message:"Sign in with a verified account."}}};
  if(user.emailVerified!==true||!admins.has(String(user.email).toLowerCase()))
   return{status:403,body:{error:{code:"STORAGE_CLEANUP_ADMIN_REQUIRED",message:"An explicitly allowlisted, email-verified platform administrator is required."}}};
  try{
   const limit=safeLimit(query.limit),cursor=decodeCursor(query.cursor);
   const from=query.from?parseDate(query.from,"from timestamp"):null;
   const to=query.to?parseDate(query.to,"to timestamp"):null;
   if(from&&to&&Date.parse(from)>Date.parse(to))throw new Error("Storage cleanup admin from timestamp must not be later than to timestamp.");
   const params=new URLSearchParams({select:FIELDS,dead_lettered_at:"not.is.null",order:"dead_lettered_at.desc,id.desc",limit:String(limit+1)});
   if(from&&to)params.set("and","(dead_lettered_at.gte."+from+",dead_lettered_at.lte."+to+")");
   else if(from)params.set("dead_lettered_at","gte."+from);
   else if(to)params.set("dead_lettered_at","lte."+to);
   if(cursor)params.set("or","(dead_lettered_at.lt."+cursor.at+",and(dead_lettered_at.eq."+cursor.at+",id.lt."+cursor.id+"))");
   const rows=await queryRows(params);
   const page=rows.slice(0,limit),nextCursor=rows.length>limit&&page.length?encodeCursor(page[page.length-1]):null;
   return{status:200,body:{records:page.map(publicRecord),nextCursor,hasMore:Boolean(nextCursor),limit,readOnly:true,actions:[]}};
  }catch(error){
   const message=String(error?.message||"Storage cleanup quarantine query failed.");
   const invalid=/must be|is invalid|must not be later/.test(message);
   return{status:invalid?400:503,body:{error:{code:invalid?"INVALID_STORAGE_CLEANUP_QUERY":"STORAGE_CLEANUP_QUARANTINE_UNAVAILABLE",message:invalid?message:"Storage cleanup quarantine history is temporarily unavailable."}}};
  }
 }
 return Object.freeze({handle,checkReadiness});
}
