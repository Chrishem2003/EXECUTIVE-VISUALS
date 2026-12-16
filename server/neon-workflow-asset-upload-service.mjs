import { randomUUID } from "node:crypto";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
const MIME_TYPES=new Set([
 "image/jpeg","image/png","image/webp","image/gif","video/mp4","video/webm","video/quicktime","video/x-matroska",
 "audio/mpeg","audio/wav","audio/x-wav","audio/mp4","audio/ogg","audio/flac","application/pdf","text/plain","text/vtt","application/json"
]);
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
function fail(code,message){throw Object.assign(new Error(message),{code});}
function requiredId(value,label){if(!UUID.test(String(value||"")))fail("WORKFLOW_ASSET_ID_INVALID",label+" must be a UUID.");return value;}
function safeName(value){
 if(typeof value!=="string"||!value.trim()||value.length>240)fail("WORKFLOW_ASSET_NAME_INVALID","Original filename must be between 1 and 240 characters.");
 const base=value.trim().normalize("NFKC").replace(/[\\/\\\\]/g,"_").replace(/[^A-Za-z0-9._-]/g,"_").replace(/^[.]+/,"").slice(0,180);
 if(!base||base==="."||base==="..")fail("WORKFLOW_ASSET_NAME_INVALID","Original filename is not a safe object-name segment.");
 return base;
}
function safeMetadata(value){
 if(value===undefined)return {};
 if(!object(value)||Buffer.byteLength(JSON.stringify(value),"utf8")>8192)fail("WORKFLOW_ASSET_METADATA_INVALID","Asset metadata must be a JSON object no larger than 8 KiB.");
 return value;
}
export function createNeonWorkflowAssetUploadService({
 assets,storage,authorizeProjectWrite,authorizeProjectRead=authorizeProjectWrite,
 uuid=randomUUID,uploadUrlTtlSeconds=300,downloadUrlTtlSeconds=300,maxBytes=250*1024*1024,
 assertUploadReady=null,assertDownloadReady=null
}={}){
 if(!assets||typeof assets.reserveUpload!=="function"||typeof assets.completeUpload!=="function"||typeof assets.cancelUpload!=="function"||typeof assets.get!=="function")
  throw new TypeError("Workflow asset upload service requires the durable Neon asset repository.");
 if(!storage||typeof storage.createSignedUploadUrl!=="function"||typeof storage.createSignedUrl!=="function"||
   typeof storage.verifyObject!=="function"||typeof storage.remove!=="function")
  throw new TypeError("Workflow asset upload service requires private object storage with signed upload, download, verification and removal operations.");
 if(assertUploadReady!==null&&typeof assertUploadReady!=="function")throw new TypeError("Workflow asset upload readiness guard must be a function.");
 if(assertDownloadReady!==null&&typeof assertDownloadReady!=="function")throw new TypeError("Workflow asset download readiness guard must be a function.");
 if(typeof authorizeProjectWrite!=="function"||typeof authorizeProjectRead!=="function")
  throw new TypeError("Workflow asset upload service requires project write and read authorization.");
 if(typeof uuid!=="function"||!Number.isInteger(uploadUrlTtlSeconds)||uploadUrlTtlSeconds<30||uploadUrlTtlSeconds>900||
   !Number.isInteger(downloadUrlTtlSeconds)||downloadUrlTtlSeconds<30||downloadUrlTtlSeconds>3600||
   !Number.isInteger(maxBytes)||maxBytes<1||maxBytes>262144000)
  throw new TypeError("Workflow asset upload service limits are invalid.");
 async function allowed(fn,args){try{return await fn(args)===true;}catch{return false;}}
 function objectPath(ownerId,projectId,assetId,name){return ownerId+"/"+projectId+"/"+assetId+"/"+name;}
 async function authorize(fn,actorId,projectId){
  requiredId(actorId,"Actor ID");requiredId(projectId,"Project ID");
  if(!await allowed(fn,{actorId,projectId}))fail("WORKFLOW_ASSET_PROJECT_FORBIDDEN","Project not found or asset permission denied.");
 }
 return Object.freeze({
  async beginUpload({actorId,projectId,originalName,mediaType,byteSize,metadata}={}){
   await authorize(authorizeProjectWrite,actorId,projectId);
   if(assertUploadReady!==null&&await allowed(assertUploadReady,{actorId,projectId})!==true)fail("WORKFLOW_ASSET_UPLOAD_NOT_READY","Private workflow asset upload is blocked until hosted storage, bucket CORS and create-only PUT acceptance pass.");
   const name=safeName(originalName);
   if(!MIME_TYPES.has(mediaType))fail("WORKFLOW_ASSET_MEDIA_TYPE_INVALID","Asset media type is not supported.");
   if(!Number.isSafeInteger(byteSize)||byteSize<1||byteSize>maxBytes)fail("WORKFLOW_ASSET_SIZE_INVALID","Asset size exceeds the configured upload limit.");
   const details=safeMetadata(metadata),assetId=requiredId(uuid(),"Generated asset ID");
   const path=objectPath(actorId,projectId,assetId,name);
   const reservation=await assets.reserveUpload({assetId,ownerId:actorId,projectId,objectPath:path,mediaType,
    byteSize,originalName:originalName.trim(),metadata:details,ttlSeconds:uploadUrlTtlSeconds});
   let uploadUrl;
   try{
    uploadUrl=await storage.createSignedUploadUrl(path,mediaType,uploadUrlTtlSeconds,{ownerId:actorId,projectId,assetId,expectedSize:byteSize});
    if(typeof uploadUrl!=="string"||!uploadUrl.startsWith("https://"))fail("WORKFLOW_ASSET_UPLOAD_URL_INVALID","Private storage did not return a valid HTTPS upload URL.");
   }catch(error){
    try{await assets.cancelUpload({assetId,ownerId:actorId,projectId});}catch{}
    throw error;
   }
   return Object.freeze({assetId,method:"PUT",uploadUrl,objectPath:path,expiresAt:reservation.expiresAt,headers:Object.freeze({"content-type":mediaType,"if-none-match":"*",
     "x-amz-meta-owner-id":actorId,"x-amz-meta-project-id":projectId,"x-amz-meta-asset-id":assetId,"x-amz-meta-expected-size":String(byteSize)}),
    expiresInSeconds:uploadUrlTtlSeconds,expectedByteSize:byteSize,mediaType,originalName:originalName.trim(),metadata:details});
  },
  async completeUpload({actorId,projectId,assetId,originalName,mediaType,byteSize,sha256}={}){
   await authorize(authorizeProjectWrite,actorId,projectId);
   requiredId(assetId,"Asset ID");
   const name=safeName(originalName);
   if(!MIME_TYPES.has(mediaType))fail("WORKFLOW_ASSET_MEDIA_TYPE_INVALID","Asset media type is not supported.");
   if(!Number.isSafeInteger(byteSize)||byteSize<1||byteSize>maxBytes)fail("WORKFLOW_ASSET_SIZE_INVALID","Asset size exceeds the configured upload limit.");
   if(!HASH.test(String(sha256||"")))fail("WORKFLOW_ASSET_CHECKSUM_INVALID","Asset SHA-256 must be a hexadecimal SHA-256 digest.");
   const path=objectPath(actorId,projectId,assetId,name);
   try{
    await storage.verifyObject(path,{expectedSize:byteSize,expectedSha256:sha256.toLowerCase(),contentType:mediaType,expectedMetadata:{ownerId:actorId,projectId,assetId,expectedSize:byteSize}});
   }catch(error){
    const integrityCodes=new Set(["NEON_OBJECT_SIZE_MISMATCH","NEON_OBJECT_SHA256_MISMATCH","NEON_OBJECT_MEDIA_TYPE_MISMATCH"]);
    if(integrityCodes.has(error?.code)){
     try{
      const cancellation=await assets.cancelUpload({assetId,ownerId:actorId,projectId});
      if(cancellation?.cancelled===true&&cancellation.objectPath===path)await storage.remove(path);
     }catch{}
     fail("WORKFLOW_ASSET_INTEGRITY_FAILED","Uploaded object failed size, media type or checksum verification and was not registered.");
    }
    fail("WORKFLOW_ASSET_VERIFICATION_FAILED","Uploaded object could not be verified from private storage and was not registered.");
   }
   const receipt=await assets.completeUpload({assetId,ownerId:actorId,projectId,objectPath:path,mediaType,byteSize,
    sha256:sha256.toLowerCase(),originalName:originalName.trim()});
   return Object.freeze({assetId:receipt.assetId,replayed:receipt.replayed,state:"ready"});
  },
  async getDownloadUrl({actorId,projectId,assetId}={}){
   await authorize(authorizeProjectRead,actorId,projectId);
   if(assertDownloadReady!==null&&await allowed(assertDownloadReady,{actorId,projectId})!==true)fail("WORKFLOW_ASSET_DOWNLOAD_NOT_READY","Private workflow asset downloads are blocked until storage, registry and browser CORS acceptance pass.");
   requiredId(assetId,"Asset ID");
   const asset=await assets.get({assetId,ownerId:actorId,projectId});
   if(!asset)fail("WORKFLOW_ASSET_NOT_FOUND","Asset not found.");
   const url=await storage.createSignedUrl(asset.objectPath,downloadUrlTtlSeconds);
   if(typeof url!=="string"||!url.startsWith("https://"))fail("WORKFLOW_ASSET_DOWNLOAD_URL_INVALID","Private storage did not return a valid HTTPS download URL.");
   return Object.freeze({assetId,downloadUrl:url,expiresInSeconds:downloadUrlTtlSeconds,mediaType:asset.mediaType,byteSize:Number(asset.byteSize),sha256:asset.sha256});
  },
  async abortUpload({actorId,projectId,assetId}={}){
   await authorize(authorizeProjectWrite,actorId,projectId);
   requiredId(assetId,"Asset ID");
   const cancellation=await assets.cancelUpload({assetId,ownerId:actorId,projectId});
   // Cancellation is durable before object deletion. A prior delete may have
   // failed after the reservation was cancelled; retry that cleanup idempotently.
   if(cancellation.state!=="cancelled"||typeof cancellation.objectPath!=="string"||
     !cancellation.objectPath.startsWith(actorId+"/"+projectId+"/"+assetId+"/")||
     cancellation.objectPath.split("/").some(part=>!part||part==="."||part===".."))
    return Object.freeze({assetId,removed:false,cleanupPending:false,state:cancellation.state});
   try{
    await storage.remove(cancellation.objectPath);
    return Object.freeze({assetId,removed:true,cleanupPending:false,state:"cancelled"});
   }catch{
    return Object.freeze({assetId,removed:false,cleanupPending:true,state:"cancelled"});
   }
  }
 });
}
