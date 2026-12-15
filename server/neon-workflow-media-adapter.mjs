const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const blocked=(message,code)=>Object.assign(new Error(message),{code,blocked:true});

const NODE_JOB_TYPES=Object.freeze({
  "utility.frame-extract":"media.thumbnail",
  "video.extract-frame":"media.thumbnail",
  "utility.audio-extract":"media.audio_extract",
  "video.extract-audio":"media.audio_extract",
  "video.replace-audio":"media.audio_replace",
  "utility.convert":"media.transcode",
  "utility.compress":"media.transcode",
  "media.convert":"media.transcode",
  "media.compress":"media.transcode",
  "media.audio-clean":"media.audio-clean",
  "media.audio-master":"media.audio-master",
  "media.denoise":"media.denoise",
  "media.color":"media.color",
  "media.resize":"media.resize",
  "video.resize":"media.resize",
  "media.interpolate":"media.interpolate",
  "media.upscale":"media.upscale"
});
const FORBIDDEN_INPUT_KEY=/(?:path|url|uri|token|secret|credential|authorization|bucket|endpoint|command|args)/i;

function scope(job,run){
  const ownerId=job?.owner_id,projectId=job?.project_id;
  if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||
     run?.ownerId!==ownerId||run?.projectId!==projectId){
    throw blocked("Media workflow requires matching immutable job/run tenant scope.","WORKFLOW_TENANT_SCOPE_MISMATCH");
  }
  return {ownerId,projectId};
}
function safeOptions(config){
  const result={};
  for(const [key,value] of Object.entries(config||{})){
    if(key==="sourceAssetId"||key==="replacementAudioAssetId"||FORBIDDEN_INPUT_KEY.test(key))continue;
    if(value===null||["string","number","boolean"].includes(typeof value)||Array.isArray(value)||object(value))result[key]=value;
  }
  return result;
}

/**
 * Bridges Neon workflow media nodes to the existing cloud FFmpeg executor.
 * The injected settlement callback is mandatory: local processing is not
 * marked complete until its measured compute charge is durably reconciled.
 */
export function createNeonWorkflowMediaAdapter({executeMediaJob,settleMediaJob,assets}={}){
  if(typeof executeMediaJob!=="function")throw new TypeError("Neon workflow media adapter requires the lease-aware cloud media executor.");
  if(typeof settleMediaJob!=="function")throw new TypeError("Neon workflow media adapter requires durable compute-cost settlement.");
  if(!assets||typeof assets.get!=="function")throw new TypeError("Neon workflow media adapter requires the tenant-scoped PostgreSQL asset repository.");
  return Object.freeze({
    provider:"ffmpeg",
    supported:true,
    supportedKinds:Object.freeze(Object.keys(NODE_JOB_TYPES)),
    async execute({node,values={},job,run,signal,assertLease=async()=>true,onProgress=()=>{}}={}){
      if(!object(node)||typeof node.id!=="string"||!node.id.trim())throw blocked("Media workflow node identity is invalid.","WORKFLOW_NODE_INVALID");
      const jobType=NODE_JOB_TYPES[node.kind];
      if(!jobType)throw blocked("This media node has no verified cloud-media operation mapping.","WORKFLOW_MEDIA_OPERATION_UNSUPPORTED");
      const {ownerId,projectId}=scope(job,run);
      const config=object(node.config)?node.config:{};
      const sourceAssetId=config.sourceAssetId??config.assetId??values.sourceAssetId??values.assetId??values.asset??values.media??values.video??values.audio??values.input;
      if(typeof sourceAssetId!=="string"||!UUID.test(sourceAssetId))throw blocked("Media operations require a saved private source asset ID.","WORKFLOW_MEDIA_SOURCE_ASSET_REQUIRED");
      const sourceAsset=await assets.get({assetId:sourceAssetId,ownerId,projectId});
      if(!sourceAsset||sourceAsset.ownerId!==ownerId||sourceAsset.projectId!==projectId||sourceAsset.state!=="ready")
        throw blocked("Media source asset is not ready in the claimed owner/project scope.","WORKFLOW_MEDIA_SOURCE_ASSET_NOT_FOUND");
      const input={...safeOptions(config),sourceAssetId};
      if(jobType==="media.audio_replace"){
        const replacementAudioAssetId=config.replacementAudioAssetId??values.replacementAudioAssetId??values.replacementAudio;
        if(typeof replacementAudioAssetId!=="string"||!UUID.test(replacementAudioAssetId)||replacementAudioAssetId===sourceAssetId)
          throw blocked("Soundtrack replacement requires a distinct authorized private audio asset.","WORKFLOW_MEDIA_REPLACEMENT_ASSET_REQUIRED");
        const replacementAsset=await assets.get({assetId:replacementAudioAssetId,ownerId,projectId});
        if(!replacementAsset||replacementAsset.ownerId!==ownerId||replacementAsset.projectId!==projectId||replacementAsset.state!=="ready"||!String(replacementAsset.mediaType||"").startsWith("audio/"))
          throw blocked("Replacement soundtrack must be a ready private audio asset in the same owner/project scope.","WORKFLOW_MEDIA_REPLACEMENT_ASSET_NOT_FOUND");
        input.replacementAudioAssetId=replacementAudioAssetId;
      }
      if(signal?.aborted)throw blocked("Media workflow was cancelled before processing.","WORKFLOW_CANCELLED");
      await assertLease();
      const mediaJob={
        id:String(job.id)+":"+String(run.id)+":"+node.id,
        owner_id:ownerId,
        project_id:projectId,
        job_type:jobType,
        input:JSON.stringify(input),
        lease_owner:job.lease_owner,
        lease_token:job.lease_token
      };
      const result=await executeMediaJob({job:mediaJob,signal,assertLease,onProgress});
      if(!object(result)||!object(result.outputAsset))throw blocked("Cloud media executor did not publish a verified private output asset.","WORKFLOW_MEDIA_OUTPUT_UNVERIFIED");
      const asset=result.outputAsset;
      const assetId=asset.id??asset.assetId;
      const byteSize=Number(asset.byteSize??asset.size);
      if(!UUID.test(String(assetId||""))||!Number.isSafeInteger(byteSize)||byteSize<1||
         typeof asset.sha256!=="string"||!/^[a-f0-9]{64}$/i.test(asset.sha256)||
         typeof asset.mediaType!=="string"||!asset.mediaType.includes("/")){
        throw blocked("Cloud media output asset is missing its immutable identity, size, media type or checksum.","WORKFLOW_MEDIA_OUTPUT_UNVERIFIED");
      }
      await assertLease();
      if(signal?.aborted)throw blocked("Media workflow was cancelled before compute settlement.","WORKFLOW_CANCELLED");
      const settlement=await settleMediaJob({job:mediaJob,sourceAssetId,outputAsset:asset,result,ownerId,projectId,run,node,signal,assertLease});
      if(!object(settlement)||settlement.settled!==true||!Number.isFinite(settlement.actualAmount)||settlement.actualAmount<0||
         settlement.currency!=="USD"||typeof settlement.evidenceId!=="string"||!settlement.evidenceId.trim()||
         typeof settlement.evidenceReference!=="string"||!settlement.evidenceReference.trim()){
        throw blocked("Media output was published but its measured compute cost was not durably settled.","WORKFLOW_MEDIA_SETTLEMENT_UNVERIFIED");
      }
      await assertLease();
      return Object.freeze({
        provider:"ffmpeg",model:"cloud-media",operation:jobType,sourceAssetId,
        assetIds:Object.freeze([assetId]),assetId,mediaType:asset.mediaType,sha256:asset.sha256,byteSize,
        actualAmount:settlement.actualAmount,currency:"USD",settled:true,
        evidenceId:settlement.evidenceId,evidenceReference:settlement.evidenceReference,
        evidenceType:"media_compute_receipt",processing:result.processing||null,
        c2paPreservation:result.c2paPreservation||null
      });
    }
  });
}
