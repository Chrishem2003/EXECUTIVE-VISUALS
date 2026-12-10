import {createHash} from "node:crypto";

const fail=(message,code)=>Object.assign(new Error(message),{code});
function mediaTypeFromBytes(bytes){
 if(bytes.length>=8&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return "image/png";
 if(bytes.length>=3&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return "image/jpeg";
 return null;
}
export function createNeonVeoReferenceImageResolver({
 assets,fetchImpl=globalThis.fetch,storageHost,maxBytes=10*1024*1024,timeoutMs=10000
}={}){
 if(!assets||typeof assets.get!=="function"||typeof assets.createSignedUrl!=="function"||typeof fetchImpl!=="function"||
  typeof storageHost!=="string"||!storageHost.trim()||!Number.isSafeInteger(maxBytes)||maxBytes<1024||maxBytes>20*1024*1024||
  !Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>30000)
  throw fail("Neon Veo reference resolution requires private asset metadata, signed reads and bounded storage access.","VIDEO_REFERENCE_IMAGE_RESOLVER_REQUIRED");
 return async function resolveReferenceImageDataUrl({assetId,ownerId,projectId}={}){
  if(typeof ownerId!=="string"||!ownerId||typeof projectId!=="string"||!projectId||typeof assetId!=="string"||!assetId)
   throw fail("Veo reference image resolution requires exact owner, project and asset identities.","VIDEO_REFERENCE_IMAGE_SCOPE_REQUIRED");
  const asset=await assets.get({ownerId,projectId,assetId});
  if(!asset||asset.ownerId!==ownerId||asset.projectId!==projectId||!["image/png","image/jpeg"].includes(asset.mediaType)||
    !Number.isSafeInteger(asset.size)||asset.size<1||asset.size>maxBytes||!/^[a-f0-9]{64}$/i.test(String(asset.sha256||"")))
   throw fail("Veo reference asset is missing, out of scope, unsupported or oversized.","VIDEO_REFERENCE_IMAGE_INVALID");
  const signed=await assets.createSignedUrl({ownerId,projectId,assetId,expiresIn:60});
  if(!signed?.asset||signed.asset.id!==assetId||signed.asset.ownerId!==ownerId||signed.asset.projectId!==projectId||
    signed.asset.mediaType!==asset.mediaType||signed.asset.size!==asset.size||signed.asset.sha256!==asset.sha256)
   throw fail("Veo signed reference asset does not match its owner-scoped metadata receipt.","VIDEO_REFERENCE_IMAGE_INVALID");
  let url;
  try{url=new URL(signed.url);}catch{throw fail("Veo private reference signed URL is invalid.","VIDEO_REFERENCE_IMAGE_INVALID");}
  if(url.protocol!=="https:"||url.hostname!==storageHost||url.port||url.username||url.password||url.hash)
   throw fail("Veo private reference signed URL is outside the configured Neon storage host.","VIDEO_REFERENCE_IMAGE_INVALID");
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   let response;
   try{response=await fetchImpl(url.toString(),{method:"GET",redirect:"error",signal:controller.signal});}
   catch(error){if(error?.name==="AbortError")throw fail("Veo private reference download timed out.","VIDEO_REFERENCE_IMAGE_READ_FAILED");throw fail("Veo private reference download failed.","VIDEO_REFERENCE_IMAGE_READ_FAILED");}
   if(!response.ok)throw fail("Veo private reference storage read was rejected.","VIDEO_REFERENCE_IMAGE_READ_FAILED");
   const contentLength=Number(response.headers?.get?.("content-length"));
   if(Number.isFinite(contentLength)&&contentLength>0&&contentLength!==asset.size)
    throw fail("Veo private reference content length does not match its metadata receipt.","VIDEO_REFERENCE_IMAGE_INTEGRITY_FAILED");
   const chunks=[];let totalBytes=0;
   if(!response.body)throw fail("Veo private reference response has no readable body.","VIDEO_REFERENCE_IMAGE_READ_FAILED");
   for await(const chunk of response.body){
    const part=Buffer.from(chunk);totalBytes+=part.length;
    if(totalBytes>maxBytes||totalBytes>asset.size){
     controller.abort();
     throw fail("Veo private reference exceeded its declared storage size.","VIDEO_REFERENCE_IMAGE_INTEGRITY_FAILED");
    }
    chunks.push(part);
   }
   const bytes=Buffer.concat(chunks,totalBytes);
   if(bytes.length!==asset.size||bytes.length>maxBytes||createHash("sha256").update(bytes).digest("hex")!==asset.sha256||
    mediaTypeFromBytes(bytes)!==asset.mediaType)
    throw fail("Veo private reference bytes do not match the stored media type, size and SHA-256 receipt.","VIDEO_REFERENCE_IMAGE_INTEGRITY_FAILED");
   return "data:"+asset.mediaType+";base64,"+bytes.toString("base64");
  }finally{clearTimeout(timer);}
 };
}


/**
 * Bind the shared verifier to the canonical Neon workflow asset repository
 * and object-storage signer. The repository lookup is owner+project scoped;
 * only its verified object path is ever signed.
 */
export function createNeonWorkflowVeoReferenceImageResolver({
 assets,storage,storageEndpoint,fetchImpl=globalThis.fetch,
 maxBytes=10*1024*1024,timeoutMs=10000
}={}){
 if(!assets||typeof assets.get!=="function"||!storage||typeof storage.createSignedUrl!=="function")
  throw fail("Neon workflow Veo references require the durable workflow asset repository and private object storage signer.","VIDEO_REFERENCE_IMAGE_RESOLVER_REQUIRED");
 let endpoint;
 try{endpoint=new URL(storageEndpoint);}catch{throw fail("Neon workflow Veo references require the configured Neon storage endpoint.","VIDEO_REFERENCE_IMAGE_RESOLVER_REQUIRED");}
 if(endpoint.protocol!=="https:"||endpoint.username||endpoint.password||endpoint.port||endpoint.search||endpoint.hash||endpoint.pathname!=="/")
  throw fail("Neon workflow Veo reference storage endpoint is invalid.","VIDEO_REFERENCE_IMAGE_RESOLVER_REQUIRED");
 const getScopedAsset=async({ownerId,projectId,assetId}={})=>{
  const asset=await assets.get({ownerId,projectId,assetId});
  if(!asset)return null;
  if(asset.id!==assetId||asset.ownerId!==ownerId||asset.projectId!==projectId||
    typeof asset.objectPath!=="string"||!asset.objectPath.startsWith(ownerId+"/"+projectId+"/"+assetId+"/")||
    asset.objectPath.includes("\\\\")||asset.objectPath.split("/").some(part=>!part||part==="."||part===".."))
   throw fail("Neon workflow reference asset path is outside its exact owner/project/asset scope.","VIDEO_REFERENCE_IMAGE_INVALID");
  return Object.freeze({id:asset.id,ownerId:asset.ownerId,projectId:asset.projectId,
   mediaType:asset.mediaType,size:Number(asset.byteSize),sha256:asset.sha256,objectPath:asset.objectPath});
 };
 const privateAssets={
  get:getScopedAsset,
  async createSignedUrl({ownerId,projectId,assetId,expiresIn}={}){
   const asset=await getScopedAsset({ownerId,projectId,assetId});
   if(!asset)throw fail("Neon workflow reference asset is unavailable.","VIDEO_REFERENCE_IMAGE_INVALID");
   const url=await storage.createSignedUrl(asset.objectPath,expiresIn);
   return {asset,url};
  }
 };
 return createNeonVeoReferenceImageResolver({assets:privateAssets,fetchImpl,storageHost:endpoint.hostname,maxBytes,timeoutMs});
}
