import { createRunwayAleph2PreflightQuote } from "./runway-aleph2-pricing.mjs";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STATUS_MAP=Object.freeze({queued:"QUEUED",pending:"PENDING",running:"RUNNING",processing:"PROCESSING",
 succeeded:"SUCCEEDED",failed:"FAILED",cancelled:"CANCELLED",canceled:"CANCELLED",throttled:"THROTTLED"});
const fail=(message,code)=>Object.assign(new Error(message),{code});
const textValue=(value,label,max=500)=>{if(typeof value!=="string"||!value.trim()||value.length>max)throw new Error("Runway Aleph2 adapter requires "+label+".");return value;};

function numericRate(value){
 if(typeof value==="number")return Number.isFinite(value)&&value>0?value:null;
 if(typeof value!=="string")return null;
 const parts=value.trim().split("/");
 if(parts.length===1){const n=Number(parts[0]);return Number.isFinite(n)&&n>0?n:null;}
 if(parts.length===2){const n=Number(parts[0]),d=Number(parts[1]);return Number.isFinite(n)&&Number.isFinite(d)&&n>0&&d>0?n/d:null;}
 return null;
}

function validateAleph2SourceEnvelope(prepared,request){
 const metadata=prepared?.sourceMetadata||prepared?.sourceAsset?.metadata||{};
 const duration=Number(metadata.durationSeconds??metadata.duration_seconds??prepared?.sourceAsset?.durationSeconds);
 const fps=numericRate(metadata.fps??metadata.frameRate??metadata.frame_rate??metadata.avgFrameRate??metadata.avg_frame_rate);
 const width=Number(metadata.width??metadata.videoWidth??metadata.video_width);
 const height=Number(metadata.height??metadata.videoHeight??metadata.video_height);
 if(!Number.isFinite(duration)||duration<2||duration>30)
  throw fail("Aleph 2.0 requires a probed source video between 2 and 30 seconds.","RUNWAY_ALEPH2_DURATION_UNSUPPORTED");
 if(!Number.isFinite(fps)||fps>30)
  throw fail("Aleph 2.0 requires verified source frame-rate metadata at or below 30 FPS.","RUNWAY_ALEPH2_FRAME_RATE_UNSUPPORTED");
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||Math.max(width,height)>1920||width*height>1920*1080)
  throw fail("Aleph 2.0 requires verified source dimensions no larger than 1080p.","RUNWAY_ALEPH2_RESOLUTION_UNSUPPORTED");
 const frames=Array.isArray(request?.keyframes)?request.keyframes:[];
 if(frames.some(frame=>!Number.isFinite(Number(frame.at))||Number(frame.at)<0||Number(frame.at)>=duration))
  throw fail("Aleph 2.0 keyframe timestamps must fall inside the probed source duration.","RUNWAY_ALEPH2_KEYFRAME_TIMESTAMP_INVALID");
 return Object.freeze({durationSeconds:duration,fps,width,height});
}

function validateCapabilities(capabilities){
 if(!capabilities||typeof capabilities!=="object"||Array.isArray(capabilities)||
    !Array.isArray(capabilities.operations)||capabilities.operations.length<1||
    !Array.isArray(capabilities.preserves)||capabilities.preserves.length<1||
    !Number.isInteger(capabilities.maxDurationSeconds)||capabilities.maxDurationSeconds<1||capabilities.maxDurationSeconds>30||
    !Number.isInteger(capabilities.maxKeyframes)||capabilities.maxKeyframes<1||capabilities.maxKeyframes>5)
  throw new Error("Runway Aleph2 adapter requires an explicit, bounded provider capability profile.");
 const operations=[...new Set(capabilities.operations)];
 const preserves=[...new Set(capabilities.preserves)];
 if(operations.length!==capabilities.operations.length||preserves.length!==capabilities.preserves.length)
  throw new Error("Runway Aleph2 capability declarations cannot contain duplicates.");
 return Object.freeze({...capabilities,operations:Object.freeze(operations),preserves:Object.freeze(preserves)});
}

/**
 * Adapt the existing Runway cloud adapter to the durable Neon transformation
 * worker contract. All asset resolution, ephemeral uploads, private ingestion
 * and billing evidence remain delegated to the configured Runway adapter.
 *
 * download() ingests provider output into private staging storage. The worker's
 * mediaIO.publish() must then register/promote the inspected private asset into
 * workflow_assets and return an owner/project-scoped private receipt.
 */
export function createRunwayAleph2TransformationAdapter({runwayAdapter,capabilities,validateOutputUrl,preflightQuote=null,id="runway:aleph2"}={}){
 textValue(id,"a stable adapter ID",80);
 for(const method of ["prepareInput","submit","getStatus","ingestOutputs","resolveActualCost"])
  if(typeof runwayAdapter?.[method]!=="function")throw new Error("Runway Aleph2 adapter is missing "+method+".");
 if(typeof validateOutputUrl!=="function")throw new Error("Runway Aleph2 adapter requires an explicit provider output-host allowlist validator.");
 if(preflightQuote!==null&&typeof preflightQuote!=="function")throw new Error("Runway Aleph2 adapter pricing preflight must be a function.");
 const declared=validateCapabilities(capabilities);
 if(runwayAdapter.provider&&runwayAdapter.provider!=="runway")throw new Error("Runway Aleph2 adapter provider identity is invalid.");
 if(runwayAdapter.model&&runwayAdapter.model!=="aleph2")throw new Error("Runway Aleph2 adapter must use the Aleph 2.0 model profile.");
 return Object.freeze({
  id,provider:"runway",model:"aleph2",capabilities:declared,
  async preflight(context){
   if(typeof runwayAdapter.assertActualCostReady!=="function")
    throw fail("Aleph 2.0 requires linked-workspace per-task billing readiness before submission.","RUNWAY_TASK_BILLING_DISABLED");
   await runwayAdapter.assertActualCostReady();
   if(typeof preflightQuote==="function")return preflightQuote({...context,provider:"runway",model:"aleph2",adapterId:id});
   const plan=context?.plan||{};
   return createRunwayAleph2PreflightQuote({
    adapterId:id,requestHash:context?.requestHash,durationSeconds:plan.durationSeconds,
    outputFormat:plan.outputFormat||"mp4",
    width:context?.sourceMetadata?.width??null,height:context?.sourceMetadata?.height??null
   });
  },
  async submit({request,prepared,job,signal,idempotencyKey}={}){
   if(!request||!job||signal?.aborted)throw fail("Runway Aleph2 submission context is incomplete or cancelled.","VIDEO_TRANSFORM_INPUT_INVALID");
   const keyframes=Array.isArray(request.keyframes)?request.keyframes:[];
   if(typeof request.prompt!=="string"||!request.prompt.trim()||request.prompt.length>1000)
    throw fail("Aleph 2.0 requires a non-empty prompt of at most 1,000 characters.","RUNWAY_ALEPH2_PROMPT_INVALID");
   if(keyframes.length>5)
    throw fail("Aleph 2.0 accepts at most five keyframe images.","RUNWAY_ALEPH2_KEYFRAME_LIMIT_EXCEEDED");
   const sourceEnvelope=validateAleph2SourceEnvelope(prepared,request);
   // Aleph 2.0 edits the supplied source clip. The approved plan's duration
   // therefore has to reserve the same whole-second billing envelope as the
   // independently probed source, before any ephemeral upload or provider POST.
   const approvedDuration=Number(request.durationSeconds);
   if(!Number.isFinite(approvedDuration)||approvedDuration<2||approvedDuration>30||
      Math.ceil(approvedDuration)!==Math.ceil(sourceEnvelope.durationSeconds))
    throw fail("The approved Aleph 2.0 quote does not cover the probed source duration; re-quote and re-approve before submission.","RUNWAY_ALEPH2_APPROVED_QUOTE_DURATION_MISMATCH");
   const input={
    provider:"runway",model:"aleph2",operation:"video-to-video",
    prompt:request.prompt,durationSeconds:sourceEnvelope.durationSeconds,
    sourceMetadata:sourceEnvelope,
    sourceVideoAssetId:request.sourceAsset?.id,
    keyframeAssetIds:keyframes.map(frame=>frame.assetId),
    keyframes:keyframes.map(frame=>({assetId:frame.assetId,at:frame.at})),
    idempotencyKey
   };
   const providerPrepared=await runwayAdapter.prepareInput(input,{job,signal,idempotencyKey,prepared});
   if(!providerPrepared||typeof providerPrepared.videoUri!=="string"||!providerPrepared.videoUri.startsWith("runway://"))
    throw fail("Runway Aleph2 source and keyframes were not securely prepared.","VIDEO_INPUT_ASSET_RESOLUTION_REQUIRED");
   if(keyframes.length&&(!Array.isArray(providerPrepared.keyframes)||providerPrepared.keyframes.length!==keyframes.length||
      providerPrepared.keyframes.some((frame,index)=>typeof frame?.uri!=="string"||!frame.uri.startsWith("runway://")||frame.at!==keyframes[index].at)))
    throw fail("Runway Aleph2 keyframe uploads did not preserve the approved timestamps.","VIDEO_TRANSFORM_KEYFRAME_PREPARATION_FAILED");
   const submitted=await runwayAdapter.submit(providerPrepared,{job,signal,idempotencyKey});
   const submittedAt=submitted?.metadata?.submittedAt||submitted?.submittedAt;
   if(typeof submittedAt!=="string"||!Number.isFinite(Date.parse(submittedAt)))
    throw fail("Runway accepted the task without a usable submission timestamp receipt.","RUNWAY_SUBMISSION_TIMESTAMP_MISSING");
   return Object.freeze({...submitted,submittedAt:new Date(submittedAt).toISOString()});
  },
  async poll({taskId,job,signal}={}){
   if(signal?.aborted)throw fail("Runway Aleph2 polling was cancelled.","JOB_CANCELLED");
   const expectedTaskId=textValue(taskId,"a provider task ID",200);
   const result=await runwayAdapter.getStatus(expectedTaskId);
   if(!result||typeof result!=="object"||Array.isArray(result)||result.taskId!==expectedTaskId||
      result.provider!=="runway"||result.model!=="aleph2")
    throw fail("Runway Aleph2 status response does not match the exact submitted provider task, provider and model.","RUNWAY_TASK_IDENTITY_MISMATCH");
   const rawStatus=String(result.status||"").toLowerCase();
   if(!Object.hasOwn(STATUS_MAP,rawStatus))
    throw fail("Runway Aleph2 returned an unsupported task state.","RUNWAY_TASK_STATUS_INVALID");
   return {...result,taskId:expectedTaskId,status:STATUS_MAP[rawStatus],jobId:job?.id};
  },
  async download({taskId,result,job,signal}={}){
   if(signal?.aborted)throw fail("Runway Aleph2 output ingestion was cancelled.","JOB_CANCELLED");
   const expectedTaskId=textValue(taskId,"a provider task ID",200);
   if(!result||result.taskId!==expectedTaskId||result.provider!=="runway"||result.model!=="aleph2")
    throw fail("Runway Aleph2 output receipt does not match the exact submitted provider task, provider and model.","RUNWAY_TASK_IDENTITY_MISMATCH");
   if(result.status!=="SUCCEEDED"||!Array.isArray(result.outputUrls)||result.outputUrls.length<1||result.outputUrls.length>10||
      new Set(result.outputUrls).size!==result.outputUrls.length||result.outputUrls.some(value=>{try{const url=new URL(value);return url.protocol!=="https:"||url.username||url.password||url.port||url.hash;}catch{return true;}}))
    throw fail("Runway Aleph2 completed without a bounded, unique and verified output URL collection.","VIDEO_TRANSFORM_OUTPUT_MISSING");
   for(const outputUrl of result.outputUrls){if(await validateOutputUrl(outputUrl,{providerTaskId:taskId,job})!==true)throw fail("Runway output URL failed the configured host allowlist.","VIDEO_TRANSFORM_OUTPUT_URL_REJECTED");}
   const ingestion=await runwayAdapter.ingestOutputs({
    job,
    task:{taskId,outputUrls:result.outputUrls},
    input:{provider:"runway",model:"aleph2",operation:"video-to-video",
     prompt:result.prompt||null,sourceVideoAssetId:result.sourceVideoAssetId||null},
    idempotencyKey:"runway-aleph2-output:"+taskId
   });
   const privateObjects=ingestion?.privateObjects;
   const valid=Array.isArray(privateObjects)&&privateObjects.length===1&&privateObjects.every(object=>
    object&&object.private===true&&object.ownerId===job?.owner_id&&object.projectId===job?.project_id&&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(object.assetId||""))&&
    typeof object.objectPath==="string"&&object.objectPath.startsWith((job.project_id||job.owner_id)+"/"+object.assetId+"/")&&
    typeof object.mediaType==="string"&&object.mediaType.startsWith("video/")&&
    Number.isSafeInteger(object.byteSize)&&object.byteSize>0&&/^[a-f0-9]{64}$/i.test(String(object.sha256||""))&&
    typeof object.originalName==="string"&&object.originalName.trim());
   if(!valid)throw fail("Runway output was not ingested into a single owner/project-scoped private object receipt.","VIDEO_TRANSFORM_OUTPUT_INGESTION_FAILED");
   return Object.freeze({provider:"runway",model:"aleph2",providerTaskId:taskId,
    privateIngestion:Object.freeze(ingestion),privateObjects:Object.freeze([...privateObjects]),
    assetIds:Object.freeze(privateObjects.map(object=>object.assetId))});
  },
  async resolveActualCost({providerTaskId,result,job,request,task,providerSubmittedAt}={}){
   const submittedAt=task?.providerSubmittedAt||providerSubmittedAt;
   if(typeof submittedAt!=="string"||!Number.isFinite(Date.parse(submittedAt)))
    throw fail("Durable provider-accepted submission timestamp is required for exact Runway usage reconciliation.","VIDEO_TRANSFORM_COST_UNVERIFIED");
   const resolved=await runwayAdapter.resolveActualCost({
    provider:"runway",model:"aleph2",
    job,input:{provider:"runway",model:"aleph2"},
    providerTaskId,
    task:{taskId:providerTaskId,status:String(result?.status||"").toLowerCase(),provider:"runway",model:"aleph2"},
    submissionMetadata:{submittedAt:new Date(submittedAt).toISOString()}
   });
   if(!resolved||typeof resolved.currency!=="string"||!/^[A-Z]{3}$/.test(resolved.currency))
    throw fail("Runway did not return authoritative currency evidence.","VIDEO_TRANSFORM_COST_UNVERIFIED");
   let actualCostMicros=resolved.actualCostMicros;
   if(!Number.isSafeInteger(actualCostMicros)){
    const amount=Number(resolved.amount);
    const micros=amount*1_000_000;
    if(!Number.isFinite(amount)||amount<0||!Number.isSafeInteger(micros))
     throw fail("Runway usage evidence cannot be converted to exact integer micros.","VIDEO_TRANSFORM_COST_UNVERIFIED");
    actualCostMicros=micros;
   }
   const evidenceId=resolved.evidenceReference||resolved.evidenceId;
   if(typeof evidenceId!=="string"||!evidenceId.trim())
    throw fail("Runway usage evidence omitted its authoritative evidence reference.","VIDEO_TRANSFORM_COST_UNVERIFIED");
   return {actualCostMicros,currency:resolved.currency,evidenceId};
  }
 });
}

export function createRunwayAleph2ActualCostResolver(adapters){
 if(!adapters||typeof adapters!=="object"||Array.isArray(adapters))throw new Error("A transformation adapter registry is required.");
 return async function resolveActualCost({adapterId,...context}={}){
  const adapter=adapters[adapterId];
  if(typeof adapter?.resolveActualCost!=="function")throw fail("The selected adapter has no authoritative actual-cost resolver.","VIDEO_TRANSFORM_COST_UNVERIFIED");
  return adapter.resolveActualCost(context);
 };
}

export function createRunwayAleph2InputResolver(){
 return async function resolveAleph2Input(input,{prepared,job}={}){
  const source=prepared?.sourceVideo;
  const frames=Array.isArray(prepared?.keyframes)?prepared.keyframes:[];
  if(!job||!UUID.test(String(job.owner_id||""))||!UUID.test(String(job.project_id||""))||
     prepared?.sourceAsset?.ownerId!==job.owner_id||prepared?.sourceAsset?.projectId!==job.project_id||
     !source||!(source.buffer instanceof Uint8Array)||source.buffer.byteLength<1||
     typeof source.filename!=="string"||typeof source.mimeType!=="string"||!source.mimeType.startsWith("video/"))
   throw fail("Runway Aleph2 requires owner-scoped private source bytes from the Neon media resolver.","VIDEO_INPUT_ASSET_RESOLUTION_REQUIRED");
  const requested=Array.isArray(input?.keyframes)?input.keyframes:[];
  if(frames.length!==requested.length||frames.some((frame,index)=>frame?.assetId!==requested[index].assetId||
     frame.ownerId!==job.owner_id||frame.projectId!==job.project_id||!String(frame.mediaType||"").startsWith("image/")||!(frame?.buffer instanceof Uint8Array)||
     frame.buffer.byteLength<1||typeof frame.filename!=="string"||typeof frame.mimeType!=="string"||
     !frame.mimeType.startsWith("image/")||frame.at!==requested[index].at))
   throw fail("Runway Aleph2 keyframe bytes do not match the approved asset IDs and timestamps.","VIDEO_TRANSFORM_KEYFRAME_PREPARATION_FAILED");
  return {sourceVideo:source,keyframes:frames};
 };
}
