import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createCloudAssetAuthorizer } from "./cloud-asset-auth.mjs";
import { createCloudMediaAssetIO } from "./cloud-media-io.mjs";
import { createRunwayCloudVideoAdapter } from "./runway-cloud-video-adapter.mjs";
import { createRunwayTaskActualCostResolver } from "./runway-task-actual-cost-resolver.mjs";
import { createRunwayAleph2InputResolver, createRunwayAleph2TransformationAdapter } from "./runway-aleph2-transformation-adapter.mjs";
import { createCloudAssetService } from "./cloud-asset-service.mjs";
import { createFfprobeVideoOutputValidator, createPrivateVideoOutputIngestor } from "./private-video-output-ingestion.mjs";
import { createFalVideoProviderAdapter } from "./fal-video-provider-registration.mjs";
import { createRunwayModelRouterVideoAdapter } from "./runway-model-router-video-adapter.mjs";
import { createRunwaySourceAssetResolver } from "./runway-source-asset-resolver.mjs";
import { createNeonObjectStorage } from "./neon-object-storage.mjs";
import { resolveNeonStagingIdentity } from "./neon-staging-identity.mjs";

/**
 * Build the production-shaped Neon staging provider registry.
 *
 * FAL uses its exact-model billing ledger. Runway Model Router uses the
 * completed task's realized cost.credits receipt and durably records the
 * selected model in submission metadata. Both share the same owner-scoped
 * private source resolver and hardened output ingestion. Construction performs
 * no provider or storage requests.
 */
export function createNeonStagingProviderAdapters({
  env = process.env,
  fetchImpl = globalThis.fetch,
  storage = null,
  ffprobePath = env.FFPROBE_PATH || "ffprobe",
  allowedOutputHosts = ["fal.media", "*.fal.media"],
  maxBytesPerOutput = 250 * 1024 * 1024,
  maxTotalBytes = 500 * 1024 * 1024,
  timeoutMs = 30000
} = {}) {
  if (env.NEON_STAGING_RUNTIME_ENABLED !== "true") {
    throw new Error("Neon staging provider adapters require the explicitly enabled staging runtime.");
  }
  resolveNeonStagingIdentity({ env });
  if (env.CLOUD_VIDEO_WORKER_ENABLED !== "true" ||
      env.VIDEO_GATEWAY_ENABLED !== "true" ||
      env.VIDEO_GATEWAY_ALLOW_REMOTE !== "true") {
    throw new Error("Neon video execution requires explicit worker, gateway and remote-execution gates.");
  }
  if (String(env.CLOUD_MEDIA_STORAGE_PROVIDER || "").toLowerCase() !== "neon") {
    throw new Error("Neon staging provider adapters require CLOUD_MEDIA_STORAGE_PROVIDER=neon.");
  }
  if (!env.SUPABASE_URL || !(env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY)) {
    throw new Error("Neon staging media publication requires server-side Supabase asset metadata credentials.");
  }
  if (typeof fetchImpl !== "function") throw new Error("Neon staging provider adapters require fetch.");

  const serviceRoleKey = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  const bucket = env.NEON_STORAGE_BUCKET || "executive-visuals-media";
  if (bucket !== "executive-visuals-media") {
    throw new Error("Neon staging assets must use the canonical executive-visuals-media bucket until metadata and cleanup contracts support configurable buckets.");
  }
  const falRequested = Boolean(String(env.FAL_VIDEO_MODEL || "").trim() || env.FAL_KEY || env.FAL_BILLING_KEY);
  const runwayRouterRequested = env.RUNWAY_MODEL_ROUTER_ENABLED === "true";
  const runwayAleph2TransformationRequested =
    env.NEON_VIDEO_TRANSFORMATION_WORKER_ENABLED === "true" && env.RUNWAY_ALEPH2_TRANSFORMATION_ENABLED === "true";
  let runwayOutputHosts = [];
  if (runwayRouterRequested || runwayAleph2TransformationRequested) {
    const runwayApiKey=String(env.RUNWAY_API_KEY || env.RUNWAYML_API_SECRET || "").trim();
    if (env.RUNWAY_VIDEO_ALLOW_REMOTE !== "true" || !runwayApiKey ||
        runwayRouterRequested && !String(env.RUNWAY_VIDEO_ROUTER_CONFIG || "").trim()) {
      throw new Error("Runway execution requires its explicit remote gate, server-side API key and router configuration when the model router is enabled.");
    }
    if (runwayAleph2TransformationRequested && env.RUNWAY_WORKSPACE_USAGE_ENABLED !== "true") {
      throw new Error("Aleph 2.0 transformations require RUNWAY_WORKSPACE_USAGE_ENABLED=true for authoritative per-task cost settlement.");
    }
    runwayOutputHosts = String(env.RUNWAY_OUTPUT_HOSTS || "").split(",").map(value => value.trim()).filter(Boolean);
    if (runwayOutputHosts.length < 1 || runwayOutputHosts.length > 100 ||
        runwayOutputHosts.some(host => !/^(?:\*\.)?[a-z0-9.-]{1,253}$/i.test(host))) {
      throw new Error("Runway output ingestion requires an explicit bounded RUNWAY_OUTPUT_HOSTS allowlist.");
    }
  }
  const neonStorage = storage || createNeonObjectStorage({
    endpoint: env.NEON_STORAGE_ENDPOINT,
    region: env.NEON_STORAGE_REGION,
    accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
    bucket,
    fetchImpl,
    timeoutMs,
    maxBytes: maxTotalBytes
  });
  if (neonStorage.bucket && neonStorage.bucket !== bucket) {
    throw new Error("Injected Neon storage bucket does not match the canonical asset metadata bucket.");
  }
  const authorizeAsset = createCloudAssetAuthorizer({
    url: env.SUPABASE_URL, serviceRoleKey, fetchImpl,
    timeoutMs: Math.min(timeoutMs, 8000)
  });
  const privateAssets = createCloudAssetService({
    url: env.SUPABASE_URL, serviceRoleKey, fetchImpl,
    storageProvider: "neon", neon: {
      endpoint: env.NEON_STORAGE_ENDPOINT,
      region: env.NEON_STORAGE_REGION,
      accessKeyId: env.NEON_STORAGE_ACCESS_KEY_ID,
      secretAccessKey: env.NEON_STORAGE_SECRET_ACCESS_KEY,
      bucket
    },
    storage: neonStorage, authorize: authorizeAsset,
    storageTimeoutMs: Math.min(timeoutMs, 30000),
    metadataTimeoutMs: timeoutMs,
    authorizationTimeoutMs: Math.min(timeoutMs, 8000),
    maxBytes: maxBytesPerOutput
  });
  const validateMedia = createFfprobeVideoOutputValidator({
    ffprobePath, timeoutMs: Math.min(timeoutMs, 15000)
  });
  const outputIngestor = createPrivateVideoOutputIngestor({
    assets: privateAssets.assets,
    allowedHosts: [...new Set([...allowedOutputHosts, ...runwayOutputHosts])],
    validateMedia,
    timeoutMs,
    maxBytesPerOutput,
    maxTotalBytes
  });
  const ingestOutputs = args => outputIngestor.ingest(args);
  const adapters = [];
  if (falRequested) {
    adapters.push(createFalVideoProviderAdapter({
      env, fetchImpl, ingestOutputs
    }));
  }
  if (runwayRouterRequested) {
    const sourceResolver = createRunwaySourceAssetResolver({
      assets: privateAssets.assets, fetchImpl, supabaseUrl: env.SUPABASE_URL,
      storageProvider: "neon", neonEndpoint: env.NEON_STORAGE_ENDPOINT,
      neonBucket: bucket, ffprobePath, maxBytes: maxBytesPerOutput, timeoutMs
    });
    adapters.push(createRunwayModelRouterVideoAdapter({
      configId: env.RUNWAY_VIDEO_ROUTER_CONFIG,
      apiKey: env.RUNWAY_API_KEY || env.RUNWAYML_API_SECRET,
      enabled: true, allowRemote: true, fetchImpl,
      prepareInput: sourceResolver.prepare,
      ingestOutputs, timeoutMs: Math.min(timeoutMs, 30000)
    }));
  }
  if (adapters.length < 1) {
    throw new Error("Neon staging requires at least one explicitly configured, billing-capable video provider adapter.");
  }

  const authorizeJob = async ({ ownerId, projectId, job } = {}) => {
    if (typeof ownerId !== "string" || typeof projectId !== "string" ||
        !projectId.trim() || job && (job.owner_id!==ownerId || job.project_id!==projectId)) return false;
    try {
      return await authorizeAsset({ ownerId, projectId, action: "write" }) === true;
    } catch {
      return false;
    }
  };

  let transformationDependencies=null;
  if(runwayAleph2TransformationRequested){
    const runwayApiKey=String(env.RUNWAY_API_KEY||env.RUNWAYML_API_SECRET||"").trim();
    const cloudMediaIO=createCloudMediaAssetIO({
      assets:privateAssets.assets,fetchImpl,maxBytes:Math.min(maxBytesPerOutput,200*1024*1024),timeoutMs:Math.min(timeoutMs,30000)
    });
    const runwayUsage=createRunwayTaskActualCostResolver({apiKey:runwayApiKey,enabled:true,fetchImpl});
    const prepareRunwayInput=createRunwayAleph2InputResolver();
    const runwayAdapter=createRunwayCloudVideoAdapter({
      apiKey:runwayApiKey,model:"aleph2",enabled:env.VIDEO_GATEWAY_ENABLED==="true",
      allowRemote:env.VIDEO_GATEWAY_ALLOW_REMOTE==="true"&&env.RUNWAY_VIDEO_ALLOW_REMOTE==="true",
      fetchImpl,prepareInput:prepareRunwayInput,ingestOutputs,
      resolveActualCost:runwayUsage,assertActualCostReady:()=>runwayUsage.assertAvailable()
    });
    const capabilities=Object.freeze({
      adapterId:"runway:aleph2",provider:"runway",model:"aleph2",
      operations:Object.freeze(["object_replace","background_replace","style_transfer","visual_restyle","relight"]),
      maxDurationSeconds:30,maxReferenceImages:0,maxKeyframes:5,maxWidth:1920,maxHeight:1920,maxPixels:1920*1080,maxFps:30,
      supportedOutputFormats:Object.freeze(["mp4"]),
      preserves:Object.freeze(["camera_motion","timing","composition","source_audio"])
    });
    const hostAllowed=hostname=>runwayOutputHosts.some(rule=>{
      const value=rule.toLowerCase(),host=String(hostname||"").toLowerCase();
      return value.startsWith("*.")?host.endsWith(value.slice(1))&&host!==value.slice(2):host===value;
    });
    const validateOutputUrl=async value=>{
      if(typeof value!=="string"||value.length>8192)return false;
      try{
        const url=new URL(value);
        return url.protocol==="https:"&&!url.username&&!url.password&&!url.hash&&
          (!url.port||url.port==="443")&&hostAllowed(url.hostname);
      }catch{return false;}
    };
    const adapter=createRunwayAleph2TransformationAdapter({runwayAdapter,capabilities,validateOutputUrl});
    const materializeInputs=async({ownerId,projectId,sourceAssetId,referenceAssetIds=[],keyframes=[]}={})=>{
      if(!await authorizeJob({ownerId,projectId}))throw Object.assign(new Error("Transformation source access is not authorized."),{code:"VIDEO_TRANSFORMATION_ACCESS_DENIED"});
      if(!Array.isArray(referenceAssetIds)||referenceAssetIds.length!==0)
        throw Object.assign(new Error("Aleph 2.0 currently accepts timestamped keyframes, not un-timed reference images."),{code:"RUNWAY_ALEPH2_REFERENCES_UNSUPPORTED"});
      if(!Array.isArray(keyframes)||keyframes.length>5)
        throw Object.assign(new Error("Aleph 2.0 accepts at most five timestamped keyframes."),{code:"RUNWAY_ALEPH2_KEYFRAMES_INVALID"});
      const handles=[];
      let cleaned=false;
      const cleanup=async()=>{
        if(cleaned)return;cleaned=true;
        const errors=[];
        for(const handle of handles.reverse())try{await handle.cleanup();}catch(error){errors.push(error);}
        if(errors.length)throw new AggregateError(errors,"Private transformation input cleanup failed.");
      };
      try{
        const source=await cloudMediaIO.materialize({ownerId,assetId:sourceAssetId});handles.push(source);
        const sourceAsset=source.asset;
        if(sourceAsset.ownerId!==ownerId||sourceAsset.projectId!==projectId||
           typeof sourceAsset.mediaType!=="string"||!sourceAsset.mediaType.startsWith("video/")||
           !/^[a-f0-9]{64}$/i.test(String(sourceAsset.sha256||"")))
          throw Object.assign(new Error("Transformation source asset is outside the authorized project or is not video."),{code:"RUNWAY_ALEPH2_SOURCE_SCOPE_INVALID"});
        const sourceValidation=await validateMedia({path:source.path,contentType:sourceAsset.mediaType,size:source.size});
        if(sourceValidation.valid!==true||!sourceValidation.metadata)
          throw Object.assign(new Error("FFprobe could not validate the private transformation source video."),{code:"RUNWAY_ALEPH2_SOURCE_INVALID"});
        const sourceMetadata={...sourceValidation.metadata,fps:sourceValidation.metadata.frameRate};
        if(!Number.isFinite(sourceMetadata.durationSeconds)||sourceMetadata.durationSeconds<2||sourceMetadata.durationSeconds>30||
           !Number.isFinite(sourceMetadata.fps)||sourceMetadata.fps>30||
           Math.max(sourceMetadata.width,sourceMetadata.height)>1920||sourceMetadata.width*sourceMetadata.height>1920*1080)
          throw Object.assign(new Error("Aleph 2.0 source must be 2–30 seconds, at most 30 fps and no larger than 1080p."),{code:"RUNWAY_ALEPH2_SOURCE_PROFILE_UNSUPPORTED"});
        const sourceVideo={buffer:await readFile(source.path),
          filename:String(sourceAsset.originalName||sourceAsset.name||"source.mp4").replace(/[^A-Za-z0-9._-]/g,"_").slice(0,120),
          mimeType:sourceAsset.mediaType};
        const resolvedKeyframes=[];
        let priorAt=-1;
        for(const frame of keyframes){
          if(!frame||typeof frame.assetId!=="string"||!Number.isFinite(frame.at)||frame.at<0||frame.at>=1||frame.at<=priorAt)
            throw Object.assign(new Error("Aleph 2.0 keyframes must have unique assets and strictly increasing normalized timestamps."),{code:"RUNWAY_ALEPH2_KEYFRAMES_INVALID"});
          priorAt=frame.at;
          const handle=await cloudMediaIO.materialize({ownerId,assetId:frame.assetId});handles.push(handle);
          const asset=handle.asset;
          if(asset.ownerId!==ownerId||asset.projectId!==projectId||
             !["image/jpeg","image/png","image/webp"].includes(asset.mediaType)||
             !/^[a-f0-9]{64}$/i.test(String(asset.sha256||"")))
            throw Object.assign(new Error("Aleph 2.0 keyframe assets must be private JPEG, PNG or WebP images in the same project."),{code:"RUNWAY_ALEPH2_KEYFRAME_SCOPE_INVALID"});
          resolvedKeyframes.push({assetId:asset.id,ownerId,projectId,mediaType:asset.mediaType,
            buffer:await readFile(handle.path),filename:String(asset.originalName||asset.name||"keyframe.png").replace(/[^A-Za-z0-9._-]/g,"_").slice(0,120),
            mimeType:asset.mediaType,at:frame.at});
        }
        return {sourceAsset:{...sourceAsset,media_type:sourceAsset.mediaType,metadata:sourceMetadata},
          sourceMetadata,sourceVideo,keyframes:resolvedKeyframes,cleanup};
      }catch(error){await cleanup().catch(()=>{});throw error;}
    };
    const getOutputAsset=async({ownerId,projectId,output}={})=>{
      const item=output?.privateObjects?.[0];
      if(!item||output.privateObjects.length!==1||item.private!==true||item.ownerId!==ownerId||
         item.projectId!==projectId||typeof item.assetId!=="string")
        throw Object.assign(new Error("Aleph 2.0 output is not a single private project-owned asset."),{code:"RUNWAY_ALEPH2_OUTPUT_SCOPE_INVALID"});
      const asset=await privateAssets.assets.get({ownerId,assetId:item.assetId});
      const metadata=asset?.metadata||{};
      if(!asset||asset.ownerId!==ownerId||asset.projectId!==projectId||asset.state!=="ready"||
         !String(asset.mediaType||"").startsWith("video/")||item.sha256!==asset.sha256||
         !/^[a-f0-9]{64}$/i.test(String(asset.sha256||""))||
         metadata.source!=="video-generation"||metadata.validated!==true||metadata.provider!=="runway"||
         metadata.model!=="aleph2"||metadata.providerTaskId!==output.providerTaskId)
        throw Object.assign(new Error("Aleph 2.0 output asset is not a verified private result for this exact provider task and project."),{code:"RUNWAY_ALEPH2_OUTPUT_ASSET_INVALID"});
      return {item,asset};
    };
    const mediaIO=Object.freeze({
      prepareInput:materializeInputs,
      async publish({ownerId,projectId,output}={}){
        const {asset}=await getOutputAsset({ownerId,projectId,output});
        return {id:asset.id,ownerId,projectId,private:true};
      }
    });
    const visualQa=Object.freeze({
      async inspect({source,sourceMetadata,output,ownerId,projectId}={}){
        const {item,asset}=await getOutputAsset({ownerId,projectId,output});
        const metadata=asset.metadata||{},validation=metadata.validation||{};
        const duration=Number(validation.durationSeconds),frameRate=Number(validation.frameRate);
        const sourceDuration=Number(sourceMetadata?.durationSeconds);
        const tolerance=Math.max(1,sourceDuration*0.05);
        const sourceRatio=Number(sourceMetadata?.width)/Number(sourceMetadata?.height);
        const outputRatio=Number(validation.width)/Number(validation.height);
        const passed=metadata.validated===true&&metadata.provider==="runway"&&metadata.model==="aleph2"&&
          metadata.providerTaskId===output.providerTaskId&&
          Number.isFinite(duration)&&duration>=2&&duration<=30&&
          Number.isFinite(frameRate)&&frameRate>0&&frameRate<=30&&
          Number(validation.width)>0&&Number(validation.height)>0&&
          Math.max(Number(validation.width),Number(validation.height))<=1920&&Number(validation.width)*Number(validation.height)<=1920*1080&&
          Number.isFinite(sourceRatio)&&Number.isFinite(outputRatio)&&Math.abs(outputRatio-sourceRatio)<=0.02&&
          Number.isFinite(sourceDuration)&&Math.abs(duration-sourceDuration)<=tolerance&&
          (Number(sourceMetadata?.audioStreamCount||0)===0||Number(validation.audioStreamCount||0)>0);
        if(!passed)return {passed:false,reason:"ALEPH2_OUTPUT_TECHNICAL_QA_FAILED"};
        const evidence=createHash("sha256").update(JSON.stringify({
          sourceAssetId:source?.id,sourceSha256:source?.sha256,outputAssetId:asset.id,outputSha256:asset.sha256,
          providerTaskId:output.providerTaskId,durationSeconds:duration,frameRate,width:validation.width,
          height:validation.height,audioStreamCount:validation.audioStreamCount
        })).digest("hex");
        return {passed:true,evidenceId:"ffprobe-sha256:"+evidence};
      }
    });
    const preflight=async context=>{
      const plan=context?.plan||context;
      const ownerId=context?.ownerId||plan?.ownerId,projectId=context?.projectId||plan?.projectId;
      if(!await authorizeJob({ownerId,projectId}))throw Object.assign(new Error("Transformation preflight is not authorized for this project."),{code:"VIDEO_TRANSFORMATION_ACCESS_DENIED"});
      const prepared=await mediaIO.prepareInput({ownerId,projectId,sourceAssetId:plan?.sourceAssetId,
        referenceAssetIds:plan?.referenceAssetIds||[],keyframes:plan?.keyframes||[]});
      try{return await adapter.preflight({...context,plan,requestHash:context?.requestHash||plan?.requestHash,sourceMetadata:prepared.sourceMetadata});}
      finally{await prepared.cleanup().catch(()=>{});}
    };
    transformationDependencies=Object.freeze({
      adapters:Object.freeze([adapter]),mediaIO,visualQa,authorizeJob,authorizeSubmit:authorizeJob,preflight
    });
  }

  return Object.freeze({
    adapters: Object.freeze(adapters),
    storage: neonStorage,
    assets: privateAssets.assets,
    authorizeJob,
    transformationDependencies,
    readiness: Object.freeze({
      provider: adapters.length === 1 ? adapters[0].provider : "multi-provider",
      model: adapters.length === 1 ? adapters[0].model : null,
      providers: Object.freeze(adapters.map(adapter => Object.freeze({
        provider: adapter.provider, model: adapter.model,
        billing: adapter.provider === "fal" ? "fal-task-usage" : "runway-model-router-task-cost"
      }))),
      storage: "neon-private",
      metadata: "supabase",
      transformation: transformationDependencies ? "runway-aleph2-private" : "disabled",
      transformationBilling: transformationDependencies ? "runway-workspace-task-usage" : "disabled",
      billing: adapters.length === 1
        ? (adapters[0].provider === "fal" ? "fal-task-usage" : "runway-model-router-task-cost")
        : "provider-specific-task-cost"
    })
  });
}
