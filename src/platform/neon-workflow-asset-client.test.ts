import test from "node:test";
import assert from "node:assert/strict";
import {putSignedNeonObject,uploadNeonWorkflowFile,validateNeonSignedUploadUrl,validateNeonSignedDownloadUrl,getNeonWorkflowAssetDownload} from "./neon-workflow-asset-client.ts";

const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const assetId="323e4567-e89b-42d3-a456-426614174000";
const file=new File(["private asset bytes"],"clip.txt",{type:"text/plain"});
const signedHeaders="content-type;host;if-none-match;x-amz-meta-asset-id;x-amz-meta-expected-size;x-amz-meta-owner-id;x-amz-meta-project-id";
function makeSignedUploadUrl({host="br-test-branch.storage.c-2.us-east-2.aws.neon.tech",issuedAt=Date.now(),expires=300,signed=signedHeaders,pathAssetId=assetId,duplicateDate=false}:{
 host?:string;issuedAt?:number;expires?:number;signed?:string;pathAssetId?:string;duplicateDate?:boolean
}={}){
 const date=new Date(issuedAt).toISOString().replace(/[-:]/g,"").replace(/\.\d{3}Z$/,"Z");
 const scopeDate=date.slice(0,8);
 const query=new URLSearchParams({
  "X-Amz-Algorithm":"AWS4-HMAC-SHA256",
  "X-Amz-Credential":"nak_testkey123/"+scopeDate+"/us-east-2/s3/aws4_request",
  "X-Amz-Date":date,"X-Amz-Expires":String(expires),
  "X-Amz-SignedHeaders":signed,"X-Amz-Signature":"a".repeat(64)
 });
 if(duplicateDate)query.append("X-Amz-Date",date);
 return "https://"+host+"/executive-visuals-media/"+ownerId+"/"+projectId+"/"+pathAssetId+"/clip.txt?"+query.toString();
}
function makeSignedDownloadUrl({host="br-test-branch.storage.c-2.us-east-2.aws.neon.tech",issuedAt=Date.now(),expires=300,signed="host",pathProjectId=projectId,pathAssetId=assetId,duplicateSignature=false}={}){
 const date=new Date(issuedAt).toISOString().replace(/[-:]/g,"").replace(/\.\d{3}Z$/,"Z");
 const scopeDate=date.slice(0,8);
 const query=new URLSearchParams({
  "X-Amz-Algorithm":"AWS4-HMAC-SHA256",
  "X-Amz-Credential":"nak_testkey123/"+scopeDate+"/us-east-2/s3/aws4_request",
  "X-Amz-Date":date,"X-Amz-Expires":String(expires),
  "X-Amz-SignedHeaders":signed,"X-Amz-Signature":"b".repeat(64)
 });
 if(duplicateSignature)query.append("X-Amz-Signature","c".repeat(64));
 return "https://"+host+"/executive-visuals-media/"+ownerId+"/"+pathProjectId+"/"+pathAssetId+"/clip.txt?"+query.toString();
}

const intent={assetId,uploadUrl:makeSignedUploadUrl(),expiresAt:new Date(Date.now()+240000).toISOString(),
 headers:{"content-type":"text/plain","if-none-match":"*","x-amz-meta-owner-id":ownerId,"x-amz-meta-project-id":projectId,"x-amz-meta-asset-id":assetId,"x-amz-meta-expected-size":String(file.size)}};

test("reserves, hashes, uploads directly with signed headers, and completes the Neon asset",async()=>{
 const calls:string[]=[];
 const progress:number[]=[];
 const request=async<T>(path:string,init?:RequestInit):Promise<T>=>{
  calls.push(path);
  if(path.endsWith("/uploads"))return intent as T;
  if(path.endsWith("/complete"))return{assetId,replayed:false,state:"ready"} as T;
  throw new Error("unexpected API call");
 };
 const result=await uploadNeonWorkflowFile({file,projectId,signal:new AbortController().signal,request,
  putObject:async(url,headers,blob,signal,onProgress)=>{
   assert.equal(url,intent.uploadUrl);assert.deepEqual(headers,intent.headers);assert.equal(blob,file);assert.equal(signal.aborted,false);
   onProgress(file.size,file.size);
  },onProgress:(uploaded,total)=>progress.push(Math.round(uploaded/total*100))});
 assert.deepEqual(result,{assetId,replayed:false,state:"ready"});
 assert.deepEqual(calls,["/api/cloud/workflow-assets/uploads","/api/cloud/workflow-assets/"+assetId+"/complete"]);
 assert.equal(progress.at(-1),100);
});

test("cancels the durable upload intent when the signed storage PUT fails",async()=>{
 const calls:string[]=[];
 const request=async<T>(path:string):Promise<T>=>{
  calls.push(path);
  if(path.endsWith("/uploads"))return intent as T;
  if(path.endsWith("/cancel"))return{assetId,cleanupPending:true} as T;
  throw new Error("unexpected API call");
 };
 await assert.rejects(uploadNeonWorkflowFile({file,projectId,signal:new AbortController().signal,request,
  putObject:async()=>{throw Object.assign(new Error("storage unavailable"),{code:"STORAGE_TIMEOUT"});}}),/storage unavailable/);
 assert.deepEqual(calls,["/api/cloud/workflow-assets/uploads","/api/cloud/workflow-assets/"+assetId+"/cancel"]);
});

test("cancels a reservation if the returned signed upload URL is not HTTPS",async()=>{
 const calls:string[]=[];
 const request=async<T>(path:string):Promise<T>=>{
  calls.push(path);
  if(path.endsWith("/uploads"))return{...intent,uploadUrl:"http://unsafe"} as T;
  if(path.endsWith("/cancel"))return{assetId,cleanupPending:true} as T;
  throw new Error("unexpected API call");
 };
 await assert.rejects(uploadNeonWorkflowFile({file,projectId,signal:new AbortController().signal,request,
  putObject:async()=>{throw new Error("must not upload");}}),error=>(error as {code?:string}).code==="WORKFLOW_ASSET_UPLOAD_INTENT_INVALID");
 assert.deepEqual(calls,["/api/cloud/workflow-assets/uploads","/api/cloud/workflow-assets/"+assetId+"/cancel"]);
});

test("cancels a reservation if the user aborts after reservation and before object transfer",async()=>{
 const controller=new AbortController(),calls:string[]=[];
 const request=async<T>(path:string):Promise<T>=>{
  calls.push(path);
  if(path.endsWith("/uploads")){controller.abort();return intent as T;}
  if(path.endsWith("/cancel"))return{assetId,cleanupPending:true} as T;
  throw new Error("unexpected API call");
 };
 await assert.rejects(uploadNeonWorkflowFile({file,projectId,signal:controller.signal,request,
  putObject:async()=>{throw new Error("must not upload");}}),error=>(error as Error).name==="AbortError");
 assert.deepEqual(calls,["/api/cloud/workflow-assets/uploads","/api/cloud/workflow-assets/"+assetId+"/cancel"]);
});

test("cancels a reservation when signed metadata headers do not bind the requested tenant and file",async()=>{
 const calls:string[]=[];
 const request=async<T>(path:string):Promise<T>=>{
  calls.push(path);
  if(path.endsWith("/uploads"))return{...intent,headers:{...intent.headers,"authorization":"Bearer unexpected"}} as T;
  if(path.endsWith("/cancel"))return{assetId,cleanupPending:true} as T;
  throw new Error("unexpected API call");
 };
 await assert.rejects(uploadNeonWorkflowFile({file,projectId,signal:new AbortController().signal,request,
  putObject:async()=>{throw new Error("must not upload");}}),error=>(error as {code?:string}).code==="WORKFLOW_ASSET_UPLOAD_INTENT_INVALID");
 assert.deepEqual(calls,["/api/cloud/workflow-assets/uploads","/api/cloud/workflow-assets/"+assetId+"/cancel"]);
});

test("uses the exact signed PUT headers without forwarding browser credentials",async()=>{
 let instance:FakeUploadXhr|undefined;
 class FakeUploadXhr{
  upload:{onprogress:((event:ProgressEvent)=>void)|null}={onprogress:null};
  onload:(()=>void)|null=null;onerror:(()=>void)|null=null;onabort:(()=>void)|null=null;
  status=204;withCredentials=true;method="";url="";body:unknown=null;
  headers:Record<string,string>={};
  constructor(){instance=this;}
  open(method:string,url:string){this.method=method;this.url=url;}
  setRequestHeader(name:string,value:string){this.headers[name]=value;}
  send(body:unknown){this.body=body;this.upload.onprogress?.({lengthComputable:true,loaded:file.size,total:file.size} as ProgressEvent);this.onload?.();}
  abort(){this.onabort?.();}
 }
 const previous=globalThis.XMLHttpRequest;
 globalThis.XMLHttpRequest=FakeUploadXhr as unknown as typeof XMLHttpRequest;
 const progress:number[]=[];
 try{
  await putSignedNeonObject(intent.uploadUrl,{...intent.headers,"x-amz-meta-asset-id":assetId},file,new AbortController().signal,
   (uploaded,total)=>progress.push(Math.round(uploaded/total*100)));
 }finally{globalThis.XMLHttpRequest=previous;}
 assert.ok(instance);
 assert.equal(instance.method,"PUT");assert.equal(instance.url,intent.uploadUrl);
 assert.equal(instance.withCredentials,false);assert.equal(instance.body,file);
 assert.deepEqual(instance.headers,{...intent.headers,"x-amz-meta-asset-id":assetId});
 assert.deepEqual(progress,[100]);
});


test("validates the exact Neon branch host, tenant-bound object path and SigV4 upload contract",()=>{
 const now=Date.now();
 const expiry=validateNeonSignedUploadUrl(intent.uploadUrl,intent.headers,{projectId,assetId,now,expiresAt:intent.expiresAt});
 assert.ok(expiry>now);
});

test("rejects signed upload URLs outside Neon storage or with malformed SigV4 query fields",()=>{
 const now=Date.now();
 for(const url of [
  makeSignedUploadUrl({host:"attacker.example"}),
  makeSignedUploadUrl({signed:"content-type;host"}),
  makeSignedUploadUrl({duplicateDate:true}),
  makeSignedUploadUrl({pathAssetId:"423e4567-e89b-42d3-a456-426614174000"})
 ]){
  assert.throws(()=>validateNeonSignedUploadUrl(url,intent.headers,{projectId,assetId,now}),error=>(error as {code?:string}).code==="WORKFLOW_ASSET_UPLOAD_INTENT_INVALID");
 }
});

test("rejects expired or excessively long signed capabilities and stale reservation expiry",()=>{
 const now=Date.now();
 assert.throws(()=>validateNeonSignedUploadUrl(makeSignedUploadUrl({issuedAt:now-10*60*1000}),intent.headers,{projectId,assetId,now}),
  error=>(error as {code?:string}).code==="WORKFLOW_ASSET_UPLOAD_INTENT_INVALID");
 assert.throws(()=>validateNeonSignedUploadUrl(makeSignedUploadUrl({expires:901}),intent.headers,{projectId,assetId,now}),
  error=>(error as {code?:string}).code==="WORKFLOW_ASSET_UPLOAD_INTENT_INVALID");
 assert.throws(()=>validateNeonSignedUploadUrl(intent.uploadUrl,intent.headers,{projectId,assetId,now,expiresAt:new Date(now-1000).toISOString()}),
  error=>(error as {code?:string}).code==="WORKFLOW_ASSET_UPLOAD_INTENT_INVALID");
});


test("validates short-lived private Neon download URLs against project and asset identity",()=>{
 const now=Date.now();
 const expiresAt=validateNeonSignedDownloadUrl(makeSignedDownloadUrl(),{projectId,assetId,now,expectedExpiresInSeconds:300});
 assert.ok(expiresAt>now);
});

test("rejects external, cross-project, cross-asset, duplicate and expired private download URLs",()=>{
 const now=Date.now();
 for(const url of [
  makeSignedDownloadUrl({host:"files.attacker.example"}),
  makeSignedDownloadUrl({pathProjectId:"423e4567-e89b-42d3-a456-426614174000"}),
  makeSignedDownloadUrl({pathAssetId:"423e4567-e89b-42d3-a456-426614174000"}),
  makeSignedDownloadUrl({signed:"content-type;host"}),
  makeSignedDownloadUrl({duplicateSignature:true}),
  makeSignedDownloadUrl({issuedAt:now-60*60*1000})
 ]){
  assert.throws(()=>validateNeonSignedDownloadUrl(url,{projectId,assetId,now}),
   error=>(error as {code?:string}).code==="WORKFLOW_ASSET_DOWNLOAD_INTENT_INVALID");
 }
});

test("requests a tenant-authorized private download capability and validates its metadata",async()=>{
 const calls:Array<{path:string;init?:RequestInit}>=[];
 const request=async<T>(path:string,init?:RequestInit):Promise<T>=>{
  calls.push({path,init});
  return {assetId,downloadUrl:makeSignedDownloadUrl(),expiresInSeconds:300,mediaType:"video/mp4",byteSize:4096} as T;
 };
 const result=await getNeonWorkflowAssetDownload({projectId,assetId,request});
 assert.equal(result.assetId,assetId);
 assert.equal(result.mediaType,"video/mp4");
 assert.equal(result.byteSize,4096);
 assert.equal(calls[0].path,"/api/cloud/workflow-assets/"+assetId+"/download-url");
 assert.equal(calls[0].init?.method,"POST");
 assert.deepEqual(JSON.parse(String(calls[0].init?.body)),{projectId});
});

test("rejects a download capability that targets an untrusted host before returning it",async()=>{
 await assert.rejects(getNeonWorkflowAssetDownload({
  projectId,assetId,
  request:async<T>()=>({assetId,downloadUrl:makeSignedDownloadUrl({host:"attacker.example"}),expiresInSeconds:300,mediaType:"video/mp4",byteSize:4096} as T)
 }),error=>(error as {code?:string}).code==="WORKFLOW_ASSET_DOWNLOAD_INTENT_INVALID");
});
