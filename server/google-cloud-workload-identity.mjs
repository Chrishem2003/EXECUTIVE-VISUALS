import { createHash } from "node:crypto";

const fail=(message,code="GOOGLE_CLOUD_IDENTITY_INVALID")=>Object.assign(new Error(message),{code});
const hash=value=>createHash("sha256").update(value,"utf8").digest("hex");
const rfc3986=value=>encodeURIComponent(String(value)).replace(/[!'()*]/g,char=>"%"+char.charCodeAt(0).toString(16).toUpperCase());
const validEmail=value=>typeof value==="string"&&/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.iam\.gserviceaccount\.com$/.test(value);

function parsePrefix(raw){
 let match;try{match=/^gs:\/\/([a-z0-9][a-z0-9._-]{1,220})\/([a-z0-9/_-]{1,500})$/i.exec(String(raw||""));}catch{}
 if(!match||!match[2].endsWith("/")||match[2].split("/").slice(0,-1).some(part=>!part||part==="."||part===".."))throw fail("Google Veo requires a private GCS output prefix ending in a slash.","GOOGLE_CLOUD_GCS_PREFIX_INVALID");
 return Object.freeze({bucket:match[1],prefix:match[2]});
}

export function createGoogleCloudWorkloadIdentity({
 fetchImpl=globalThis.fetch,
 outputStorageUri=process.env.GOOGLE_VEO_OUTPUT_GCS_URI,
 serviceAccountEmail=process.env.GOOGLE_CLOUD_SERVICE_ACCOUNT_EMAIL||"",
 expectedProjectId=process.env.GOOGLE_CLOUD_PROJECT_ID||"",
 expectedLocation=process.env.GOOGLE_CLOUD_LOCATION||"",
 expectedModel=process.env.GOOGLE_VEO_MODEL||"",
 metadataBaseUrl="http://metadata.google.internal/computeMetadata/v1",
 timeoutMs=8000,
 now=()=>new Date(),
 signedUrlTtlSeconds=900
}={}){
 if(typeof fetchImpl!=="function")throw fail("Google Cloud workload identity requires fetch.","GOOGLE_CLOUD_IDENTITY_CONFIGURATION_INVALID");
 if(!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>30000)throw fail("Google Cloud metadata timeout is invalid.","GOOGLE_CLOUD_IDENTITY_CONFIGURATION_INVALID");
 if(!Number.isInteger(signedUrlTtlSeconds)||signedUrlTtlSeconds<60||signedUrlTtlSeconds>3600)throw fail("Google Cloud signed URL lifetime must be 60–3600 seconds.","GOOGLE_CLOUD_IDENTITY_CONFIGURATION_INVALID");
 const prefix=parsePrefix(outputStorageUri);
 if(serviceAccountEmail&&!validEmail(serviceAccountEmail))throw fail("Configured Google Cloud service account email is invalid.","GOOGLE_CLOUD_IDENTITY_CONFIGURATION_INVALID");
 let metadata;try{metadata=new URL(metadataBaseUrl);}catch{throw fail("Google metadata server URL is invalid.","GOOGLE_CLOUD_IDENTITY_CONFIGURATION_INVALID");}
 if(!["http:","https:"].includes(metadata.protocol)||metadata.username||metadata.password||metadata.search||metadata.hash)throw fail("Google metadata server URL is invalid.","GOOGLE_CLOUD_IDENTITY_CONFIGURATION_INVALID");
 const root=metadata.toString().replace(/\/$/,"");
 async function requestJson(url,{method="GET",headers={},body,signal}={}){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs),abort=()=>controller.abort();
  signal?.addEventListener("abort",abort,{once:true});
  try{
   let response;try{response=await fetchImpl(url,{method,headers,...(body?{body:JSON.stringify(body)}:{}),signal:controller.signal,redirect:"error"});}
   catch(error){if(error?.name==="AbortError")throw fail("Google Cloud identity request timed out.","GOOGLE_CLOUD_IDENTITY_TIMEOUT");throw fail("Google Cloud identity service is unavailable.","GOOGLE_CLOUD_IDENTITY_UNAVAILABLE");}
   if(!response.ok)throw fail("Google Cloud identity service rejected the request ("+response.status+").","GOOGLE_CLOUD_IDENTITY_REJECTED");
   const value=await response.json();if(!value||typeof value!=="object"||Array.isArray(value))throw fail("Google Cloud identity response is invalid.","GOOGLE_CLOUD_IDENTITY_RESPONSE_INVALID");
   return value;
  }finally{clearTimeout(timer);signal?.removeEventListener("abort",abort);}
 }
 async function requestText(url,{headers={},signal}={}){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs),abort=()=>controller.abort();signal?.addEventListener("abort",abort,{once:true});
  try{let response;try{response=await fetchImpl(url,{method:"GET",headers,signal:controller.signal,redirect:"error"});}catch(error){if(error?.name==="AbortError")throw fail("Google Cloud identity request timed out.","GOOGLE_CLOUD_IDENTITY_TIMEOUT");throw fail("Google Cloud identity service is unavailable.","GOOGLE_CLOUD_IDENTITY_UNAVAILABLE");}if(!response.ok)throw fail("Google Cloud identity service rejected the request ("+response.status+").","GOOGLE_CLOUD_IDENTITY_REJECTED");return await response.text();}
  finally{clearTimeout(timer);signal?.removeEventListener("abort",abort);}
 }
 async function resolveServiceAccountEmail(){
  if(serviceAccountEmail){if(!validEmail(serviceAccountEmail))throw fail("Configured Google Cloud service account email is invalid.","GOOGLE_CLOUD_SERVICE_ACCOUNT_INVALID");return serviceAccountEmail;}
  const email=(await requestText(root+"/instance/service-accounts/default/email",{headers:{"Metadata-Flavor":"Google"}})).trim();
  if(!validEmail(email))throw fail("Google metadata did not return a service-account identity.","GOOGLE_CLOUD_SERVICE_ACCOUNT_INVALID");
  return email;
 }
 async function getAccessToken(){
  const result=await requestJson(root+"/instance/service-accounts/default/token?scopes="+encodeURIComponent("https://www.googleapis.com/auth/cloud-platform"),{headers:{"Metadata-Flavor":"Google"}});
  if(typeof result.access_token!=="string"||result.access_token.length<20||!Number.isFinite(result.expires_in)||result.expires_in<60)throw fail("Google metadata did not return a valid short-lived access token.","GOOGLE_CLOUD_ACCESS_TOKEN_INVALID");
  return result.access_token;
 }
 async function resolveGcsOutputUrl({uri,projectId,location,model}={}){
  if(typeof uri!=="string"||!uri.startsWith("gs://"))throw fail("Veo output must be a GCS object URI.","GOOGLE_CLOUD_GCS_OBJECT_INVALID");
  const match=/^gs:\/\/([a-z0-9][a-z0-9._-]{1,220})\/(.+)$/i.exec(uri);
  if(!match||match[1]!==prefix.bucket||!match[2].startsWith(prefix.prefix)||match[2].split("/").some(part=>part==="."||part==="..")||match[2].includes("\\")||/[?#]/.test(match[2]))throw fail("Veo output object is outside the configured private GCS prefix.","GOOGLE_CLOUD_GCS_OBJECT_OUT_OF_SCOPE");
  if(typeof projectId!=="string"||!projectId.trim()||typeof location!=="string"||!location.trim()||typeof model!=="string"||!model.trim())throw fail("Veo output signing scope is incomplete.","GOOGLE_CLOUD_GCS_OBJECT_INVALID");
  if(expectedProjectId&&projectId!==expectedProjectId||expectedLocation&&location!==expectedLocation||expectedModel&&model!==expectedModel)throw fail("Veo output signing scope does not match the configured staging identity.","GOOGLE_CLOUD_GCS_SCOPE_MISMATCH");
  const email=await resolveServiceAccountEmail(),token=await getAccessToken();
  const date=now();if(!(date instanceof Date)||!Number.isFinite(date.getTime()))throw fail("Google Cloud signing clock is invalid.","GOOGLE_CLOUD_IDENTITY_CONFIGURATION_INVALID");
  const iso=date.toISOString().replace(/[:-]|\.\d{3}/g,""),dateStamp=iso.slice(0,8),credentialScope=dateStamp+"/auto/storage/goog4_request";
  const canonicalUri="/"+rfc3986(prefix.bucket)+"/"+match[2].split("/").map(rfc3986).join("/");
  const params={
   "X-Goog-Algorithm":"GOOG4-RSA-SHA256",
   "X-Goog-Credential":email+"/"+credentialScope,
   "X-Goog-Date":iso,
   "X-Goog-Expires":String(signedUrlTtlSeconds),
   "X-Goog-SignedHeaders":"host"
  };
  const canonicalQuery=Object.keys(params).sort().map(key=>rfc3986(key)+"="+rfc3986(params[key])).join("&");
  const canonicalRequest=["GET",canonicalUri,canonicalQuery,"host:storage.googleapis.com\n","host","UNSIGNED-PAYLOAD"].join("\n");
  const stringToSign=["GOOG4-RSA-SHA256",iso,credentialScope,hash(canonicalRequest)].join("\n");
  const signed=await requestJson("https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/"+encodeURIComponent(email)+":signBlob",{
   method:"POST",headers:{authorization:"Bearer "+token,"content-type":"application/json"},body:{payload:Buffer.from(stringToSign,"utf8").toString("base64")}
  });
  if(typeof signed.signedBlob!=="string"||!signed.signedBlob.trim())throw fail("Google IAM did not return a signed GCS URL signature.","GOOGLE_CLOUD_GCS_SIGNATURE_INVALID");
  let signature;try{signature=Buffer.from(signed.signedBlob,"base64").toString("hex");}catch{throw fail("Google IAM signature encoding is invalid.","GOOGLE_CLOUD_GCS_SIGNATURE_INVALID");}
  if(!/^[a-f0-9]{128,1024}$/i.test(signature))throw fail("Google IAM signature length is invalid.","GOOGLE_CLOUD_GCS_SIGNATURE_INVALID");
  return "https://storage.googleapis.com"+canonicalUri+"?"+canonicalQuery+"&X-Goog-Signature="+signature;
 }
 return Object.freeze({getAccessToken,resolveGcsOutputUrl,resolveServiceAccountEmail,storageBucket:prefix.bucket,storagePrefix:prefix.prefix,identityMode:"google-metadata-server"});
}
