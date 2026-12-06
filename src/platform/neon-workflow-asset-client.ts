import { apiRequest } from "../core/api.ts";
import { sha256Blob } from "../core/streaming-sha256.ts";

export type NeonWorkflowUploadIntent={
 assetId:string;
 uploadUrl:string;
 headers:Record<string,string>;
 expiresAt?:string;
};
export type NeonWorkflowUploadResult={assetId:string;replayed:boolean;state:"ready"};
export type NeonWorkflowDownloadIntent={assetId:string;downloadUrl:string;expiresInSeconds:number;mediaType:string;byteSize:number};

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SIGNED_UPLOAD_HEADERS=["content-type","if-none-match","x-amz-meta-owner-id","x-amz-meta-project-id","x-amz-meta-asset-id","x-amz-meta-expected-size"] as const;
const SUPPORTED_MEDIA_TYPES=new Set(["image/jpeg","image/png","image/webp","image/gif","video/mp4","video/webm","video/quicktime","video/x-matroska","audio/mpeg","audio/wav","audio/x-wav","audio/mp4","audio/ogg","application/pdf","text/plain","text/vtt","application/json"]);
const EXPECTED_SIGNED_HEADER_NAMES=[...SIGNED_UPLOAD_HEADERS,"host"].sort().join(";");
const STORAGE_HOST=/^[a-z0-9-]+\.storage\.[a-z0-9-]+(?:\.[a-z0-9-]+)*\.aws\.neon\.tech$/i;
const STORAGE_BUCKET="executive-visuals-media";
const fail=(code:string,message:string)=>Object.assign(new Error(message),{code});

export function validateNeonSignedUploadUrl(
 url:string,headers:Record<string,string>,{projectId,assetId,now=Date.now(),expiresAt}:{projectId:string;assetId:string;now?:number;expiresAt?:string}
):number{
 const invalid=():never=>{throw fail("WORKFLOW_ASSET_UPLOAD_INTENT_INVALID","The private upload reservation returned an invalid or expired Neon signed URL.");};
 if(!headers||typeof headers!=="object"||Array.isArray(headers)||
    Object.keys(headers).length!==SIGNED_UPLOAD_HEADERS.length||
    SIGNED_UPLOAD_HEADERS.some(name=>typeof headers[name]!=="string"||headers[name].length>2048)||
    Object.keys(headers).some(name=>!SIGNED_UPLOAD_HEADERS.includes(name as typeof SIGNED_UPLOAD_HEADERS[number]))||
    headers["if-none-match"]!=="*"||headers["x-amz-meta-project-id"]!==projectId||
    headers["x-amz-meta-asset-id"]!==assetId||!UUID.test(headers["x-amz-meta-owner-id"])||
    !/^[1-9]\d*$/.test(headers["x-amz-meta-expected-size"])||
    !Number.isSafeInteger(Number(headers["x-amz-meta-expected-size"])))invalid();
 let parsed:URL;
 try{parsed=new URL(url);}catch{invalid();}
 if(parsed!.protocol!=="https:"||parsed!.username||parsed!.password||parsed!.hash||parsed!.port||
    !STORAGE_HOST.test(parsed!.hostname)||!Number.isFinite(now))invalid();
 const parts=parsed!.pathname.split("/").slice(1);
 let decoded:string[];
 try{decoded=parts.map(part=>decodeURIComponent(part));}catch{invalid();}
 if(decoded!.length!==5||decoded![0]!==STORAGE_BUCKET||
    decoded![1]!==headers["x-amz-meta-owner-id"]||decoded![2]!==projectId||
    decoded![3]!==assetId||!UUID.test(decoded![1])||!UUID.test(decoded![2])||
    !UUID.test(decoded![3])||!/^[A-Za-z0-9._-]{1,180}$/.test(decoded![4])||
    decoded![4]==="."||decoded![4]==="..")invalid();
 const required=["X-Amz-Algorithm","X-Amz-Credential","X-Amz-Date","X-Amz-Expires","X-Amz-SignedHeaders","X-Amz-Signature"];
 const keys=[...parsed!.searchParams.keys()];
 if(keys.length!==required.length||required.some(name=>parsed!.searchParams.getAll(name).length!==1)||
    keys.some(name=>!required.includes(name)))invalid();
 const algorithm=parsed!.searchParams.get("X-Amz-Algorithm");
 const credential=parsed!.searchParams.get("X-Amz-Credential")||"";
 const date=parsed!.searchParams.get("X-Amz-Date")||"";
 const expiryText=parsed!.searchParams.get("X-Amz-Expires")||"";
 const signedHeaders=parsed!.searchParams.get("X-Amz-SignedHeaders");
 const signature=parsed!.searchParams.get("X-Amz-Signature")||"";
 const credentialMatch=credential.match(/^([A-Za-z0-9_-]{8,256})\/(\d{8})\/([a-z0-9]+(?:-[a-z0-9]+){2,3})\/s3\/aws4_request$/);
 if(algorithm!=="AWS4-HMAC-SHA256"||!credentialMatch||
    !/^\d{8}T\d{6}Z$/.test(date)||credentialMatch[2]!==date.slice(0,8)||
    !/^(?:[3-9]\d|[1-8]\d{2}|900)$/.test(expiryText)||signedHeaders!==EXPECTED_SIGNED_HEADER_NAMES||
    !/^[a-f0-9]{64}$/i.test(signature))invalid();
 const issuedAt=Date.parse(date.slice(0,4)+"-"+date.slice(4,6)+"-"+date.slice(6,8)+"T"+
    date.slice(9,11)+":"+date.slice(11,13)+":"+date.slice(13,15)+"Z");
 const expiresAtMs=issuedAt+Number(expiryText)*1000;
 if(!Number.isFinite(issuedAt)||issuedAt>now+5*60*1000||expiresAtMs-now<15*1000)invalid();
 if(expiresAt!==undefined){
  const reservationExpiry=Date.parse(expiresAt);
  if(!Number.isFinite(reservationExpiry)||reservationExpiry-now<15*1000||
     reservationExpiry>expiresAtMs+60*1000)invalid();
 }
 return expiresAtMs;
}

export function validateNeonSignedDownloadUrl(
 url:string,{projectId,assetId,now=Date.now(),expectedExpiresInSeconds}:{projectId:string;assetId:string;now?:number;expectedExpiresInSeconds?:number}
):number{
 const invalid=():never=>{throw fail("WORKFLOW_ASSET_DOWNLOAD_INTENT_INVALID","The private download reservation returned an invalid or expired Neon signed URL.");};
 let parsed:URL;
 try{parsed=new URL(url);}catch{invalid();}
 if(parsed!.protocol!=="https:"||parsed!.username||parsed!.password||parsed!.hash||parsed!.port||
    !STORAGE_HOST.test(parsed!.hostname)||!Number.isFinite(now))invalid();
 const parts=parsed!.pathname.split("/").slice(1);
 let decoded:string[];
 try{decoded=parts.map(part=>decodeURIComponent(part));}catch{invalid();}
 if(decoded!.length!==5||decoded![0]!==STORAGE_BUCKET||!UUID.test(decoded![1])||
    decoded![2]!==projectId||decoded![3]!==assetId||!UUID.test(decoded![2])||!UUID.test(decoded![3])||
    !/^[A-Za-z0-9._-]{1,180}$/.test(decoded![4])||decoded![4]==="."||decoded![4]==="..")invalid();
 const required=["X-Amz-Algorithm","X-Amz-Credential","X-Amz-Date","X-Amz-Expires","X-Amz-SignedHeaders","X-Amz-Signature"];
 const keys=[...parsed!.searchParams.keys()];
 if(keys.length!==required.length||required.some(name=>parsed!.searchParams.getAll(name).length!==1)||
    keys.some(name=>!required.includes(name)))invalid();
 const algorithm=parsed!.searchParams.get("X-Amz-Algorithm");
 const credential=parsed!.searchParams.get("X-Amz-Credential")||"";
 const date=parsed!.searchParams.get("X-Amz-Date")||"";
 const expiryText=parsed!.searchParams.get("X-Amz-Expires")||"";
 const signedHeaders=parsed!.searchParams.get("X-Amz-SignedHeaders");
 const signature=parsed!.searchParams.get("X-Amz-Signature")||"";
 const credentialMatch=credential.match(/^([A-Za-z0-9_-]{8,256})\/(\d{8})\/([a-z0-9]+(?:-[a-z0-9]+){2,3})\/s3\/aws4_request$/);
 if(algorithm!=="AWS4-HMAC-SHA256"||!credentialMatch||
    !/^\d{8}T\d{6}Z$/.test(date)||credentialMatch[2]!==date.slice(0,8)||
    !/^(?:[3-9]\d|[1-9]\d{2}|[1-2]\d{3}|3000|3[0-5]\d{2}|3600)$/.test(expiryText)||
    signedHeaders!=="host"||!/^[a-f0-9]{64}$/i.test(signature))invalid();
 if(expectedExpiresInSeconds!==undefined&&Number(expiryText)!==expectedExpiresInSeconds)invalid();
 const issuedAt=Date.parse(date.slice(0,4)+"-"+date.slice(4,6)+"-"+date.slice(6,8)+"T"+
    date.slice(9,11)+":"+date.slice(11,13)+":"+date.slice(13,15)+"Z");
 const expiresAtMs=issuedAt+Number(expiryText)*1000;
 if(!Number.isFinite(issuedAt)||issuedAt>now+5*60*1000||expiresAtMs-now<15*1000)invalid();
 return expiresAtMs;
}

export async function getNeonWorkflowAssetDownload({
 projectId,assetId,request=apiRequest,now=Date.now()
}:{projectId:string;assetId:string;request?:<T>(path:string,init?:RequestInit)=>Promise<T>;now?:number}):Promise<NeonWorkflowDownloadIntent>{
 if(!UUID.test(projectId)||!UUID.test(assetId))throw fail("WORKFLOW_ASSET_DOWNLOAD_INTENT_INVALID","The private asset or project identifier is invalid.");
 const intent=await request<NeonWorkflowDownloadIntent>("/api/cloud/workflow-assets/"+encodeURIComponent(assetId)+"/download-url",{
  method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId})
 });
 if(!intent||intent.assetId!==assetId||typeof intent.mediaType!=="string"||
    !SUPPORTED_MEDIA_TYPES.has(intent.mediaType)||!Number.isSafeInteger(intent.byteSize)||intent.byteSize<1||intent.byteSize>262144000||
    !Number.isInteger(intent.expiresInSeconds)||intent.expiresInSeconds<30||intent.expiresInSeconds>3600)
  throw fail("WORKFLOW_ASSET_DOWNLOAD_INTENT_INVALID","The private asset download reservation is invalid.");
 validateNeonSignedDownloadUrl(intent.downloadUrl,{projectId,assetId,now,expectedExpiresInSeconds:intent.expiresInSeconds});
 return Object.freeze({...intent});
}

export function putSignedNeonObject(
 url:string,headers:Record<string,string>,file:Blob,signal:AbortSignal,
 onProgress:(uploadedBytes:number,totalBytes:number)=>void=()=>{}
):Promise<void>{
 if(!headers||typeof headers!=="object"||Array.isArray(headers))return Promise.reject(fail("WORKFLOW_ASSET_UPLOAD_HEADERS_INVALID","The private storage upload headers are invalid."));
 try{
  validateNeonSignedUploadUrl(url,headers,{projectId:headers["x-amz-meta-project-id"],assetId:headers["x-amz-meta-asset-id"]});
  if(file.size!==Number(headers["x-amz-meta-expected-size"])||file.type.toLowerCase()!==headers["content-type"])
   throw fail("WORKFLOW_ASSET_UPLOAD_INTENT_INVALID","The file does not match the signed Neon upload reservation.");
 }catch(error){return Promise.reject(error);}
 if(signal.aborted)return Promise.reject(Object.assign(new Error("Upload cancelled."),{name:"AbortError"}));
 return new Promise((resolve,reject)=>{
  const xhr=new XMLHttpRequest();
  let settled=false;
  const finish=(error?:Error)=>{
   if(settled)return;settled=true;signal.removeEventListener("abort",abort);
   if(error)reject(error);else resolve();
  };
  const abort=()=>xhr.abort();
  xhr.open("PUT",url,true);
  xhr.withCredentials=false;
  for(const [name,value] of Object.entries(headers)){
   if(!/^[a-z0-9-]+$/i.test(name)||typeof value!=="string"||value.length>2048){
    finish(fail("WORKFLOW_ASSET_UPLOAD_HEADERS_INVALID","The private storage upload headers are invalid."));return;
   }
   xhr.setRequestHeader(name,value);
  }
  xhr.upload.onprogress=event=>{
   if(event.lengthComputable)onProgress(event.loaded,event.total);
  };
  xhr.onload=()=>{
   if(xhr.status>=200&&xhr.status<300)finish();
   else finish(fail("WORKFLOW_ASSET_STORAGE_PUT_FAILED","Private object storage rejected the upload (HTTP "+xhr.status+")."));
  };
  xhr.onerror=()=>finish(fail("WORKFLOW_ASSET_STORAGE_PUT_FAILED","Private object storage could not receive the upload."));
  xhr.onabort=()=>finish(Object.assign(new Error("Upload cancelled."),{name:"AbortError"}));
  signal.addEventListener("abort",abort,{once:true});
  if(signal.aborted){abort();return;}
  try{xhr.send(file);}catch{finish(fail("WORKFLOW_ASSET_STORAGE_PUT_FAILED","Private object storage could not start the upload."));}
 });
}

export async function uploadNeonWorkflowFile({
 file,projectId,signal,onProgress=()=>{},request=apiRequest,putObject=putSignedNeonObject
}:{
 file:File;projectId:string;signal:AbortSignal;
 onProgress?:(uploadedBytes:number,totalBytes:number)=>void;
 request?:<T>(path:string,init?:RequestInit)=>Promise<T>;
 putObject?:(url:string,headers:Record<string,string>,file:Blob,signal:AbortSignal,onProgress:(uploadedBytes:number,totalBytes:number)=>void)=>Promise<void>;
}):Promise<NeonWorkflowUploadResult>{
 let assetId="";
 try{
  const intent=await request<NeonWorkflowUploadIntent>("/api/cloud/workflow-assets/uploads",{
   method:"POST",headers:{"content-type":"application/json"},
   body:JSON.stringify({projectId,originalName:file.name,mediaType:file.type.toLowerCase(),byteSize:file.size,metadata:{source:"executive-visuals-library"}})
  });
  if(!intent||!UUID.test(String(intent.assetId||"")))
   throw fail("WORKFLOW_ASSET_UPLOAD_INTENT_INVALID","The private upload reservation returned an invalid receipt.");
  assetId=intent.assetId;
  if(typeof intent.uploadUrl!=="string"||!/^https:\/\//i.test(intent.uploadUrl)||!intent.headers||typeof intent.headers!=="object"||
     Object.keys(intent.headers).length!==SIGNED_UPLOAD_HEADERS.length||
     SIGNED_UPLOAD_HEADERS.some(name=>typeof intent.headers[name]!=="string"||intent.headers[name].length>2048)||
     Object.keys(intent.headers).some(name=>!SIGNED_UPLOAD_HEADERS.includes(name as typeof SIGNED_UPLOAD_HEADERS[number]))||
     intent.headers["content-type"]!==file.type.toLowerCase()||intent.headers["if-none-match"]!=="*"||
     intent.headers["x-amz-meta-project-id"]!==projectId||intent.headers["x-amz-meta-asset-id"]!==assetId||
     intent.headers["x-amz-meta-expected-size"]!==String(file.size)||
     !UUID.test(intent.headers["x-amz-meta-owner-id"]))
   throw fail("WORKFLOW_ASSET_UPLOAD_INTENT_INVALID","The private upload reservation returned invalid signed headers or an invalid HTTPS URL.");
  validateNeonSignedUploadUrl(intent.uploadUrl,intent.headers,{projectId,assetId,expiresAt:intent.expiresAt});
  if(signal.aborted)throw Object.assign(new Error("Upload cancelled."),{name:"AbortError"});
  const sha256=await sha256Blob(file,{signal});
  onProgress(0,file.size);
  await putObject(intent.uploadUrl,intent.headers,file,signal,onProgress);
  if(signal.aborted)throw Object.assign(new Error("Upload cancelled."),{name:"AbortError"});
  return await request<NeonWorkflowUploadResult>("/api/cloud/workflow-assets/"+encodeURIComponent(assetId)+"/complete",{
   method:"POST",headers:{"content-type":"application/json"},
   body:JSON.stringify({projectId,originalName:file.name,mediaType:file.type.toLowerCase(),byteSize:file.size,sha256})
  });
 }catch(error){
  if(assetId){
   await request("/api/cloud/workflow-assets/"+encodeURIComponent(assetId)+"/cancel",{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId})
   }).catch(()=>{});
  }
  throw error;
 }
}
