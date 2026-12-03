import test from "node:test";
import assert from "node:assert/strict";
import {putSignedNeonObject,uploadNeonWorkflowFile} from "./neon-workflow-asset-client.ts";

const projectId="223e4567-e89b-42d3-a456-426614174000";
const assetId="323e4567-e89b-42d3-a456-426614174000";
const file=new File(["private asset bytes"],"clip.txt",{type:"text/plain"});
const intent={assetId,method:"PUT" as const,uploadUrl:"https://private-storage.example/upload",headers:{"content-type":"text/plain","if-none-match":"*","x-amz-meta-owner-id":"123e4567-e89b-42d3-a456-426614174000","x-amz-meta-project-id":projectId,"x-amz-meta-asset-id":assetId,"x-amz-meta-expected-size":String(file.size)}};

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

test("cancels a reservation if the server does not sign a PUT upload",async()=>{
 const calls:string[]=[];
 const request=async<T>(path:string):Promise<T>=>{
  calls.push(path);
  if(path.endsWith("/uploads"))return{...intent,method:"POST"} as T;
  if(path.endsWith("/cancel"))return{assetId,cleanupPending:true} as T;
  throw new Error("unexpected API call");
 };
 await assert.rejects(uploadNeonWorkflowFile({file,projectId,signal:new AbortController().signal,request,
  putObject:async()=>{throw new Error("must not upload");}}),error=>(error as {code?:string}).code==="WORKFLOW_ASSET_UPLOAD_INTENT_INVALID");
 assert.deepEqual(calls,["/api/cloud/workflow-assets/uploads","/api/cloud/workflow-assets/"+assetId+"/cancel"]);
});
