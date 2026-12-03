import {createHash,randomUUID} from "node:crypto";
import {createReadStream} from "node:fs";
import {stat} from "node:fs/promises";
import {createCloudMediaAssetIO} from "./cloud-media-io.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EXTENSIONS=new Map([
 ["image/jpeg","jpg"],["image/png","png"],["image/webp","webp"],["image/gif","gif"],
 ["video/mp4","mp4"],["video/webm","webm"],["video/quicktime","mov"],["video/x-matroska","mkv"],
 ["audio/mpeg","mp3"],["audio/wav","wav"],["audio/x-wav","wav"],["audio/mp4","m4a"],["audio/ogg","ogg"]
]);
const plain=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(code,message)=>Object.assign(new Error(message),{code});
function validId(value,label){if(!UUID.test(String(value||"")))throw fail("NEON_WORKFLOW_ASSET_MEDIA_ID_INVALID",label+" must be a UUID.");return String(value);}
function safeName(value){const name=String(value||"media").normalize("NFKC").replace(/[\\/\u0000-\u001f\u007f]/g,"_").replace(/[^\p{L}\p{N}._() -]/gu,"_").trim().slice(0,180);return name||"media";}
async function digestFile(path,maxBytes){
 const before=await stat(path);if(!before.isFile()||before.size<1||before.size>maxBytes)throw fail("NEON_WORKFLOW_ASSET_MEDIA_OUTPUT_SIZE_INVALID","Media output must be a non-empty file within the configured limit.");
 const hash=createHash("sha256");let size=0;
 for await(const chunk of createReadStream(path)){size+=chunk.length;if(size>maxBytes)throw fail("NEON_WORKFLOW_ASSET_MEDIA_OUTPUT_SIZE_INVALID","Media output exceeds the configured limit.");hash.update(chunk);}
 const after=await stat(path);if(size!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs)throw fail("NEON_WORKFLOW_ASSET_MEDIA_OUTPUT_CHANGED","Media output changed while its checksum was calculated.");
 return{size,sha256:hash.digest("hex")};
}
function publicAsset(asset){
 return{id:asset.id,ownerId:asset.ownerId,projectId:asset.projectId,name:asset.originalName||asset.name,
  mediaType:asset.mediaType,size:Number(asset.byteSize??asset.size),sha256:asset.sha256,
  derivativeOf:asset.derivativeOf||null,metadata:asset.metadata||{},createdAt:asset.createdAt||null};
}

/** Reuses the proven cloud FFmpeg executor while keeping source and derivative IO in Neon private storage. */
export function createNeonWorkflowAssetMediaIO({repository,storage,fetchImpl=globalThis.fetch,tempRoot,maxBytes=250*1024*1024,timeoutMs=30000}={}){
 if(!repository||typeof repository.getAsset!=="function"||typeof repository.reservePublication!=="function"||
    typeof repository.finalizePublication!=="function"||typeof repository.enqueueObjectCleanup!=="function")
  throw new Error("Neon workflow media IO requires the lease-fenced media repository.");
 if(typeof storage?.createSignedUrl!=="function"||typeof storage.verifyObject!=="function"||
    typeof storage.uploadFile!=="function"||typeof storage.remove!=="function")
  throw new Error("Neon workflow media IO requires private Neon object storage.");
 const assets={
  async createSignedUrl({ownerId,projectId,assetId,expiresIn=300}={}){
   validId(ownerId,"Owner ID");validId(projectId,"Project ID");validId(assetId,"Asset ID");
   const asset=await repository.getAsset({ownerId,projectId,assetId});
   if(!asset||asset.state!=="ready"||asset.ownerId!==ownerId||asset.projectId!==projectId||!EXTENSIONS.has(asset.mediaType))
    throw fail("SOURCE_ASSET_NOT_FOUND","The source workflow asset is not available in this project.");
   await storage.verifyObject(asset.objectPath,{expectedSize:Number(asset.byteSize),expectedSha256:asset.sha256,contentType:asset.mediaType});
   const url=await storage.createSignedUrl(asset.objectPath,expiresIn);
   return{url,asset:{id:asset.id,ownerId,projectId,name:asset.originalName,mediaType:asset.mediaType,
    size:Number(asset.byteSize),sha256:asset.sha256,derivativeOf:asset.derivativeOf||null,metadata:asset.metadata||{}}};
  },
  async createFromFileIdempotent({ownerId,projectId,originalName,mediaType,filePath,publicationKey,derivativeOf=null,metadata={},assertLease,signal=null,leaseContext=null}={}){
   validId(ownerId,"Owner ID");validId(projectId,"Project ID");validId(derivativeOf,"Source asset ID");
   if(!EXTENSIONS.has(mediaType))throw fail("UNSUPPORTED_MEDIA_TYPE","Derivative media type is not supported.");
   if(typeof filePath!=="string"||!filePath||typeof publicationKey!=="string"||!publicationKey.trim()||publicationKey.length>200)
    throw fail("NEON_WORKFLOW_ASSET_MEDIA_PUBLICATION_INVALID","Derivative publication identity is invalid.");
   if(!plain(metadata)||JSON.stringify(metadata).length>16384)throw fail("NEON_WORKFLOW_ASSET_MEDIA_METADATA_INVALID","Derivative metadata must be a bounded JSON object.");
   if(typeof assertLease!=="function"||!plain(leaseContext))throw fail("NEON_WORKFLOW_ASSET_MEDIA_LEASE_REQUIRED","Derivative publication requires a worker lease.");
   const jobId=validId(leaseContext.jobId,"Media job ID"),leaseToken=validId(leaseContext.leaseToken,"Media lease token");
   const workerId=String(leaseContext.workerId||"");if(!workerId.trim()||workerId.length>128)throw fail("NEON_WORKFLOW_ASSET_MEDIA_WORKER_INVALID","Media worker ID is invalid.");
   const verifyLease=async()=>{
    if(signal?.aborted)throw fail("CLOUD_MEDIA_PUBLICATION_LEASE_LOST","Media publication was cancelled after lease loss.");
    if(await assertLease()!==true)throw fail("CLOUD_MEDIA_PUBLICATION_LEASE_LOST","Media publication lease is no longer valid.");
    return true;
   };
   await verifyLease();
   const file=await digestFile(filePath,maxBytes),name=safeName(originalName);
   const candidateAssetId=randomUUID();
   const extension=EXTENSIONS.get(mediaType);
   const candidatePath=ownerId+"/"+projectId+"/"+candidateAssetId+"/attempt-"+randomUUID()+"."+extension;
   const reservation=await repository.reservePublication({jobId,workerId,leaseToken,publicationKey,
    assetId:candidateAssetId,objectPath:candidatePath,ownerId,projectId,sourceAssetId:derivativeOf,
    mediaType,byteSize:file.size,sha256:file.sha256,originalName:name,metadata});
   if(reservation.state==="published"){
    const existing=await repository.getAsset({ownerId,projectId,assetId:reservation.assetId});
    if(!existing||existing.sha256!==file.sha256||existing.byteSize!==file.size||existing.mediaType!==mediaType||existing.derivativeOf!==derivativeOf)
     throw fail("NEON_WORKFLOW_ASSET_MEDIA_PUBLICATION_CONFLICT","Previously published derivative does not match this idempotent request.");
    return publicAsset(existing);
   }
   const assetId=validId(reservation.assetId,"Reserved derivative asset ID");
   const objectPath=String(reservation.objectPath||"");
   if(!objectPath.startsWith(ownerId+"/"+projectId+"/"+assetId+"/")||
      !/^attempt-[0-9a-f-]{36}\.[A-Za-z0-9]{1,8}$/i.test(objectPath.slice((ownerId+"/"+projectId+"/"+assetId+"/").length)))
    throw fail("NEON_WORKFLOW_ASSET_MEDIA_OBJECT_PATH_INVALID","Derivative reservation returned an unsafe object path.");
   let uploadAttempted=false;
   try{
    await verifyLease();
    if(signal?.aborted)throw fail("JOB_CANCELLED","Media publication was cancelled.");
    uploadAttempted=true;
    const receipt=await storage.uploadFile(objectPath,filePath,mediaType,{signal});
    if(receipt?.bucket!==storage.bucket||receipt?.path!==objectPath||receipt?.size!==file.size||receipt?.sha256!==file.sha256)
     throw fail("NEON_WORKFLOW_ASSET_MEDIA_UPLOAD_RECEIPT_INVALID","Private storage returned an unexpected derivative upload receipt.");
    await storage.verifyObject(objectPath,{expectedSize:file.size,expectedSha256:file.sha256,contentType:mediaType});
    await verifyLease();
    const asset=await repository.finalizePublication({jobId,workerId,leaseToken,publicationKey,
     assetId,objectPath,sha256:file.sha256});
    return publicAsset(asset);
   }catch(error){
    if(uploadAttempted){
     try{await storage.remove(objectPath);}
     catch{await repository.enqueueObjectCleanup({ownerId,projectId,objectPath,reasonCode:"MEDIA_PUBLICATION_ORPHAN"}).catch(()=>{});}
    }
    throw error;
   }
  }
 };
 return createCloudMediaAssetIO({assets,fetchImpl,tempRoot,maxBytes,timeoutMs});
}
