import { apiRequest } from "../core/api.ts";
import { sha256Blob } from "../core/streaming-sha256.ts";

export type NeonWorkflowUploadIntent={
 assetId:string;
 uploadUrl:string;
 headers:Record<string,string>;
 expiresAt?:string;
};
export type NeonWorkflowUploadResult={assetId:string;replayed:boolean;state:"ready"};

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fail=(code:string,message:string)=>Object.assign(new Error(message),{code});

export function putSignedNeonObject(
 url:string,headers:Record<string,string>,file:Blob,signal:AbortSignal,
 onProgress:(uploadedBytes:number,totalBytes:number)=>void=()=>{}
):Promise<void>{
 if(!/^https:\/\//i.test(url))return Promise.reject(fail("WORKFLOW_ASSET_UPLOAD_URL_INVALID","The private storage upload URL is not HTTPS."));
 if(!headers||typeof headers!=="object"||Array.isArray(headers))return Promise.reject(fail("WORKFLOW_ASSET_UPLOAD_HEADERS_INVALID","The private storage upload headers are invalid."));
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
  if(typeof intent.uploadUrl!=="string"||!/^https:\/\//i.test(intent.uploadUrl)||!intent.headers||typeof intent.headers!=="object")
   throw fail("WORKFLOW_ASSET_UPLOAD_INTENT_INVALID","The private upload reservation returned an invalid receipt.");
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
