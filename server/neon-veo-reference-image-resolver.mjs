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
  const asset=await assets.get({ownerId,assetId});
  if(!asset||asset.ownerId!==ownerId||asset.projectId!==projectId||!["image/png","image/jpeg"].includes(asset.mediaType)||
    !Number.isSafeInteger(asset.size)||asset.size<1||asset.size>maxBytes||!/^[a-f0-9]{64}$/i.test(String(asset.sha256||"")))
   throw fail("Veo reference asset is missing, out of scope, unsupported or oversized.","VIDEO_REFERENCE_IMAGE_INVALID");
  const signed=await assets.createSignedUrl({ownerId,assetId,expiresIn:60});
  if(!signed?.asset||signed.asset.id!==assetId||signed.asset.ownerId!==ownerId||signed.asset.projectId!==projectId||
    signed.asset.mediaType!==asset.mediaType||signed.asset.size!==asset.size||signed.asset.sha256!==asset.sha256)
   throw fail("Veo signed reference asset does not match its owner-scoped metadata receipt.","VIDEO_REFERENCE_IMAGE_INVALID");
  let url;
  try{url=new URL(signed.url);}catch{throw fail("Veo private reference signed URL is invalid.","VIDEO_REFERENCE_IMAGE_INVALID");}
  if(url.protocol!=="https:"||url.hostname!==storageHost||url.username||url.password||url.hash)
   throw fail("Veo private reference signed URL is outside the configured Neon storage host.","VIDEO_REFERENCE_IMAGE_INVALID");
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   let response;
   try{response=await fetchImpl(url.toString(),{method:"GET",redirect:"error",signal:controller.signal});}
   catch(error){if(error?.name==="AbortError")throw fail("Veo private reference download timed out.","VIDEO_REFERENCE_IMAGE_READ_FAILED");throw fail("Veo private reference download failed.","VIDEO_REFERENCE_IMAGE_READ_FAILED");}
   if(!response.ok)throw fail("Veo private reference storage read was rejected.","VIDEO_REFERENCE_IMAGE_READ_FAILED");
   const bytes=Buffer.from(await response.arrayBuffer());
   if(bytes.length!==asset.size||bytes.length>maxBytes||createHash("sha256").update(bytes).digest("hex")!==asset.sha256||
    mediaTypeFromBytes(bytes)!==asset.mediaType)
    throw fail("Veo private reference bytes do not match the stored media type, size and SHA-256 receipt.","VIDEO_REFERENCE_IMAGE_INTEGRITY_FAILED");
   return "data:"+asset.mediaType+";base64,"+bytes.toString("base64");
  }finally{clearTimeout(timer);}
 };
}
