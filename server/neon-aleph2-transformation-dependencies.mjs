import { createHash } from "node:crypto";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
const fail=(message,code)=>Object.assign(new Error(message),{code});
const mediaType=asset=>String(asset?.mediaType||asset?.media_type||"").toLowerCase();
const getPrivateAsset=(assets,args)=>typeof assets.getPrivate==="function"?assets.getPrivate(args):assets.get(args);

function requireScope(ownerId,projectId){
 if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||"")))throw fail("Aleph 2.0 media scope requires owner and project UUIDs.","VIDEO_TRANSFORM_SOURCE_INVALID");
}

function allowedCapabilities(capabilities){
 const operations=["vehicle_replace","wardrobe_replace","wardrobe_transform","object_replace","background_replace","person_replace","style_transfer","visual_restyle","object_remove","relight"];
 const preserves=["camera_motion","timing","composition","source_audio"];
 const result=capabilities||{operations,preserves,maxDurationSeconds:30,maxKeyframes:5};
 if(!Array.isArray(result.operations)||!result.operations.length||
    result.operations.some(value=>!operations.includes(value))||
    new Set(result.operations).size!==result.operations.length||
    !Array.isArray(result.preserves)||!result.preserves.length||
    result.preserves.some(value=>!preserves.includes(value))||
    new Set(result.preserves).size!==result.preserves.length||
    result.maxDurationSeconds!==30||result.maxKeyframes!==5){
  throw new Error("Aleph 2.0 capability profile must be an explicit bounded subset of verified transformation contracts.");
 }
 return Object.freeze({...result,operations:Object.freeze([...result.operations]),preserves:Object.freeze([...result.preserves])});
}

/**
 * Compose the real Aleph 2.0 adapter with owner-scoped private source reads,
 * durable private output verification and objective ffprobe QA evidence.
 * Provider calls remain disabled until the caller supplies an explicitly
 * enabled Runway adapter; construction itself performs no network requests.
 */
export function createNeonAleph2TransformationDependencies({
 assets,sourceResolver,storage,adapter,authorizeJob,authorizeSubmit,capabilities=null
}={}){
 if(!assets||typeof assets.get!=="function"||typeof assets.softDelete!=="function"||typeof storage?.verifyObject!=="function"||
    typeof sourceResolver?.prepare!=="function"||typeof sourceResolver?.resolveMetadata!=="function"||
    typeof sourceResolver?.verifyReadable!=="function"||typeof sourceResolver?.checkReadiness!=="function"){
  throw new Error("Aleph 2.0 composition requires the authorized private asset repository and probed source resolver.");
 }
 if(!adapter||adapter.id!=="runway:aleph2"||typeof adapter.submit!=="function"||
    typeof adapter.poll!=="function"||typeof adapter.download!=="function"||typeof adapter.preflight!=="function"||
    typeof adapter.resolveActualCost!=="function")throw new Error("Aleph 2.0 composition requires the complete governed transformation adapter.");
 if(typeof authorizeJob!=="function"||typeof authorizeSubmit!=="function"||authorizeSubmit===authorizeJob)
  throw new Error("Aleph 2.0 composition requires distinct owner/project job and provider-submission authorization boundaries.");
 const declared=allowedCapabilities(capabilities);

 const mediaIO=Object.freeze({
  async prepareInput({ownerId,projectId,sourceAssetId,referenceAssetIds=[],keyframes=[]}={}){
   requireScope(ownerId,projectId);
   if(!UUID.test(String(sourceAssetId||""))||!Array.isArray(referenceAssetIds)||referenceAssetIds.length>0||!Array.isArray(keyframes)||keyframes.length>5)
    throw fail("Aleph 2.0 requires one source video and at most five timestamped keyframes; generic reference assets are unsupported.","VIDEO_TRANSFORM_SOURCE_INVALID");
   if(await authorizeJob({ownerId,projectId,operation:"prepare_private_input"})!==true)
    throw fail("Aleph 2.0 source authorization was denied.","VIDEO_TENANT_AUTHORIZATION_DENIED");
   const sourceAsset=await getPrivateAsset(assets,{ownerId,assetId:sourceAssetId});
   if(!sourceAsset||sourceAsset.id!==sourceAssetId||sourceAsset.ownerId!==ownerId||
      (sourceAsset.projectId||null)!==projectId||sourceAsset.storageBucket!=="executive-visuals-media"||
      !mediaType(sourceAsset).startsWith("video/")||!Number.isSafeInteger(sourceAsset.size)||sourceAsset.size<1||
      !HASH.test(String(sourceAsset.sha256||""))){
    throw fail("Aleph 2.0 source video is not a verified owner/project-scoped private asset.","VIDEO_TRANSFORM_SOURCE_INVALID");
   }
   const normalizedFrames=keyframes.map(frame=>{
    if(!UUID.test(String(frame?.assetId||""))||!Number.isFinite(frame.at)||frame.at<0||frame.at>30)
     throw fail("Aleph 2.0 keyframe identity or timestamp is invalid.","VIDEO_TRANSFORM_KEYFRAME_PREPARATION_FAILED");
    return {assetId:frame.assetId,at:frame.at};
   });
   if(normalizedFrames.some((frame,index)=>index>0&&frame.at<=normalizedFrames[index-1].at))
    throw fail("Aleph 2.0 keyframes must be strictly increasing.","VIDEO_TRANSFORM_KEYFRAME_PREPARATION_FAILED");
   const prepared=await sourceResolver.prepare({
    provider:"runway",model:"aleph2",operation:"video-to-video",projectId,
    sourceVideoAssetId:sourceAssetId,keyframes:normalizedFrames
   },{job:{owner_id:ownerId,project_id:projectId}});
   if(!prepared?.sourceVideo?.buffer||!(prepared.sourceVideo.buffer instanceof Uint8Array)||
      !prepared.sourceMetadata||!Number.isFinite(prepared.sourceMetadata.durationSeconds)||
      !Number.isFinite(prepared.sourceMetadata.frameRate)||!Number.isInteger(prepared.sourceMetadata.width)||
      !Number.isInteger(prepared.sourceMetadata.height)){
    throw fail("Aleph 2.0 source bytes and ffprobe metadata are incomplete.","VIDEO_TRANSFORM_SOURCE_INVALID");
   }
   const sourceBytes=Buffer.from(prepared.sourceVideo.buffer);
   if(sourceBytes.length!==sourceAsset.size||createHash("sha256").update(sourceBytes).digest("hex")!==String(sourceAsset.sha256).toLowerCase())
    throw fail("Aleph 2.0 source bytes do not match the private asset size and SHA-256 receipt.","VIDEO_INPUT_ASSET_INTEGRITY_FAILED");
   const frames=[];
   for(let index=0;index<normalizedFrames.length;index++){
    const requested=normalizedFrames[index],resolved=prepared.keyframes?.[index];
    const asset=await getPrivateAsset(assets,{ownerId,assetId:requested.assetId});
    if(!asset||asset.id!==requested.assetId||asset.ownerId!==ownerId||
       (asset.projectId||null)!==projectId||asset.storageBucket!=="executive-visuals-media"||
       !mediaType(asset).startsWith("image/")||!resolved?.buffer||!(resolved.buffer instanceof Uint8Array)||
       resolved.at!==requested.at||resolved.buffer.byteLength!==asset.size||
       createHash("sha256").update(Buffer.from(resolved.buffer)).digest("hex")!==String(asset.sha256||"").toLowerCase()){
     throw fail("Aleph 2.0 keyframe bytes failed owner/project identity validation.","VIDEO_TRANSFORM_KEYFRAME_PREPARATION_FAILED");
    }
    frames.push(Object.freeze({assetId:requested.assetId,ownerId,projectId,mediaType:mediaType(asset),
     buffer:resolved.buffer,filename:resolved.filename,mimeType:resolved.mimeType,at:requested.at}));
   }
   const scopedSource=Object.freeze({...sourceAsset,media_type:mediaType(sourceAsset),durationSeconds:prepared.sourceMetadata.durationSeconds});
   return Object.freeze({sourceAsset:scopedSource,sourceMetadata:prepared.sourceMetadata,
    sourceVideo:prepared.sourceVideo,keyframes:Object.freeze(frames),providerPrepared:prepared});
  },
  async publish({ownerId,projectId,output,idempotencyKey,metadata={}}={}){
   requireScope(ownerId,projectId);
   if(typeof idempotencyKey!=="string"||!UUID.test(idempotencyKey)||!output||
      !Array.isArray(output.privateObjects)||output.privateObjects.length!==1||
      !metadata||metadata.taskId!==idempotencyKey||!UUID.test(String(metadata.transformationPlanId||""))||
      !UUID.test(String(metadata.providerTaskId||""))||!HASH.test(String(metadata.requestHash||""))||
      typeof metadata.qaEvidenceId!=="string"||!metadata.qaEvidenceId.startsWith("sha256:")||
      typeof metadata.costEvidenceId!=="string"||!metadata.costEvidenceId.startsWith("runway-task-cost:"))
    throw fail("Aleph 2.0 publication requires one verified private output object and a durable idempotency key.","VIDEO_TRANSFORM_PUBLICATION_INVALID");
   if(await authorizeJob({ownerId,projectId,operation:"publish_private_output"})!==true)
    throw fail("Aleph 2.0 output publication authorization was denied.","VIDEO_TENANT_AUTHORIZATION_DENIED");
   const object=output.privateObjects[0];
   if(!object||object.private!==true||object.ownerId!==ownerId||object.projectId!==projectId||
      !UUID.test(String(object.assetId||""))||
      typeof object.objectPath!=="string"||!object.objectPath.startsWith(projectId+"/"+object.assetId+"/")||
      mediaType({mediaType:object.mediaType})!=="video/mp4"||
      !Number.isSafeInteger(object.byteSize)||object.byteSize<1||!HASH.test(String(object.sha256||""))){
    throw fail("Aleph 2.0 output object receipt is not private or tenant-scoped.","VIDEO_TRANSFORM_PUBLICATION_INVALID");
   }
   const stored=await getPrivateAsset(assets,{ownerId,assetId:object.assetId});
   if(!stored||stored.id!==object.assetId||stored.ownerId!==ownerId||stored.projectId!==projectId||
      stored.storageBucket!=="executive-visuals-media"||stored.objectPath!==object.objectPath||
      stored.size!==object.byteSize||stored.sha256!==object.sha256||mediaType(stored)!==mediaType({mediaType:object.mediaType})||
      stored.metadata?.provider!=="runway"||stored.metadata?.model!=="aleph2"||
      stored.metadata?.providerTaskId!==metadata.providerTaskId||stored.metadata?.validated!==true||stored.metadata?.outputIndex!==0){
    throw fail("Aleph 2.0 private output could not be verified against durable asset metadata.","VIDEO_TRANSFORM_PUBLICATION_INVALID");
   }
   const storageReceipt=await storage.verifyObject(object.objectPath,{expectedSize:object.byteSize,expectedSha256:object.sha256,contentType:object.mediaType});
   if(!storageReceipt||storageReceipt.bucket!=="executive-visuals-media"||storageReceipt.path!==object.objectPath||
      storageReceipt.size!==object.byteSize||storageReceipt.sha256!==object.sha256||storageReceipt.contentType!==object.mediaType)
    throw fail("Aleph 2.0 private output object failed physical storage verification.","VIDEO_TRANSFORM_PUBLICATION_INVALID");
   return Object.freeze({id:stored.id,ownerId,projectId,private:true,
    idempotencyKey,sha256:stored.sha256,byteSize:stored.size,mediaType:mediaType(stored),
    transformationPlanId:metadata.transformationPlanId,providerTaskId:metadata.providerTaskId,
    requestHash:metadata.requestHash,qaEvidenceId:metadata.qaEvidenceId,costEvidenceId:metadata.costEvidenceId});
  },
  async discardUnpublished({ownerId,projectId,output,providerTaskId,reason="unpublished"}={}){
   requireScope(ownerId,projectId);
   if(!UUID.test(String(providerTaskId||""))||!output||
      !Array.isArray(output.privateObjects)||output.privateObjects.length!==1)
    throw fail("Aleph 2.0 cleanup requires the exact provider task and one private output receipt.","VIDEO_TRANSFORM_OUTPUT_CLEANUP_INVALID");
   const object=output.privateObjects[0];
   if(!object||object.private!==true||object.ownerId!==ownerId||object.projectId!==projectId||
      !UUID.test(String(object.assetId||""))||object.objectPath!==projectId+"/"+object.assetId+"/original.mp4"||
      object.mediaType!=="video/mp4")
    throw fail("Aleph 2.0 cleanup refused an output outside the exact private project scope.","VIDEO_TRANSFORM_OUTPUT_CLEANUP_INVALID");
   const stored=await getPrivateAsset(assets,{ownerId,assetId:object.assetId});
   if(!stored||stored.id!==object.assetId||stored.ownerId!==ownerId||stored.projectId!==projectId||
      stored.storageBucket!=="executive-visuals-media"||stored.objectPath!==object.objectPath||
      stored.metadata?.provider!=="runway"||stored.metadata?.model!=="aleph2"||
      stored.metadata?.providerTaskId!==providerTaskId||stored.metadata?.validated!==true||
      stored.metadata?.outputIndex!==0)
    throw fail("Aleph 2.0 cleanup refused an asset without the matching validated provider task receipt.","VIDEO_TRANSFORM_OUTPUT_CLEANUP_INVALID");
   const removed=await assets.softDelete({ownerId,assetId:object.assetId});
   const cleanupConfirmed=removed?.storageRemoved===true||
    (removed?.cleanupPending===true&&removed?.cleanupRecordFailed!==true);
   if(!removed||removed.id!==object.assetId||removed.deleted!==true||!cleanupConfirmed)
    throw fail("Aleph 2.0 unpublished output was tombstoned but neither physically removed nor durably queued for cleanup.","VIDEO_TRANSFORM_OUTPUT_CLEANUP_FAILED");
   return Object.freeze({assetId:object.assetId,deleted:true,storageRemoved:removed.storageRemoved===true,
    cleanupPending:removed.storageRemoved!==true&&removed.cleanupPending===true,reason:String(reason).slice(0,80)});
  }
 });

 const visualQa=Object.freeze({
  async inspect({request,source,output,ownerId,projectId}={}){
   requireScope(ownerId,projectId);
   if(!source||source.ownerId!==ownerId||source.projectId!==projectId||
      !output||!Array.isArray(output.privateObjects)||output.privateObjects.length!==1||
      output.privateObjects[0]?.ownerId!==ownerId||output.privateObjects[0]?.projectId!==projectId){
    return Object.freeze({passed:false,reason:"tenant_scope_invalid"});
   }
   if(await authorizeJob({ownerId,projectId,operation:"visual_qa"})!==true)
    throw fail("Aleph 2.0 QA authorization was denied.","VIDEO_TENANT_AUTHORIZATION_DENIED");
   const outputId=output.privateObjects[0].assetId;
   const [sourceMetadata,outputMetadata,decodeResult]=await Promise.all([
    sourceResolver.resolveMetadata({ownerId,projectId,assetId:source.id}),
    sourceResolver.resolveMetadata({ownerId,projectId,assetId:outputId}),
    typeof sourceResolver.verifyReadable==="function"
     ?sourceResolver.verifyReadable({ownerId,projectId,assetId:outputId}).catch(error=>({passed:false,assetId:outputId,
       method:"ffmpeg-full-stream-decode",code:String(error?.code||"FFMPEG_DECODE_FAILED").slice(0,80)}))
     :Promise.resolve({passed:false,assetId:outputId,method:"ffmpeg-full-stream-decode",code:"DECODER_VERIFICATION_UNAVAILABLE"})
   ]);
   const sourceDuration=Number(sourceMetadata.durationSeconds),outputDuration=Number(outputMetadata.durationSeconds);
   const frameTolerance=Math.max(0.5,2/Math.max(1,Number(sourceMetadata.frameRate)||1));
   const checks={
    sourceProbed:Number.isFinite(sourceDuration)&&sourceDuration>=2&&sourceDuration<=30,
    outputProbed:Number.isFinite(outputDuration)&&outputDuration>=2&&outputDuration<=30,
    durationPreserved:Number.isFinite(sourceDuration)&&Number.isFinite(outputDuration)&&Math.abs(sourceDuration-outputDuration)<=frameTolerance,
    dimensionsPreserved:sourceMetadata.width===outputMetadata.width&&sourceMetadata.height===outputMetadata.height,
    outputWithin1080p:Number.isInteger(outputMetadata.width)&&Number.isInteger(outputMetadata.height)&&
      Math.max(outputMetadata.width,outputMetadata.height)<=1920&&outputMetadata.width*outputMetadata.height<=1920*1080,
    frameRateSupported:Number.isFinite(outputMetadata.frameRate)&&outputMetadata.frameRate>0&&outputMetadata.frameRate<=30,
    sourceFrameRateSupported:Number.isFinite(sourceMetadata.frameRate)&&sourceMetadata.frameRate>0&&sourceMetadata.frameRate<=30,
    frameCountValid:Number.isSafeInteger(outputMetadata.frameCount)&&outputMetadata.frameCount>0,
    audioPreserved:Number.isSafeInteger(sourceMetadata.audioStreamCount)&&
      (sourceMetadata.audioStreamCount===0||Number.isSafeInteger(outputMetadata.audioStreamCount)&&outputMetadata.audioStreamCount>0),
    outputReadable:decodeResult?.passed===true&&decodeResult.assetId===outputId&&decodeResult.method==="ffmpeg-full-stream-decode"
   };
   const unknownChecks=[];
   if(!Number.isFinite(sourceDuration))unknownChecks.push("sourceDuration");
   if(!Number.isFinite(outputDuration))unknownChecks.push("outputDuration");
   if(!Number.isInteger(sourceMetadata.width)||!Number.isInteger(sourceMetadata.height))unknownChecks.push("sourceDimensions");
   if(!Number.isInteger(outputMetadata.width)||!Number.isInteger(outputMetadata.height))unknownChecks.push("outputDimensions");
   if(!Number.isFinite(sourceMetadata.frameRate))unknownChecks.push("sourceFrameRate");
   if(!Number.isFinite(outputMetadata.frameRate))unknownChecks.push("outputFrameRate");
   if(!Number.isSafeInteger(outputMetadata.frameCount))unknownChecks.push("outputFrameCount");
   if(!Number.isSafeInteger(sourceMetadata.audioStreamCount))unknownChecks.push("sourceAudioStreamCount");
   if(!Number.isSafeInteger(outputMetadata.audioStreamCount))unknownChecks.push("outputAudioStreamCount");
   const evidence={provider:"runway",model:"aleph2",sourceAssetId:source.id,outputAssetId:outputId,
    requestId:request?.requestId||null,checks,unknownChecks:Object.freeze(unknownChecks),source:{durationSeconds:sourceDuration,width:sourceMetadata.width,
     height:sourceMetadata.height,frameRate:sourceMetadata.frameRate,audioStreamCount:sourceMetadata.audioStreamCount??null},
    output:{durationSeconds:outputDuration,width:outputMetadata.width,height:outputMetadata.height,
     frameRate:outputMetadata.frameRate,frameCount:outputMetadata.frameCount,audioStreamCount:outputMetadata.audioStreamCount??null},
    decode:{passed:decodeResult?.passed===true,method:decodeResult?.method||"ffmpeg-full-stream-decode",
     warningCount:Number.isSafeInteger(decodeResult?.warningCount)?decodeResult.warningCount:null,
     warnings:Array.isArray(decodeResult?.warnings)?decodeResult.warnings.slice(0,10):[],
     stderrSha256:HASH.test(String(decodeResult?.stderrSha256||""))?decodeResult.stderrSha256:null,
     code:decodeResult?.code||null}};
   const evidenceId="sha256:"+createHash("sha256").update(JSON.stringify(evidence)).digest("hex");
   return Object.freeze({passed:Object.values(checks).every(value=>value===true),evidenceId,
    metadata:Object.freeze(evidence),qaType:"technical-media-integrity"});
  }
 });

 const registry=Object.freeze({[adapter.id]:Object.freeze({...adapter,capabilities:declared})});
 const resolveActualCost=async({adapterId,...context}={})=>{
  const selected=registry[adapterId];
  if(typeof selected?.resolveActualCost!=="function")throw fail("Aleph 2.0 actual-cost resolver is unavailable.","VIDEO_TRANSFORM_COST_UNVERIFIED");
  return selected.resolveActualCost(context);
 };
 const preflight=async({adapterId,...context}={})=>{
  const selected=registry[adapterId];
  if(typeof selected?.preflight!=="function")throw fail("Aleph 2.0 pricing preflight is unavailable.","VIDEO_TRANSFORM_PREFLIGHT_REJECTED");
  return selected.preflight({...context,adapterId});
 };
 const checkReadiness=async()=>{
  const result=await sourceResolver.checkReadiness();
  if(result?.ready!==true||result.ffprobe!==true||result.ffmpeg!==true)
   throw fail("Aleph 2.0 requires working FFprobe and FFmpeg executables before worker startup.","VIDEO_MEDIA_TOOLCHAIN_UNAVAILABLE");
  return Object.freeze({ready:true,ffprobe:true,ffmpeg:true});
 };
 return Object.freeze({adapters:Object.freeze(Object.values(registry)),mediaIO,visualQa,
  resolveActualCost,preflight,authorizeJob,authorizeSubmit,checkReadiness,workerId:null,
  readiness:Object.freeze({provider:"runway",model:"aleph2",source:"owner-scoped-private-assets",
   output:"private-asset-registration",qa:"ffprobe-plus-ffmpeg-full-decode",billing:"terminal-task-cost"})});
}
