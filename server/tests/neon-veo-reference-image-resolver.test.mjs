import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createNeonVeoReferenceImageResolver,createNeonWorkflowVeoReferenceImageResolver} from "../neon-veo-reference-image-resolver.mjs";

const ownerId="11111111-1111-4111-8111-111111111111";
const projectId="22222222-2222-4222-8222-222222222222";
const assetId="33333333-3333-4333-8333-333333333333";
const bytes=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,1]);
const sha256=createHash("sha256").update(bytes).digest("hex");
const asset={id:assetId,ownerId,projectId,mediaType:"image/png",size:bytes.length,sha256};

function resolver(overrides={}){
 const calls=[];
 const assets={
  get:async args=>{calls.push({type:"get",args});return {...asset,...overrides.asset};},
  createSignedUrl:async args=>{calls.push({type:"sign",args});return {asset:{...asset,...overrides.signedAsset},url:overrides.url||"https://storage.neon.example/private/reference?signature=valid"};}
 };
 const fetchImpl=async(url,options)=>{calls.push({type:"fetch",url:String(url),options});return overrides.response||new Response(bytes);};
 return {resolve:createNeonVeoReferenceImageResolver({assets,fetchImpl,storageHost:"storage.neon.example"}),calls};
}

test("resolves a private project image only after metadata, signed receipt and SHA-256 verification",async()=>{
 const {resolve,calls}=resolver();
 const dataUrl=await resolve({assetId,ownerId,projectId});
 assert.equal(dataUrl,"data:image/png;base64,"+bytes.toString("base64"));
 assert.deepEqual(calls[0],{type:"get",args:{ownerId,projectId,assetId}});
 assert.deepEqual(calls[1],{type:"sign",args:{ownerId,projectId,assetId,expiresIn:60}});
 assert.equal(calls[2].options.redirect,"error");
});

test("rejects an asset owned by another user or project",async()=>{
 const otherOwner=resolver({asset:{ownerId:"99999999-9999-4999-8999-999999999999"}});
 await assert.rejects(()=>otherOwner.resolve({assetId,ownerId,projectId}),{code:"VIDEO_REFERENCE_IMAGE_INVALID"});
 const otherProject=resolver({asset:{projectId:"99999999-9999-4999-8999-999999999999"}});
 await assert.rejects(()=>otherProject.resolve({assetId,ownerId,projectId}),{code:"VIDEO_REFERENCE_IMAGE_INVALID"});
});

test("rejects signed URL host substitution and mismatched signed metadata",async()=>{
 const wrongHost=resolver({url:"https://attacker.invalid/reference"});
 await assert.rejects(()=>wrongHost.resolve({assetId,ownerId,projectId}),{code:"VIDEO_REFERENCE_IMAGE_INVALID"});
 const wrongReceipt=resolver({signedAsset:{sha256:"f".repeat(64)}});
 await assert.rejects(()=>wrongReceipt.resolve({assetId,ownerId,projectId}),{code:"VIDEO_REFERENCE_IMAGE_INVALID"});
});

test("rejects corrupted, wrong-sized and unsupported reference bytes",async()=>{
 const corrupt=resolver({response:new Response(Buffer.from("not an image"))});
 await assert.rejects(()=>corrupt.resolve({assetId,ownerId,projectId}),{code:"VIDEO_REFERENCE_IMAGE_INTEGRITY_FAILED"});
 const wrongSize=resolver({response:new Response(Buffer.from([137,80,78,71,13,10,26,10]))});
 await assert.rejects(()=>wrongSize.resolve({assetId,ownerId,projectId}),{code:"VIDEO_REFERENCE_IMAGE_INTEGRITY_FAILED"});
});

test("requires exact owner, project and asset scope and bounded resolver configuration",async()=>{
 const {resolve}=resolver();
 await assert.rejects(()=>resolve({assetId,ownerId}),{code:"VIDEO_REFERENCE_IMAGE_SCOPE_REQUIRED"});
 assert.throws(()=>createNeonVeoReferenceImageResolver({assets:{},storageHost:"storage.neon.example"}),{code:"VIDEO_REFERENCE_IMAGE_RESOLVER_REQUIRED"});
});


test("composes workflow asset metadata and Neon private signed reads into the same byte-integrity verifier",async()=>{
 const workflowAsset={id:assetId,ownerId,projectId,mediaType:"image/png",byteSize:bytes.length,sha256,
  objectPath:ownerId+"/"+projectId+"/"+assetId+"/reference.png"};
 const lookups=[],signed=[];
 const assets={get:async args=>{lookups.push(args);return workflowAsset;}};
 const storage={createSignedUrl:async(path,expiresIn)=>{signed.push({path,expiresIn});return "https://storage.neon.example/private/reference?signature=valid";}};
 const resolve=createNeonWorkflowVeoReferenceImageResolver({
  assets,storage,storageEndpoint:"https://storage.neon.example/",fetchImpl:async(url,options)=>{
   assert.equal(options.redirect,"error");return new Response(bytes);
  }
 });
 const result=await resolve({assetId,ownerId,projectId});
 assert.equal(result,"data:image/png;base64,"+bytes.toString("base64"));
 assert.deepEqual(lookups,[{ownerId,projectId,assetId},{ownerId,projectId,assetId}]);
 assert.deepEqual(signed,[{path:workflowAsset.objectPath,expiresIn:60}]);
});

test("workflow Veo reference signing refuses an object path outside owner/project/asset scope",async()=>{
 const workflowAsset={id:assetId,ownerId,projectId,mediaType:"image/png",byteSize:bytes.length,sha256,
  objectPath:ownerId+"/"+projectId+"/different-asset/reference.png"};
 let signed=0;
 const resolve=createNeonWorkflowVeoReferenceImageResolver({
  assets:{get:async()=>workflowAsset},
  storage:{createSignedUrl:async()=>{signed++;return "https://storage.neon.example/reference";}},
  storageEndpoint:"https://storage.neon.example/",fetchImpl:async()=>new Response(bytes)
 });
 await assert.rejects(()=>resolve({assetId,ownerId,projectId}),{code:"VIDEO_REFERENCE_IMAGE_INVALID"});
 assert.equal(signed,0);
});

test("workflow Veo resolver requires the canonical private storage endpoint and signer",()=>{
 assert.throws(()=>createNeonWorkflowVeoReferenceImageResolver({assets:{get:async()=>null},
  storage:{createSignedUrl:async()=>""},storageEndpoint:"http://storage.neon.example/"}),
  {code:"VIDEO_REFERENCE_IMAGE_RESOLVER_REQUIRED"});
});
