import { createHash } from "node:crypto";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
const VIDEO_TYPES=new Set(["video/mp4","video/webm","video/quicktime","video/x-matroska"]);
const IMAGE_TYPES=new Set(["image/jpeg","image/png","image/webp"]);
const fail=(message,code)=>Object.assign(new Error(message),{code});
const id=(value,label)=>{if(!UUID.test(String(value||"")))throw fail(label+" must be a UUID.","NEON_TRANSFORMATION_MEDIA_SCOPE_INVALID");return value;};
const safeName=(value,fallback)=>{const name=String(value||fallback).replace(/[^A-Za-z0-9._-]/g,"_").slice(0,180);return name||fallback;};
function deterministicUuid(value){
 const chars=createHash("sha256").update(value).digest("hex").slice(0,32).split("");
 chars[12]="5";chars[16]=((parseInt(chars[16],16)&3)|8).toString(16);
 const hex=chars.join("");return hex.slice(0,8)+"-"+hex.slice(8,12)+"-"+hex.slice(12,16)+"-"+hex.slice(16,20)+"-"+hex.slice(20);
}
async function readBoundedResponse(response,maxBytes,expectedSize=null){
 if(!response?.body)throw fail("Private media response has no body.","NEON_TRANSFORMATION_MEDIA_DOWNLOAD_FAILED");
 const lengthHeader=response.headers?.get?.("content-length");
 if(lengthHeader){const length=Number(lengthHeader);if(!Number.isSafeInteger(length)||length<1||length>maxBytes||(expectedSize!==null&&length!==expectedSize))throw fail("Private media response length is invalid.","NEON_TRANSFORMATION_MEDIA_SIZE_MISMATCH");}
 const chunks=[];let size=0;
 for await(const chunk of response.body){
  const bytes=Buffer.from(chunk);size+=bytes.length;
  if(size>maxBytes||(expectedSize!==null&&size>expectedSize))throw fail("Private media response exceeds its bounded size.","NEON_TRANSFORMATION_MEDIA_SIZE_MISMATCH");
  chunks.push(bytes);
 }
 if(size<1||(expectedSize!==null&&size!==expectedSize))throw fail("Private media response size does not match its verified asset record.","NEON_TRANSFORMATION_MEDIA_SIZE_MISMATCH");
 return Buffer.concat(chunks,size);
}

export function createNeonWorkflowTransformationMediaIO({
 workflowAssets,storage,probeVideo,fetchImpl=globalThis.fetch,
 maxSourceBytes=250*1024*1024,maxOutputBytes=250*1024*1024
}={}){
 for(const method of ["get","register"])if(typeof workflowAssets?.[method]!=="function")throw new Error("Neon transformation media I/O requires workflowAssets."+method+".");
 for(const method of ["createSignedUrl","verifyObject","upload","remove"])if(typeof storage?.[method]!=="function")throw new Error("Neon transformation media I/O requires private storage "+method+".");
 if(typeof probeVideo!=="function"||typeof fetchImpl!=="function")throw new Error("Neon transformation media I/O requires video probing and secure fetch.");
 for(const limit of [maxSourceBytes,maxOutputBytes])if(!Number.isSafeInteger(limit)||limit<1024||limit>1024*1024*1024)throw new Error("Neon transformation media size limits are invalid.");
 const storageOrigin=new URL(storage.endpoint).origin;

 async function readPrivateObject(asset,{signal=null,maxBytes=maxSourceBytes}={}){
  if(!asset||!UUID.test(String(asset.ownerId||""))||!UUID.test(String(asset.projectId||""))||
     !UUID.test(String(asset.id||asset.assetId||""))||typeof asset.objectPath!=="string"||
     !Number.isSafeInteger(Number(asset.byteSize))||Number(asset.byteSize)<1||
     !HASH.test(String(asset.sha256||""))||typeof asset.mediaType!=="string")
   throw fail("Private asset metadata is incomplete or invalid.","NEON_TRANSFORMATION_MEDIA_ASSET_INVALID");
  const signedUrl=await storage.createSignedUrl(asset.objectPath,300);
  const parsed=new URL(signedUrl);
  if(parsed.protocol!=="https:"||parsed.origin!==storageOrigin||parsed.username||parsed.password)
   throw fail("Private object signed URL escaped the configured storage origin.","NEON_TRANSFORMATION_MEDIA_URL_INVALID");
  const response=await fetchImpl(signedUrl,{method:"GET",redirect:"error",signal});
  if(!response.ok)throw fail("Private object download failed with HTTP "+response.status+".","NEON_TRANSFORMATION_MEDIA_DOWNLOAD_FAILED");
  const contentType=response.headers?.get?.("content-type")?.split(";")[0]?.trim().toLowerCase();
  if(contentType!==asset.mediaType)throw fail("Private object content type differs from its registered asset metadata.","NEON_TRANSFORMATION_MEDIA_TYPE_MISMATCH");
  const bytes=await readBoundedResponse(response,Math.min(maxBytes,Number(asset.byteSize)),Number(asset.byteSize));
  const sha256=createHash("sha256").update(bytes).digest("hex");
  if(sha256!==String(asset.sha256).toLowerCase())throw fail("Private object checksum differs from its registered asset metadata.","NEON_TRANSFORMATION_MEDIA_HASH_MISMATCH");
  return {asset,bytes,sha256};
 }

 async function getOwnedAsset(assetId,ownerId,projectId,expectedType){
  const asset=await workflowAssets.get({assetId,ownerId,projectId});
  if(!asset||asset.ownerId!==ownerId||asset.projectId!==projectId||asset.state!=="ready"||
     (expectedType==="video"?!VIDEO_TYPES.has(asset.mediaType):!IMAGE_TYPES.has(asset.mediaType)))
   throw fail("Source or keyframe asset is not a ready owner/project-scoped media asset.","VIDEO_TRANSFORM_SOURCE_INVALID");
  return asset;
 }

 return Object.freeze({
  async prepareInput({ownerId,projectId,sourceAssetId,referenceAssetIds=[],keyframes=[],signal}={}){
   id(ownerId,"Owner ID");id(projectId,"Project ID");id(sourceAssetId,"Source asset ID");
   if(!Array.isArray(referenceAssetIds)||referenceAssetIds.length>4||!Array.isArray(keyframes)||keyframes.length>5||
      (referenceAssetIds.length&&keyframes.length))throw fail("Transformation media inputs are invalid or exceed their limits.","VIDEO_TRANSFORM_INPUT_INVALID");
   const sourceAsset=await getOwnedAsset(sourceAssetId,ownerId,projectId,"video");
   const source=await readPrivateObject(sourceAsset,{signal,maxBytes:maxSourceBytes});
   const sourceMetadata=await probeVideo({bytes:source.bytes,asset:sourceAsset,signal});
   const durationSeconds=Number(sourceMetadata?.durationSeconds);
   if(!Number.isFinite(durationSeconds)||durationSeconds<=0||durationSeconds>3600)
    throw fail("FFprobe did not return a valid source-video duration.","VIDEO_TRANSFORM_SOURCE_DURATION_UNAVAILABLE");
   const frames=[];
   for(const frame of keyframes){
    if(!frame||!UUID.test(String(frame.assetId||""))||typeof frame.at!=="number"||!Number.isFinite(frame.at)||frame.at<0||frame.at>1)
     throw fail("Transformation keyframe metadata is invalid.","VIDEO_TRANSFORM_KEYFRAME_INVALID");
    const asset=await getOwnedAsset(frame.assetId,ownerId,projectId,"image");
    const image=await readPrivateObject(asset,{signal,maxBytes:25*1024*1024});
    frames.push(Object.freeze({
     assetId:asset.id,ownerId,projectId,mediaType:asset.mediaType,
     buffer:image.bytes,filename:safeName(asset.originalName,"keyframe.png"),
     mimeType:asset.mediaType,at:Number((frame.at*durationSeconds).toFixed(3))
    }));
   }
   return Object.freeze({
    sourceAsset:Object.freeze({...sourceAsset,media_type:sourceAsset.mediaType,durationSeconds}),
    sourceMetadata:Object.freeze({...sourceMetadata,durationSeconds}),
    sourceVideo:Object.freeze({buffer:source.bytes,filename:safeName(sourceAsset.originalName,"source-video.mp4"),mimeType:sourceAsset.mediaType}),
    keyframes:Object.freeze(frames)
   });
  },
  async publish({ownerId,projectId,sourceAssetId,output,metadata:details={},idempotencyKey}={}){
   id(ownerId,"Owner ID");id(projectId,"Project ID");id(sourceAssetId,"Source asset ID");
   const objects=output?.privateObjects;
   if(!Array.isArray(objects)||objects.length!==1)throw fail("Transformation output must contain exactly one private video object.","VIDEO_TRANSFORM_PUBLICATION_INVALID");
   const object=objects[0];
   if(object.private!==true||object.ownerId!==ownerId||object.projectId!==projectId||
      !UUID.test(String(object.assetId||""))||typeof object.objectPath!=="string"||!object.objectPath.startsWith(ownerId+"/"+projectId+"/"+object.assetId+"/")||
      !VIDEO_TYPES.has(object.mediaType)||!Number.isSafeInteger(object.byteSize)||object.byteSize<1||
      !HASH.test(String(object.sha256||""))||typeof object.originalName!=="string")
    throw fail("Transformation output private-object receipt failed owner/project/type verification.","VIDEO_TRANSFORM_PUBLICATION_INVALID");
   const registration=await workflowAssets.register({
    assetId:object.assetId,ownerId,projectId,objectPath:object.objectPath,mediaType:object.mediaType,
    byteSize:object.byteSize,sha256:object.sha256,originalName:object.originalName,
    metadata:{...details,sourceAssetId,idempotencyKey,provider:output.provider,model:output.model,providerTaskId:output.providerTaskId}
   });
   const asset=await workflowAssets.get({assetId:registration.assetId,ownerId,projectId});
   if(!asset||asset.state!=="ready"||asset.ownerId!==ownerId||asset.projectId!==projectId||
      asset.objectPath!==object.objectPath||asset.sha256!==object.sha256||asset.mediaType!==object.mediaType)
    throw fail("Neon workflow asset registration did not return a verified private asset.","VIDEO_TRANSFORM_PUBLICATION_INVALID");
   return Object.freeze({id:asset.id,ownerId,projectId,private:true,replayed:registration.replayed===true});
  },
  async quarantine({ownerId,projectId,output}={}){
   id(ownerId,"Owner ID");id(projectId,"Project ID");
   for(const object of output?.privateObjects||[]){
    if(object?.ownerId!==ownerId||object?.projectId!==projectId||typeof object.objectPath!=="string"||!UUID.test(String(object.assetId||""))||
       !object.objectPath.startsWith(ownerId+"/"+projectId+"/"+object.assetId+"/"))
     throw fail("Refusing to remove an object outside the active tenant scope.","VIDEO_TRANSFORM_PUBLICATION_INVALID");
    await storage.remove(object.objectPath);
   }
   return true;
  },
  async readPrivateAsset({assetId,ownerId,projectId,signal}={}){
   const asset=await workflowAssets.get({assetId,ownerId,projectId});
   if(!asset||asset.ownerId!==ownerId||asset.projectId!==projectId||asset.state!=="ready")
    throw fail("QA source asset is not accessible within its tenant scope.","VIDEO_TRANSFORM_SOURCE_INVALID");
   return readPrivateObject(asset,{signal,maxBytes:maxSourceBytes});
  },
  async readPrivateOutput({object,ownerId,projectId,signal}={}){
   if(!object||object.private!==true||object.ownerId!==ownerId||object.projectId!==projectId)
    throw fail("QA output object is not owner/project scoped private media.","VIDEO_TRANSFORM_PUBLICATION_INVALID");
   return readPrivateObject({id:object.assetId,assetId:object.assetId,ownerId,projectId,objectPath:object.objectPath,
    mediaType:object.mediaType,byteSize:object.byteSize,sha256:object.sha256},{signal,maxBytes:maxOutputBytes});
  }
 });
}

export function createNeonRunwayPrivateOutputIngestor({storage,fetchImpl=globalThis.fetch,validateOutputUrl,maxOutputBytes=250*1024*1024}={}){
 if(typeof storage?.upload!=="function"||typeof validateOutputUrl!=="function"||typeof fetchImpl!=="function")
  throw new Error("Runway private output ingestion requires Neon storage, an output-host allowlist and fetch.");
 if(!Number.isSafeInteger(maxOutputBytes)||maxOutputBytes<1024||maxOutputBytes>1024*1024*1024)throw new Error("Runway output size limit is invalid.");
 return async function ingest({job,providerTaskId,providerOutput}={}){
  id(job?.owner_id,"Job owner ID");id(job?.project_id,"Job project ID");id(job?.id,"Job ID");
  if(typeof providerTaskId!=="string"||!providerTaskId.trim()||!Array.isArray(providerOutput?.outputUrls)||providerOutput.outputUrls.length!==1)
   throw fail("Runway output ingestion requires one completed provider video.","VIDEO_TRANSFORM_OUTPUT_MISSING");
  const url=providerOutput.outputUrls[0];
  if(await validateOutputUrl(url,{job,providerTaskId})!==true)throw fail("Runway output host is not allowlisted.","VIDEO_TRANSFORM_OUTPUT_URL_REJECTED");
  const parsed=new URL(url);
  if(parsed.protocol!=="https:"||parsed.username||parsed.password)throw fail("Runway output URL is invalid.","VIDEO_TRANSFORM_OUTPUT_URL_REJECTED");
  const response=await fetchImpl(url,{method:"GET",redirect:"error"});
  if(!response.ok)throw fail("Runway output download failed with HTTP "+response.status+".","VIDEO_TRANSFORM_OUTPUT_DOWNLOAD_FAILED");
  const mediaType=response.headers?.get?.("content-type")?.split(";")[0]?.trim().toLowerCase();
  if(!VIDEO_TYPES.has(mediaType))throw fail("Runway output is not a supported video media type.","VIDEO_TRANSFORM_OUTPUT_MEDIA_TYPE_INVALID");
  const bytes=await readBoundedResponse(response,maxOutputBytes);
  const sha256=createHash("sha256").update(bytes).digest("hex");
  const assetId=deterministicUuid(job.owner_id+":"+job.project_id+":"+job.id+":"+providerTaskId);
  const extension=mediaType==="video/webm"?"webm":mediaType==="video/quicktime"?"mov":mediaType==="video/x-matroska"?"mkv":"mp4";
  const objectPath=job.owner_id+"/"+job.project_id+"/"+assetId+"/output."+extension;
  await storage.upload(objectPath,bytes,mediaType);
  return {privateObjects:[{assetId,ownerId:job.owner_id,projectId:job.project_id,objectPath,mediaType,
   byteSize:bytes.byteLength,sha256,originalName:"runway-aleph2-"+safeName(providerTaskId,"task")+"."+extension,private:true}]};
 };
}

export function createNeonWorkflowTransformationVisualQa({mediaIO,inspectVideo}={}){
 if(typeof mediaIO?.readPrivateAsset!=="function"||typeof mediaIO?.readPrivateOutput!=="function"||typeof inspectVideo!=="function")
  throw new Error("Neon transformation visual QA requires private media readers and an inspection engine.");
 return Object.freeze({
  async inspect({request,source,output,ownerId,projectId,signal}={}){
   const sourceMedia=await mediaIO.readPrivateAsset({assetId:source?.id,ownerId,projectId,signal});
   const outputObject=output?.privateObjects?.[0];
   const outputMedia=await mediaIO.readPrivateOutput({object:outputObject,ownerId,projectId,signal});
   const result=await inspectVideo({request,source:sourceMedia,output:outputMedia,ownerId,projectId,signal});
   if(!result||result.passed!==true||typeof result.evidenceId!=="string"||!result.evidenceId.trim())
    return {passed:false,evidenceId:typeof result?.evidenceId==="string"?result.evidenceId:null};
   return {passed:true,evidenceId:result.evidenceId};
  }
 });
}
