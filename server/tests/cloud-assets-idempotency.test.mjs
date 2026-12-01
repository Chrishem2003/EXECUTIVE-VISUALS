import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createCloudAssetRepository } from "../cloud-assets.mjs";

const ownerId="123e4567-e89b-42d3-a456-426614174000";
const projectId="223e4567-e89b-42d3-a456-426614174000";
const bytes=new Uint8Array([1,2,3,4,5,6]);
function fixture(){
 const records=new Map(),uploads=[],authorizations=[];
 const storage={
  async upload(path,data,contentType){uploads.push({path,bytes:new Uint8Array(data),contentType});return{bucket:"executive-visuals-media",path,size:data.byteLength,contentType};},
  async remove(path){return true;},
  async createSignedUrl(){return"https://private.example/signed";}
 };
 const fetchImpl=async(url,options={})=>{
  const parsed=new URL(url);
  if(parsed.pathname.endsWith("/assets")&&options.method==="POST"){
   const body=JSON.parse(options.body),row={...body,created_at:"2026-12-01T00:00:00.000Z",deleted_at:null};
   records.set(body.id,row);
   return{ok:true,status:201,async text(){return JSON.stringify([row]);}};
  }
  if(parsed.pathname.endsWith("/assets")){
   const id=parsed.searchParams.get("id")?.replace(/^eq\./,"");
   const row=records.get(id);
   return{ok:true,status:200,async text(){return JSON.stringify(row?[row]:[]);}};
  }
  return{ok:true,status:200,async text(){return"[]";}};
 };
 const repo=createCloudAssetRepository({url:"https://example.supabase.co",serviceRoleKey:"private-service-key",storage,authorize:async input=>{authorizations.push(input);return true;},fetchImpl});
 return{repo,records,uploads,authorizations};
}

test("idempotent private asset creation reuses one deterministic asset after worker retry",async()=>{
 const f=fixture(),metadata={provider:"elevenlabs",operation:"dubbing.complete",durationSeconds:4.25};
 const input={ownerId,projectId,originalName:"dub-fr.wav",mediaType:"audio/wav",bytes,idempotencyKey:"elevenlabs:dubbing:output:request-123",metadata};
 const first=await f.repo.createIdempotent(input);
 const second=await f.repo.createIdempotent(input);
 assert.equal(first.id,second.id);
 assert.match(first.id,/^[0-9a-f-]{36}$/i);
 assert.equal(first.replayed,false);
 assert.equal(second.replayed,true);
 assert.equal(f.uploads.length,1);
 assert.equal(f.records.size,1);
 assert.equal(second.sha256,createHash("sha256").update(bytes).digest("hex"));
});

test("idempotent private asset identity rejects changed bytes or provenance without uploading",async()=>{
 const f=fixture(),input={ownerId,projectId,originalName:"dub-fr.wav",mediaType:"audio/wav",bytes,idempotencyKey:"elevenlabs:dubbing:output:request-456",metadata:{provider:"elevenlabs",operation:"dubbing.complete"}};
 await f.repo.createIdempotent(input);
 await assert.rejects(f.repo.createIdempotent({...input,bytes:new Uint8Array([9,8,7,6,5,4])}),error=>error.code==="CLOUD_ASSET_IDEMPOTENCY_CONFLICT");
 await assert.rejects(f.repo.createIdempotent({...input,metadata:{provider:"other",operation:"dubbing.complete"}}),error=>error.code==="CLOUD_ASSET_IDEMPOTENCY_CONFLICT");
 assert.equal(f.uploads.length,1);
});

test("idempotent asset identities are isolated by owner and project",async()=>{
 const f=fixture(),input={ownerId,projectId,originalName:"dub.wav",mediaType:"audio/wav",bytes,idempotencyKey:"same-key",metadata:{provider:"elevenlabs"}};
 const first=await f.repo.createIdempotent(input);
 const otherProject=await f.repo.createIdempotent({...input,projectId:"323e4567-e89b-42d3-a456-426614174000"});
 const otherOwner=await f.repo.createIdempotent({...input,ownerId:"423e4567-e89b-42d3-a456-426614174000"});
 assert.notEqual(first.id,otherProject.id);
 assert.notEqual(first.id,otherOwner.id);
 assert.equal(f.records.size,3);
});
