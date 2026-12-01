import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {runNeonObjectStorageAcceptance} from "../../scripts/verify-neon-object-storage-roundtrip.mjs";

function fixture({publicStatus=403,signedStatus=200,deleteStatus=404}={}){
 const calls=[],objects=new Map();
 const storage={
  bucket:"executive-visuals-media",endpoint:"https://storage.example",
  async checkReadiness(){calls.push("readiness");return{ready:true,storage:"private"};},
  async upload(path,bytes,contentType){calls.push("upload");objects.set(path,{bytes:Buffer.from(bytes),contentType});return{path};},
  async verifyObject(path,{expectedSize,expectedSha256,contentType}){calls.push("verify");const row=objects.get(path);return{size:row.bytes.length,sha256:createHash("sha256").update(row.bytes).digest("hex"),contentType:row.contentType};},
  async createSignedUrl(path){calls.push("sign");return "https://storage.example/"+encodeURIComponent("executive-visuals-media")+"/"+path.split("/").map(encodeURIComponent).join("/")+
 "?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=testkey%2F20261202%2Fus-east-2%2Fs3%2Faws4_request&X-Amz-Date=20261202T120000Z&X-Amz-Expires=300&X-Amz-SignedHeaders=host&X-Amz-Signature="+"a".repeat(64);},
  async remove(path){calls.push("remove");objects.delete(path);return true;}
 };
 const fetchImpl=async(url)=>{
  calls.push(url.includes("X-Amz-Signature=")?(objects.size?"signed-read":"deleted-read"):"unsigned-read");
  if(!url.includes("X-Amz-Signature="))return new Response(null,{status:publicStatus});
  if(objects.size)return new Response(objects.values().next().value.bytes,{status:signedStatus,headers:{"content-type":"text/plain"}});
  return new Response(null,{status:deleteStatus});
 };
 return{storage,fetchImpl,calls,objects};
}

test("performs a real adapter-level private write, read-back, signed read and deletion acceptance",async()=>{
 const f=fixture();
 const result=await runNeonObjectStorageAcceptance({storage:f.storage,fetchImpl:f.fetchImpl});
 assert.equal(result.provider,"neon-object-storage");
 assert.equal(result.privateReadConfirmed,true);
 assert.equal(result.signedReadVerified,true);
 assert.equal(result.deleteVerified,true);
 assert.equal(f.objects.size,0);
 assert.deepEqual(f.calls,["readiness","upload","verify","sign","unsigned-read","signed-read","remove","deleted-read"]);
});

test("fails closed when an unsigned object URL is publicly readable and removes the test object",async()=>{
 const f=fixture({publicStatus:200});
 await assert.rejects(()=>runNeonObjectStorageAcceptance({storage:f.storage,fetchImpl:f.fetchImpl}),
  error=>error.code==="NEON_STORAGE_PUBLIC_READ_EXPOSED");
 assert.equal(f.objects.size,0);
 assert.equal(f.calls.at(-1),"remove");
});

test("does not treat an unsigned storage server error as proof of privacy",async()=>{
 const f=fixture({publicStatus:500});
 await assert.rejects(()=>runNeonObjectStorageAcceptance({storage:f.storage,fetchImpl:f.fetchImpl}),
  error=>error.code==="NEON_STORAGE_PUBLIC_READ_UNVERIFIED");
 assert.equal(f.objects.size,0);
});

test("rejects altered signed-download bytes and always removes the temporary object",async()=>{
 const f=fixture({signedStatus:200});
 const original=f.fetchImpl;
 f.fetchImpl=async(url)=>url.includes("X-Amz-Signature=")&&f.objects.size
  ?new Response(Buffer.from("altered"),{status:200,headers:{"content-type":"text/plain"}})
  :original(url);
 await assert.rejects(()=>runNeonObjectStorageAcceptance({storage:f.storage,fetchImpl:f.fetchImpl}),
  error=>error.code==="NEON_STORAGE_ACCEPTANCE_INTEGRITY_FAILED");
 assert.equal(f.objects.size,0);
 assert.equal(f.calls.at(-1),"remove");
});

test("rejects a storage object that remains accessible after deletion",async()=>{
 const f=fixture({deleteStatus:200});
 const original=f.fetchImpl;
 f.fetchImpl=async(url)=>url.includes("X-Amz-Signature=")&&!f.objects.size
  ?new Response("still-present",{status:200,headers:{"content-type":"text/plain"}})
  :original(url);
 await assert.rejects(()=>runNeonObjectStorageAcceptance({storage:f.storage,fetchImpl:f.fetchImpl}),
  error=>error.code==="NEON_STORAGE_DELETE_NOT_CONFIRMED");
 assert.equal(f.objects.size,0);
});

test("rejects a signed URL that escapes the configured storage origin and still cleans up",async()=>{
 const f=fixture();const original=f.storage.createSignedUrl;
 f.storage.createSignedUrl=async(path,ttl)=> (await original(path,ttl)).replace("storage.example","attacker.example");
 await assert.rejects(()=>runNeonObjectStorageAcceptance({storage:f.storage,fetchImpl:f.fetchImpl}),
  error=>error.code==="NEON_STORAGE_SIGNED_URL_UNSAFE");
 assert.equal(f.objects.size,0);
 assert.equal(f.calls.at(-1),"remove");
});

test("attempts cleanup when upload times out after the object was committed",async()=>{
 const f=fixture();const original=f.storage.upload;
 f.storage.upload=async(path,bytes,type)=>{await original(path,bytes,type);throw Object.assign(new Error("connection lost after commit"),{code:"NETWORK_RESET"});};
 await assert.rejects(()=>runNeonObjectStorageAcceptance({storage:f.storage,fetchImpl:f.fetchImpl}),/connection lost after commit/);
 assert.equal(f.objects.size,0);
 assert.equal(f.calls.at(-1),"remove");
});

test("surfaces cleanup failure instead of silently reporting only the original acceptance error",async()=>{
 const f=fixture();f.storage.upload=async()=>{throw new Error("upload outcome unknown");};
 f.storage.remove=async()=>{throw Object.assign(new Error("delete unavailable"),{code:"NEON_STORAGE_HTTP_503"});};
 await assert.rejects(()=>runNeonObjectStorageAcceptance({storage:f.storage,fetchImpl:f.fetchImpl}),
  error=>error instanceof AggregateError&&error.errors.some(x=>x.message==="upload outcome unknown")&&error.errors.some(x=>x.code==="NEON_STORAGE_HTTP_503"));
});
