import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createHash} from "node:crypto";
import {createNeonWorkflowAssetMediaIO} from "../neon-workflow-asset-media-io.mjs";

const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const sourceAssetId="323e4567-e89b-42d3-a456-426614174000";
const jobId="423e4567-e89b-42d3-a456-426614174000";
const leaseToken="523e4567-e89b-42d3-a456-426614174000";
const derivativeId="623e4567-e89b-42d3-a456-426614174000";
const objectPath=ownerId+"/"+projectId+"/"+derivativeId+"/attempt-723e4567-e89b-42d3-a456-426614174000.mp4";
const bytes=Buffer.from("deterministic ffmpeg output");
const sha256=createHash("sha256").update(bytes).digest("hex");
const sourceBytes=Buffer.from("source video payload");
const sourceSha=createHash("sha256").update(sourceBytes).digest("hex");
function fixture({remove=true,uploadError=null,verifyError=null,lease=true}={}){
 const calls=[];
 const repository={
  async getAsset(input){calls.push(["get",input]);return{id:sourceAssetId,ownerId,projectId,objectPath:ownerId+"/"+projectId+"/"+sourceAssetId+"/source.mp4",mediaType:"video/mp4",byteSize:sourceBytes.length,sha256:sourceSha,originalName:"source.mp4",state:"ready",derivativeOf:null,metadata:{}};},
  async reservePublication(input){calls.push(["reserve",input]);return{assetId:derivativeId,objectPath,state:"reserved"};},
  async finalizePublication(input){calls.push(["finalize",input]);return{id:derivativeId,ownerId,projectId,objectPath,mediaType:"video/mp4",byteSize:bytes.length,sha256,originalName:"proxy.mp4",metadata:{},state:"ready",derivativeOf:sourceAssetId};},
  async enqueueObjectCleanup(input){calls.push(["enqueue-cleanup",input]);return true;}
 };
 const storage={
  bucket:"private-media",
  async verifyObject(path,options){calls.push(["verify",path,options]);if(verifyError)throw verifyError;return{verified:true};},
  async createSignedUrl(path,ttl){calls.push(["sign",path,ttl]);return"https://private-storage.example/"+path;},
  async uploadFile(path,filePath,mediaType){calls.push(["upload",path,filePath,mediaType]);if(uploadError)throw uploadError;return{bucket:"private-media",path,size:bytes.length,sha256,contentType:mediaType};},
  async remove(path){calls.push(["remove",path]);if(!remove)throw new Error("storage remove failed");return true;}
 };
 return{calls,repository,storage,io:createNeonWorkflowAssetMediaIO({repository,storage,tempRoot:tmpdir(),fetchImpl:async()=>new Response(sourceBytes,{status:200,headers:{"content-length":String(sourceBytes.length),"content-type":"video/mp4"}})})};
}

test("materializes a project-scoped private Neon source after storage verification",async()=>{
 const f=fixture();
 const materialized=await f.io.materialize({ownerId,projectId,assetId:sourceAssetId});
 assert.equal(materialized.asset.id,sourceAssetId);
 assert.equal(materialized.asset.name,"source.mp4");
 assert.equal(materialized.asset.sha256,sourceSha);
 assert.deepEqual(await readFile(materialized.path),sourceBytes);
 assert.ok(f.calls.some(x=>x[0]==="verify"&&x[1].endsWith("/source.mp4")));
 assert.ok(f.calls.some(x=>x[0]==="sign"&&x[1].endsWith("/source.mp4")));
 await materialized.cleanup();
});

test("publishes derivatives with lease fencing, content verification and atomic asset registration",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"neon-media-publish-"));
 try{
  const path=join(dir,"proxy.mp4");await writeFile(path,bytes);
  const f=fixture();
  const result=await f.io.publish({ownerId,projectId,filename:"proxy.mp4",mediaType:"video/mp4",path,
   derivativeOf:sourceAssetId,metadata:{operation:"media.proxy"},publicationKey:"job:proxy:v1",
   assertLease:async()=>true,signal:new AbortController().signal,leaseContext:{jobId,workerId:"media-worker",leaseToken}});
  assert.equal(result.id,derivativeId);
  assert.equal(result.derivativeOf,sourceAssetId);
  assert.equal(result.objectPath,undefined);
  assert.ok(f.calls.some(x=>x[0]==="reserve"&&x[1].publicationKey==="job:proxy:v1"));
  assert.ok(f.calls.some(x=>x[0]==="upload"&&x[1]===objectPath));
  assert.ok(f.calls.some(x=>x[0]==="finalize"&&x[1].leaseToken===leaseToken));
 }finally{await rm(dir,{recursive:true,force:true});}
});

test("refuses to publish when the worker lease is no longer valid",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"neon-media-fence-"));
 try{
  const path=join(dir,"proxy.mp4");await writeFile(path,bytes);
  const f=fixture();
  await assert.rejects(f.io.publish({ownerId,projectId,filename:"proxy.mp4",mediaType:"video/mp4",path,
   derivativeOf:sourceAssetId,metadata:{},publicationKey:"job:proxy:v1",assertLease:async()=>false,
   signal:new AbortController().signal,leaseContext:{jobId,workerId:"media-worker",leaseToken}}),error=>error.code==="CLOUD_MEDIA_PUBLICATION_LEASE_LOST");
  assert.equal(f.calls.some(x=>x[0]==="upload"),false);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test("queues orphan derivative cleanup when a partial storage upload cannot be removed",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"neon-media-orphan-"));
 try{
  const path=join(dir,"proxy.mp4");await writeFile(path,bytes);
  const f=fixture({uploadError:new Error("put failed"),remove:false});
  await assert.rejects(f.io.publish({ownerId,projectId,filename:"proxy.mp4",mediaType:"video/mp4",path,
   derivativeOf:sourceAssetId,metadata:{},publicationKey:"job:proxy:v1",assertLease:async()=>true,
   signal:new AbortController().signal,leaseContext:{jobId,workerId:"media-worker",leaseToken}}),/put failed/);
  assert.ok(f.calls.some(x=>x[0]==="enqueue-cleanup"&&x[1].objectPath===objectPath));
 }finally{await rm(dir,{recursive:true,force:true});}
});
