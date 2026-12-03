import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TYPES=new Set(["image/jpeg","image/png","image/webp","image/gif","video/mp4","video/webm","video/quicktime"]);
const MAX_BYTES=250*1024*1024;
const MAX_VIDEO_BYTES=200*1024*1024;
const fail=(message,code,status=400)=>Object.assign(new Error(message),{code,status});
const plain=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);

function safeFilename(value){
 const name=String(value||"source").normalize("NFKC").replace(/[\\/\u0000-\u001f\u007f]/g,"_").replace(/[^\p{L}\p{N}._() -]/gu,"_").trim().slice(0,180);
 return name||"source";
}
async function probeVideoSource(bytes,{mimeType,ffprobePath=process.env.FFPROBE_PATH||"ffprobe",timeoutMs=15000}={}) {
 const extensions={"video/mp4":".mp4","video/webm":".webm","video/quicktime":".mov"};
 const extension=extensions[String(mimeType||"").toLowerCase()];
 if(!extension||!bytes||bytes.byteLength<1)throw fail("Luma edit source must be a supported private video asset.","LUMA_FILE_INPUT_INVALID",400);
 const directory=await mkdtemp(join(tmpdir(),"ev-luma-source-probe-"));
 const path=join(directory,"source"+extension);
 try{
  await writeFile(path,bytes,{flag:"wx"});
  const output=await new Promise((resolve,reject)=>{
   const child=spawn(ffprobePath,["-v","error","-count_frames","-select_streams","v:0","-show_entries","stream=nb_read_frames,nb_frames,duration","-show_entries","format=duration","-of","json",path],{stdio:["ignore","pipe","pipe"],windowsHide:true});
   let stdout="",stderr="",settled=false;
   const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);if(error)reject(error);else resolve(value);};
   const timer=setTimeout(()=>{child.kill("SIGKILL");finish(fail("Luma source video probe timed out.","LUMA_SOURCE_VIDEO_PROBE_FAILED",422));},timeoutMs);
   child.stdout.on("data",chunk=>{stdout=(stdout+chunk.toString()).slice(-65536);});
   child.stderr.on("data",chunk=>{stderr=(stderr+chunk.toString()).slice(-8192);});
   child.on("error",()=>finish(fail("FFprobe is unavailable for Luma source validation.","LUMA_SOURCE_VIDEO_PROBE_FAILED",503)));
   child.on("close",code=>code===0?finish(null,stdout):finish(fail("FFprobe could not validate the Luma source video.","LUMA_SOURCE_VIDEO_PROBE_FAILED",422)));
  });
  let metadata;
  try{metadata=JSON.parse(output);}catch{throw fail("FFprobe returned invalid source-video metadata.","LUMA_SOURCE_VIDEO_PROBE_FAILED",422);}
  const stream=Array.isArray(metadata.streams)?metadata.streams[0]:null;
  const duration=Number(metadata.format?.duration??stream?.duration);
  const frameCount=Number(stream?.nb_read_frames??stream?.nb_frames);
  if(!stream||!Number.isFinite(duration)||duration<=0||duration>18||!Number.isSafeInteger(frameCount)||frameCount<1)
   throw fail("Luma Ray 3.2 source videos must have a verified video stream, a duration no longer than 18 seconds and a readable frame count.","LUMA_SOURCE_VIDEO_INVALID",422);
  return Object.freeze({durationSeconds:duration,frameCount});
 }finally{await rm(directory,{recursive:true,force:true}).catch(()=>{});}
}

function attemptKey(identity){
 return createHash("sha256").update(JSON.stringify({
  provider:"luma-ray32",ownerId:identity.ownerId,projectId:identity.projectId||null,
  assetId:identity.assetId,purpose:identity.purpose,mimeType:identity.mimeType,
  byteSize:identity.byteSize,sha256:identity.sha256
 })).digest("hex");
}

export function createLumaProviderFileService({
 assets,adapter,repository,fetchImpl=globalThis.fetch,timeoutMs=30000,maxBytes=MAX_BYTES,now=()=>Date.now(),probeVideoSourceBytes=probeVideoSource,
 supabaseUrl=process.env.SUPABASE_URL,storageProvider=process.env.CLOUD_MEDIA_STORAGE_PROVIDER||"supabase",
 r2AccountId=process.env.R2_ACCOUNT_ID,r2Bucket=process.env.R2_BUCKET||"executive-visuals-media",
 neonEndpoint=process.env.NEON_STORAGE_ENDPOINT,neonBucket=process.env.NEON_STORAGE_BUCKET||"executive-visuals-media"
}={}){
 if(!assets||typeof assets.get!=="function"||typeof assets.createSignedUrl!=="function")throw new TypeError("Luma file service requires the authorized private asset repository.");
 for(const method of ["createFileUpload","uploadFileBytes","completeFileUpload","getFile","deleteFile"])if(typeof adapter?.[method]!=="function")throw new TypeError("Luma file service requires a complete Files API adapter.");
 for(const method of ["createAttempt","updateAttempt","getFileByAsset","upsertFile"])if(typeof repository?.[method]!=="function")throw new TypeError("Luma file service requires the durable provider-file repository.");
 if(typeof probeVideoSourceBytes!=="function"||typeof fetchImpl!=="function"||!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>120000||!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>MAX_BYTES||typeof now!=="function")throw new TypeError("Luma file service runtime configuration is invalid.");
 let expectedOrigin,expectedPathPrefix;
 try{
  if(String(storageProvider).toLowerCase()==="r2"){
   if(!/^[a-f0-9]{32}$/i.test(String(r2AccountId||""))||!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(String(r2Bucket)))throw new Error();
   expectedOrigin="https://"+r2AccountId+".r2.cloudflarestorage.com";expectedPathPrefix="/"+r2Bucket+"/";
  }else if(String(storageProvider).toLowerCase()==="neon"){
   const base=new URL(neonEndpoint);
   if(base.protocol!=="https:"||base.username||base.password||base.search||base.hash||
    !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/i.test(String(neonBucket||"")))throw new Error();
   expectedOrigin=base.origin;expectedPathPrefix="/"+neonBucket+"/";
  }else{
   const base=new URL(supabaseUrl);
   if(base.protocol!=="https:"&&!["localhost","127.0.0.1","[::1]"].includes(base.hostname))throw new Error();
   expectedOrigin=base.origin;expectedPathPrefix="/storage/v1/object/sign/";
  }
 }catch{throw new TypeError("Luma file service requires a safe private-storage origin.");}

 async function readPrivateAsset({ownerId,projectId,assetId}){
  if(!UUID.test(ownerId||"")||!UUID.test(assetId||"")||(projectId!==null&&projectId!==undefined&&!UUID.test(projectId)))throw fail("Authenticated owner, project and asset identifiers are required.","LUMA_FILE_SCOPE_INVALID",400);
  const asset=await assets.get({ownerId,projectId,assetId});
  if(!asset||asset.id!==assetId||(asset.projectId||null)!==(projectId||null)||(!projectId&&asset.ownerId!==ownerId))throw fail("Private asset is not available in the requested owner/project scope.","LUMA_FILE_ASSET_NOT_FOUND",404);
  if(!TYPES.has(asset.mediaType)||!Number.isSafeInteger(asset.size)||asset.size<1||!/^[a-f0-9]{64}$/i.test(asset.sha256||""))throw fail("Private asset type, size or checksum is not supported by Luma Files API.","LUMA_FILE_ASSET_UNSUPPORTED",415);
  const assetLimit=asset.mediaType.startsWith("video/")?Math.min(maxBytes,MAX_VIDEO_BYTES):maxBytes;
  if(asset.size>assetLimit)throw fail(asset.mediaType.startsWith("video/")?"Luma source video exceeds the 200 MB provider limit.":"Luma source asset exceeds the configured upload limit.","LUMA_FILE_SIZE_INVALID",413);
  const signed=await assets.createSignedUrl({ownerId,projectId,assetId,expiresIn:300});
  if(!signed||signed.asset?.id!==assetId||signed.asset.ownerId!==asset.ownerId||
     (signed.asset.projectId||null)!==(asset.projectId||null)||
     signed.asset.objectPath!==asset.objectPath||signed.asset.storageBucket!==asset.storageBucket||
     signed.asset.mediaType!==asset.mediaType||signed.asset.size!==asset.size||
     signed.asset.sha256!==asset.sha256||typeof signed.url!=="string") {
   throw fail("Private asset gateway did not return a matching owner/project-scoped signed download.","LUMA_FILE_SIGNED_URL_INVALID",502);
  }
  let url;try{url=new URL(signed.url);}catch{throw fail("Private asset gateway returned an invalid signed URL.","LUMA_FILE_SIGNED_URL_INVALID",502);}
  if(url.origin!==expectedOrigin||!url.pathname.startsWith(expectedPathPrefix)||url.username||url.password||url.hash)throw fail("Private asset signed URL does not match the configured private-storage origin.","LUMA_FILE_SIGNED_URL_INVALID",502);
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   const response=await fetchImpl(url.toString(),{method:"GET",redirect:"error",signal:controller.signal});
   if(!response.ok)throw fail("Private asset download failed with HTTP "+response.status+".","LUMA_FILE_ASSET_DOWNLOAD_FAILED",response.status);
   const contentType=String(response.headers?.get?.("content-type")||"").split(";")[0].trim().toLowerCase();
   const declared=Number(response.headers?.get?.("content-length")||0);
   if(contentType!==asset.mediaType||declared>maxBytes||(declared>0&&declared!==asset.size))throw fail("Private asset response headers do not match stored metadata.","LUMA_FILE_ASSET_CHECKSUM_MISMATCH",409);
   const reader=response.body?.getReader?.();
   if(!reader)throw fail("Private asset response is not stream-readable.","LUMA_FILE_ASSET_DOWNLOAD_FAILED",502);
   const chunks=[];let total=0;
   try{
    while(true){
     const {done,value}=await reader.read();if(done)break;
     const chunk=Buffer.from(value);total+=chunk.length;
     if(total>Math.min(maxBytes,asset.size)){await reader.cancel().catch(()=>{});throw fail("Private asset exceeded its stored byte limit.","LUMA_FILE_ASSET_CHECKSUM_MISMATCH",409);}
     chunks.push(chunk);
    }
   }catch(error){if(error?.code==="LUMA_FILE_ASSET_CHECKSUM_MISMATCH")throw error;throw fail("Private asset download failed while streaming.","LUMA_FILE_ASSET_DOWNLOAD_FAILED",502);}
   finally{reader.releaseLock();}
   const bytes=Buffer.concat(chunks,total);
   if(bytes.byteLength!==asset.size||bytes.byteLength>maxBytes)throw fail("Private asset download size does not match stored metadata.","LUMA_FILE_ASSET_CHECKSUM_MISMATCH",409);
   const digest=createHash("sha256").update(bytes).digest("hex");
   if(digest!==asset.sha256)throw fail("Private asset checksum does not match stored metadata.","LUMA_FILE_ASSET_CHECKSUM_MISMATCH",409);
   return {asset,bytes};
  }catch(error){if(error?.name==="AbortError")throw fail("Private asset download timed out.","LUMA_FILE_ASSET_DOWNLOAD_TIMEOUT",504);throw error;}
  finally{clearTimeout(timer);}
 }

 async function persistReady(identity,file,attempt){
  const record=await repository.upsertFile({
   ...identity,providerFileId:file.fileId,state:"READY",providerExpiresAt:file.expiresAt||null,
   uploadedAt:new Date(now()).toISOString(),readyAt:new Date(now()).toISOString()
  });
  await repository.updateAttempt({id:attempt.id,fromStates:["PROVIDER_CREATED","COMPLETED"],state:"COMPLETED",patch:{provider_file_id:file.fileId,upload_completed_at:attempt.upload_completed_at||new Date(now()).toISOString(),last_error_code:null,reconciled_at:new Date(now()).toISOString()}});
  return Object.freeze({fileId:record.provider_file_id,state:"ready",assetId:identity.assetId,purpose:identity.purpose});
 }

 async function inspectProviderFile(identity,attempt){
  if(!attempt.provider_file_id)throw fail("Luma recovery record has no provider file ID.","LUMA_FILE_RECOVERY_QUARANTINED",409);
  const file=await adapter.getFile(attempt.provider_file_id);
  if(file.state==="ready")return persistReady(identity,{fileId:file.fileId,expiresAt:attempt.upload_expires_at},attempt);
  if(file.state==="failed"||file.state==="deleted"){
   await repository.updateAttempt({id:attempt.id,fromStates:["PROVIDER_CREATED"],state:"FAILED",patch:{last_error_code:"LUMA_FILE_"+file.state.toUpperCase(),reconciled_at:new Date(now()).toISOString()}});
   await repository.upsertFile({...identity,providerFileId:file.fileId,state:file.state.toUpperCase(),providerExpiresAt:null,failureCode:file.failureReason||"LUMA_FILE_"+file.state.toUpperCase()});
   throw fail("Luma rejected or deleted the uploaded source file.","LUMA_FILE_INGEST_FAILED",422);
  }
  throw Object.assign(fail("Luma is still ingesting the uploaded source file.","VIDEO_PROVIDER_POLL_DEFERRED",409),{retryable:true,retryAfterSeconds:10});
 }

 async function prepareAsset({ownerId,projectId=null,assetId,purpose="input",probeVideoSource=false,maxFrameIndex,maxSourceDurationSeconds}={}){
  if(!["input","reference"].includes(purpose))throw fail("Luma file purpose must be input or reference.","LUMA_FILE_REQUEST_INVALID",400);
  const {asset,bytes}=await readPrivateAsset({ownerId,projectId,assetId});
  const sourceProbe=probeVideoSource?await probeVideoSourceBytes(bytes,{mimeType:asset.mediaType}):null;
  if(probeVideoSource&&(!plain(sourceProbe)||!Number.isFinite(sourceProbe.durationSeconds)||sourceProbe.durationSeconds<=0||sourceProbe.durationSeconds>18||!Number.isSafeInteger(sourceProbe.frameCount)||sourceProbe.frameCount<1))
   throw fail("Luma edit source probe must verify a video no longer than 18 seconds with a positive frame count.","LUMA_SOURCE_VIDEO_INVALID",422);
  if(probeVideoSource&&maxFrameIndex!==undefined&&(!Number.isSafeInteger(maxFrameIndex)||maxFrameIndex<0||maxFrameIndex>=sourceProbe.frameCount))
   throw fail("Luma edit keyframe index exceeds the verified source video's frame count.","LUMA_FILE_INPUT_INVALID",400);
  if(probeVideoSource&&maxSourceDurationSeconds!==undefined&&
     (!Number.isFinite(maxSourceDurationSeconds)||maxSourceDurationSeconds<=0||sourceProbe.durationSeconds>maxSourceDurationSeconds))
   throw fail("Luma edit source duration exceeds the approved 5- or 10-second quote tier; refusing an underpriced provider upload.","LUMA_EDIT_DURATION_QUOTE_MISMATCH",422);
  const identity={ownerId,projectId:projectId||null,assetId,mimeType:asset.mediaType,byteSize:asset.size,sha256:asset.sha256,purpose};
  const existing=await repository.getFileByAsset({assetId,ownerId,projectId,purpose});
  if(existing&&existing.state==="READY"&&existing.sha256===asset.sha256&&existing.byte_size===asset.size){
   const remote=await adapter.getFile(existing.provider_file_id);
   if(remote.state==="ready")return Object.freeze({fileId:existing.provider_file_id,state:"ready",assetId,purpose,...(sourceProbe?{sourceDurationSeconds:sourceProbe.durationSeconds,sourceFrameCount:sourceProbe.frameCount}:{})});
  }
  const key=attemptKey(identity);
  const attempt=await repository.createAttempt({...identity,attemptKey:key,filename:safeFilename(asset.name)});
  if(attempt.state==="COMPLETED"){
   const saved=await repository.getFileByAsset({assetId,ownerId,projectId,purpose});
   if(saved?.state==="READY"&&saved.sha256===asset.sha256){
    const remote=await adapter.getFile(saved.provider_file_id);
    if(remote.state==="ready")return Object.freeze({fileId:saved.provider_file_id,state:"ready",assetId,purpose,...(sourceProbe?{sourceDurationSeconds:sourceProbe.durationSeconds,sourceFrameCount:sourceProbe.frameCount}:{})});
    throw fail("The durable Luma provider-file mapping is no longer ready; refusing to reuse a stale file ID.","LUMA_FILE_MAPPING_STALE",409);
   }
   throw fail("Completed Luma upload attempt is missing its durable provider-file mapping.","LUMA_FILE_MAPPING_MISSING",409);
  }
  if(attempt.state==="PROVIDER_CREATED"){const ready=await inspectProviderFile(identity,attempt);return Object.freeze({...ready,...(sourceProbe?{sourceDurationSeconds:sourceProbe.durationSeconds,sourceFrameCount:sourceProbe.frameCount}:{})});}
  if(attempt.state==="UPLOADING"||attempt.state==="OUTCOME_UNKNOWN"){
   await repository.updateAttempt({id:attempt.id,fromStates:[attempt.state],state:"QUARANTINED",patch:{last_error_code:"LUMA_FILE_UPLOAD_OUTCOME_UNKNOWN",reconciled_at:new Date(now()).toISOString()}});
   throw fail("A previous Luma upload has an unknown outcome and was quarantined to prevent duplicate provider files.","LUMA_FILE_RECOVERY_QUARANTINED",409);
  }
  if(attempt.state==="QUARANTINED")throw fail("Luma upload attempt requires manual reconciliation; duplicate upload is blocked.","LUMA_FILE_RECOVERY_QUARANTINED",409);
  if(attempt.state==="FAILED")throw fail("Previous Luma upload attempt failed; create a new source asset version before retrying.","LUMA_FILE_PREVIOUS_ATTEMPT_FAILED",409);
  if(attempt.state!=="PREPARED")throw fail("Luma upload attempt is in an unsupported state.","LUMA_FILE_ATTEMPT_STATE_INVALID",409);
  await repository.updateAttempt({id:attempt.id,fromStates:["PREPARED"],state:"UPLOADING"});
  let receipt=null;
  try{
   receipt=await adapter.createFileUpload({mimeType:asset.mediaType,sizeBytes:bytes.byteLength,filename:safeFilename(asset.name),purpose,userId:ownerId});
   await repository.updateAttempt({id:attempt.id,fromStates:["UPLOADING"],state:"PROVIDER_CREATED",patch:{provider_file_id:receipt.fileId,upload_expires_at:receipt.upload.expiresAt}});
   await adapter.uploadFileBytes({upload:receipt.upload,bytes,mimeType:asset.mediaType});
   await adapter.completeFileUpload(receipt.fileId);
   const afterUpload=await repository.updateAttempt({id:attempt.id,fromStates:["PROVIDER_CREATED"],state:"PROVIDER_CREATED",patch:{upload_completed_at:new Date(now()).toISOString(),last_error_code:null}});
   const ready=await inspectProviderFile(identity,afterUpload);return Object.freeze({...ready,...(sourceProbe?{sourceDurationSeconds:sourceProbe.durationSeconds,sourceFrameCount:sourceProbe.frameCount}:{})});
  }catch(error){
   if(error?.code==="VIDEO_PROVIDER_POLL_DEFERRED")throw error;
   const fromStates=receipt?["UPLOADING","PROVIDER_CREATED"]:["UPLOADING"];
   const outcomeUnknown=error?.code==="LUMA_FILE_UPLOAD_OUTCOME_UNKNOWN"||
    (!receipt&&(error?.code==="LUMA_VIDEO_TIMEOUT"||error?.name==="TypeError"));
   const target=outcomeUnknown?"OUTCOME_UNKNOWN":"FAILED";
   try{await repository.updateAttempt({id:attempt.id,fromStates,state:target,patch:{last_error_code:String(error?.code||"LUMA_FILE_UPLOAD_FAILED").slice(0,120)}});}catch{}
   if(receipt&&target==="FAILED"){
    try{await adapter.deleteFile(receipt.fileId);}catch{}
   }
   throw error;
  }
 }

 async function probeSourceAsset({ownerId,projectId=null,assetId}={}){
  if(typeof ownerId!=="string"||!UUID.test(ownerId)||typeof assetId!=="string"||!UUID.test(assetId))
   throw fail("Luma source probing requires an authenticated owner and private asset ID.","LUMA_FILE_SCOPE_INVALID",403);
  const {asset,bytes}=await readPrivateAsset({ownerId,projectId,assetId});
  const probe=await probeVideoSourceBytes(bytes,{mimeType:asset.mediaType});
  if(!plain(probe)||!Number.isFinite(probe.durationSeconds)||probe.durationSeconds<=0||probe.durationSeconds>18||
     !Number.isSafeInteger(probe.frameCount)||probe.frameCount<1)
   throw fail("Luma edit source probe must verify a video no longer than 18 seconds with a positive frame count.","LUMA_SOURCE_VIDEO_INVALID",422);
  return Object.freeze({sourceDurationSeconds:probe.durationSeconds,sourceFrameCount:probe.frameCount,mimeType:asset.mediaType,byteSize:asset.size});
 }

 async function resolveInput(input,context={}){
  if(!plain(input))throw fail("Luma generation input must be an object.","LUMA_FILE_INPUT_INVALID",400);
  const ownerId=context?.job?.owner_id,projectId=context?.job?.project_id||null;
  if(typeof ownerId!=="string"||!UUID.test(ownerId))throw fail("Luma source media requires an authenticated internal owner.","LUMA_FILE_SCOPE_INVALID",403);
  if(Array.isArray(input.referenceAssetIds)&&input.referenceAssetIds.length>0)throw fail("Ray 3.2 does not accept a generic referenceAssetIds list; use startFrameAssetId, endFrameAssetId or keyframeAssetIds.","LUMA_FILE_REFERENCE_MODE_UNSUPPORTED",400);
  const resolved={...input};
  const operation=String(input.operation??"generate");
  const hasPrivateSource=Boolean(input.sourceVideoAssetId||input.startFrameAssetId||input.endFrameAssetId||
   (Array.isArray(input.keyframeAssetIds)&&input.keyframeAssetIds.length)||
   (Array.isArray(input.editKeyframeAssetIds)&&input.editKeyframeAssetIds.length));
  if(hasPrivateSource&&input.rightsConfirmed!==true)
   throw fail("Explicit media-rights confirmation is required before private source uploads.","LUMA_FILE_RIGHTS_REQUIRED",403);
  if(!["generate","edit","reframe"].includes(operation))
   throw fail("Luma private-file workflow supports generation, edit and reframe only; extension requires a separately verified source generation.","LUMA_FILE_INPUT_INVALID",400);
  if(operation==="generate"&&input.sourceVideoAssetId)
   throw fail("Luma generation cannot include a source-video asset.","LUMA_FILE_INPUT_INVALID",400);
  if(["edit","reframe"].includes(operation)){
   if(typeof input.sourceVideoAssetId!=="string"||!UUID.test(input.sourceVideoAssetId)||
      input.startFrameAssetId||input.endFrameAssetId||input.keyframeAssetIds!==undefined||input.keyframeIndexes!==undefined||
      input.loop===true||input.sourcePosition!==undefined&&operation!=="reframe"||
      input.editStrength!==undefined&&operation!=="edit"||
      (input.editKeyframeAssetIds!==undefined||input.editKeyframeIndexes!==undefined)&&operation!=="edit")
    throw fail("Luma edit/reframe requires one private source-video asset and cannot include generation-only frame controls.","LUMA_FILE_INPUT_INVALID",400);
   if(operation==="edit"&&![5,10].includes(Number(input.durationSeconds)))
    throw fail("Luma edit quote duration must match a published 5- or 10-second pricing tier.","LUMA_FILE_INPUT_INVALID",400);
   if(operation==="reframe"&&(!Number.isSafeInteger(input.durationSeconds)||input.durationSeconds<2||input.durationSeconds>10||input.resolution==="1080p"))
    throw fail("Luma reframe requires a 2–10 second source and an enabled resolution tier.","LUMA_FILE_INPUT_INVALID",400);
  }
  const editKeyframeAssetIds=input.editKeyframeAssetIds;
  if(editKeyframeAssetIds!==undefined||input.editKeyframeIndexes!==undefined){
   if(operation!=="edit"||!Array.isArray(editKeyframeAssetIds)||editKeyframeAssetIds.length<1||editKeyframeAssetIds.length>64||
      !Array.isArray(input.editKeyframeIndexes)||input.editKeyframeIndexes.length!==editKeyframeAssetIds.length||
      editKeyframeAssetIds.some(assetId=>typeof assetId!=="string"||!UUID.test(assetId))||
      new Set(editKeyframeAssetIds).size!==editKeyframeAssetIds.length)
    throw fail("Luma edit keyframe assets and indexes must contain 1–64 unique, matching entries for a supported edit duration.","LUMA_FILE_INPUT_INVALID",400);
   if(input.editKeyframeIndexes.some(index=>!Number.isSafeInteger(index)||index<0)||new Set(input.editKeyframeIndexes).size!==input.editKeyframeIndexes.length)
    throw fail("Luma edit keyframe indexes must be unique non-negative source-frame positions.","LUMA_FILE_INPUT_INVALID",400);
  }
  const keyframeAssetIds=input.keyframeAssetIds;
  if(keyframeAssetIds!==undefined){
   if(!Array.isArray(keyframeAssetIds)||keyframeAssetIds.length<1||keyframeAssetIds.length>64||
      !Array.isArray(input.keyframeIndexes)||input.keyframeIndexes.length!==keyframeAssetIds.length||
      keyframeAssetIds.some(assetId=>typeof assetId!=="string"||!UUID.test(assetId))||
      new Set(keyframeAssetIds).size!==keyframeAssetIds.length)
    throw fail("Luma keyframe assets and indexes must contain 1 to 64 unique, matching entries.","LUMA_FILE_INPUT_INVALID",400);
   const duration=Number(input.durationSeconds??5),maxFrame=duration*24;
   let previous=-1;
   if(![5,10].includes(duration)||input.startFrameAssetId||input.endFrameAssetId||input.sourceVideoAssetId||
      input.loop===true||(input.operation!=null&&input.operation!=="generate"))
    throw fail("Luma multi-keyframe input is limited to generation with a supported duration and cannot be combined with start/end frames, source video or looping.","LUMA_FILE_INPUT_INVALID",400);
   for(const index of input.keyframeIndexes){
    if(!Number.isSafeInteger(index)||index<0||index>maxFrame||index<=previous)
     throw fail("Luma keyframe indexes must be unique, strictly increasing output-frame positions within the selected duration.","LUMA_FILE_INPUT_INVALID",400);
    previous=index;
   }
  }else if(input.keyframeIndexes!==undefined){
   throw fail("Luma keyframe indexes require matching private keyframe assets.","LUMA_FILE_INPUT_INVALID",400);
  }
  if(input.sourceVideoAssetId){
   const maxFrameIndex=Array.isArray(input.editKeyframeIndexes)&&input.editKeyframeIndexes.length?Math.max(...input.editKeyframeIndexes):undefined;
   const file=await prepareAsset({ownerId,projectId,assetId:input.sourceVideoAssetId,purpose:"input",probeVideoSource:operation==="edit",maxFrameIndex,maxSourceDurationSeconds:operation==="edit"?Number(input.durationSeconds):undefined});
   resolved.sourceVideo={file_id:file.fileId};
   if(file.sourceFrameCount!==undefined){resolved.sourceFrameCount=file.sourceFrameCount;resolved.sourceDurationSeconds=file.sourceDurationSeconds;}
  }else if(plain(input.sourceVideo)&&input.sourceVideo.assetId){
   const maxFrameIndex=Array.isArray(input.editKeyframeIndexes)&&input.editKeyframeIndexes.length?Math.max(...input.editKeyframeIndexes):undefined;
   const file=await prepareAsset({ownerId,projectId,assetId:input.sourceVideo.assetId,purpose:"input",probeVideoSource:operation==="edit",maxFrameIndex,maxSourceDurationSeconds:operation==="edit"?Number(input.durationSeconds):undefined});
   resolved.sourceVideo={file_id:file.fileId};
   if(file.sourceFrameCount!==undefined){resolved.sourceFrameCount=file.sourceFrameCount;resolved.sourceDurationSeconds=file.sourceDurationSeconds;}
  }else if(plain(input.sourceVideo)&&input.sourceVideo.file_id){
   throw fail("Caller-supplied Luma file IDs are not accepted; use an owner-scoped private asset ID.","LUMA_FILE_UNSCOPED_REFERENCE",403);
  }else if(plain(input.source)&&input.source.file_id){
   throw fail("Caller-supplied Luma file IDs are not accepted; use an owner-scoped private asset ID.","LUMA_FILE_UNSCOPED_REFERENCE",403);
  }else if(plain(input.source)&&input.source.assetId){
   const maxFrameIndex=Array.isArray(input.editKeyframeIndexes)&&input.editKeyframeIndexes.length?Math.max(...input.editKeyframeIndexes):undefined;
   const file=await prepareAsset({ownerId,projectId,assetId:input.source.assetId,purpose:"input",probeVideoSource:operation==="edit",maxFrameIndex,maxSourceDurationSeconds:operation==="edit"?Number(input.durationSeconds):undefined});
   resolved.sourceVideo={file_id:file.fileId};
   if(file.sourceFrameCount!==undefined){resolved.sourceFrameCount=file.sourceFrameCount;resolved.sourceDurationSeconds=file.sourceDurationSeconds;}
  }
  if(input.startFrameAssetId){
   const file=await prepareAsset({ownerId,projectId,assetId:input.startFrameAssetId,purpose:"reference"});
   resolved.startFrame={file_id:file.fileId};
  }
  if(input.endFrameAssetId){
   const file=await prepareAsset({ownerId,projectId,assetId:input.endFrameAssetId,purpose:"reference"});
   resolved.endFrame={file_id:file.fileId};
  }
  if(keyframeAssetIds!==undefined){
   const files=await Promise.all(keyframeAssetIds.map(assetId=>prepareAsset({ownerId,projectId,assetId,purpose:"reference"})));
   resolved.keyframes=files.map(file=>({file_id:file.fileId}));
   resolved.keyframeIndexes=[...input.keyframeIndexes];
  }
  if(editKeyframeAssetIds!==undefined){
   const files=await Promise.all(editKeyframeAssetIds.map(assetId=>prepareAsset({ownerId,projectId,assetId,purpose:"reference"})));
   resolved.editKeyframes=files.map(file=>({file_id:file.fileId}));
   resolved.editKeyframeIndexes=[...input.editKeyframeIndexes];
  }
  for(const field of ["startFrame","endFrame"]){
   if(plain(input[field])&&input[field].file_id)throw fail("Caller-supplied Luma file IDs are not accepted; use an owner-scoped private asset ID.","LUMA_FILE_UNSCOPED_REFERENCE",403);
  }
  if(Array.isArray(input.keyframes)&&input.keyframes.some(frame=>plain(frame)&&frame.file_id))throw fail("Caller-supplied Luma file IDs are not accepted; use owner-scoped private asset IDs.","LUMA_FILE_UNSCOPED_REFERENCE",403);
  if(Array.isArray(input.editKeyframes)&&input.editKeyframes.some(frame=>plain(frame)&&frame.file_id))throw fail("Caller-supplied Luma edit keyframe file IDs are not accepted; use owner-scoped private asset IDs.","LUMA_FILE_UNSCOPED_REFERENCE",403);
  return resolved;
 }

 async function deleteAsset({ownerId,projectId=null,assetId,purpose="input"}={}){
  const record=await repository.getFileByAsset({ownerId,projectId,assetId,purpose});
  if(!record)return {deleted:false,reason:"not_found"};
  if(record.state==="DELETED")return {deleted:true,fileId:record.provider_file_id};
  await adapter.deleteFile(record.provider_file_id);
  await repository.upsertFile({ownerId,projectId:record.project_id||null,assetId,mimeType:record.mime_type,byteSize:Number(record.byte_size),sha256:record.sha256,purpose,providerFileId:record.provider_file_id,state:"DELETED",deletedAt:new Date(now()).toISOString()});
  return {deleted:true,fileId:record.provider_file_id};
 }

 return Object.freeze({prepareAsset,probeSourceAsset,resolveInput,deleteAsset});
}
