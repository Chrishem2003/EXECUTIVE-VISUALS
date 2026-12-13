import {createHash,randomUUID} from "node:crypto";
import {createElevenLabsAudioGateway} from "./neon-workflow-elevenlabs-audio-adapter.mjs";
import {createNeonWorkflowProviderActualCostResolver} from "./neon-workflow-provider-cost-estimator.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH=/^[a-f0-9]{64}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(message,code)=>Object.assign(new Error(message),{code});
const MAX_AUDIO_BYTES=50*1024*1024;
const boundedName=value=>String(value||"generated-audio").replace(/[^A-Za-z0-9._-]/g,"_").slice(0,180)||"generated-audio";
const safeExtension=value=>{const extension=String(value||"mp3").toLowerCase().replace(/^\./,"");if(!/^[a-z0-9]{1,8}$/.test(extension))throw fail("Generated audio extension is invalid.","ELEVENLABS_AUDIO_INVALID");return extension;};

export function createNeonWorkflowElevenLabsRuntimeOptionsFactory({env=process.env,fetchImpl=globalThis.fetch}={}){
 if(env.ELEVENLABS_ENABLED!=="true"||env.ELEVENLABS_ALLOW_REMOTE!=="true"||!String(env.ELEVENLABS_API_KEY||"").trim())return null;
 if(typeof fetchImpl!=="function")throw new TypeError("ElevenLabs workflow runtime requires fetch.");
 return async function buildElevenLabsRuntimeOptions({storage,workflowAssets,workflowExecutions,workflowDubbingRepository,workflowProviderOperationRepository,authorizeJob}={}){
  if(!storage||typeof storage.upload!=="function"||typeof storage.createSignedUrl!=="function"||
   typeof storage.verifyObject!=="function"||typeof storage.remove!=="function"||
   !workflowAssets||typeof workflowAssets.register!=="function"||typeof workflowAssets.get!=="function"||
   !workflowExecutions||typeof workflowExecutions.getFinancialSettlementContext!=="function"||
   !workflowDubbingRepository||typeof workflowDubbingRepository.getDubbingFinancialEvidence!=="function"||typeof workflowDubbingRepository.registerTask!=="function"||typeof workflowDubbingRepository.getDubbingTaskByNode!=="function"||!workflowProviderOperationRepository||typeof workflowProviderOperationRepository.beginOperation!=="function"||typeof workflowProviderOperationRepository.getOperation!=="function"||typeof workflowProviderOperationRepository.markSubmitting!=="function"||typeof workflowProviderOperationRepository.recordSubmission!=="function"||typeof workflowProviderOperationRepository.completeOperation!=="function"||typeof workflowProviderOperationRepository.markReconciliationRequired!=="function"||typeof authorizeJob!=="function")
   throw fail("ElevenLabs workflow execution requires canonical private storage, asset registry, financial context and project authorization.","ELEVENLABS_RUNTIME_DEPENDENCIES_NOT_READY");

  const providerGateway=createElevenLabsAudioGateway({env,fetchImpl});
  const webhookIds=String(env.ELEVENLABS_DUBBING_WEBHOOK_IDS||"").split(",").map(value=>value.trim()).filter(Boolean);
  const dubbingWebhookReady=String(env.ELEVENLABS_DUBBING_WEBHOOK_SECRET||"").length>=16&&
   webhookIds.length>=1&&webhookIds.length<=3&&webhookIds.every(value=>/^[A-Za-z0-9_-]{1,120}$/.test(value));
  const gateway=Object.freeze({...providerGateway,createDubbing:async input=>{
   if(!dubbingWebhookReady)throw fail("Dubbing is disabled until a signed webhook secret and one to three valid workspace webhook IDs are configured.","ELEVENLABS_DUBBING_WEBHOOK_CONFIGURATION_REQUIRED");
   return providerGateway.createDubbing(input);
  }});
  const actualCostResolver=createNeonWorkflowProviderActualCostResolver();
  async function findReservation(input){
   let reservation=null;
   const nodeId=String(input.node?.id||input.task?.nodeId||"");
   if(input.task){
    const task=input.task;
    if(task.provider!=="elevenlabs"||task.ownerId!==input.ownerId||task.projectScopeId!==input.projectId||
      !UUID.test(String(task.reservationId||""))||task.runId!==input.run?.id&&input.run?.id!==undefined||
      task.jobId!==input.job?.id&&input.job?.id!==undefined||task.nodeId!==nodeId)
     throw fail("Dubbing task scope differs from the requested financial evidence scope.","ELEVENLABS_QUOTE_UNVERIFIED");
    const evidence=await workflowDubbingRepository.getDubbingFinancialEvidence({
     runId:task.runId,nodeId:task.nodeId,ownerId:task.ownerId,projectId:task.projectScopeId,reservationId:task.reservationId
    });
    if(!evidence||evidence.requestHash!==task.requestHash||
      Math.abs(Number(evidence.reservedAmount)-Number(task.maximumUsd))>0.000001)
     throw fail("Dubbing task no longer matches its original immutable financial reservation.","ELEVENLABS_QUOTE_UNVERIFIED");
    reservation={nodeId:evidence.nodeId,provider:evidence.provider,model:evidence.model,currency:evidence.currency,
     requestHash:evidence.requestHash,reservedAmount:evidence.reservedAmount,pricingEvidence:evidence.pricingEvidence};
   }else{
    let financialContext=input.financialContext||null;
    if(!financialContext&&input.leaseToken&&input.workerId&&input.run?.id&&input.job?.id){
     financialContext=await workflowExecutions.getFinancialSettlementContext({
      jobId:input.job.id,ownerId:input.ownerId,workerId:input.workerId,leaseToken:input.leaseToken,runId:input.run.id
     });
    }
    if(!object(financialContext)||!Array.isArray(financialContext.providerReservations))
     throw fail("The original workflow provider reservation is unavailable for audio settlement.","ELEVENLABS_QUOTE_UNVERIFIED");
    reservation=financialContext.providerReservations.find(line=>line?.nodeId===nodeId&&
     line.provider==="elevenlabs"&&line.model===input.model);
   }
   if(!reservation||reservation.currency!=="USD"||reservation.provider!=="elevenlabs"||reservation.model!==input.model||
    !HASH.test(String(reservation.requestHash||""))||!Number.isFinite(Number(reservation.reservedAmount))||
    Number(reservation.reservedAmount)<=0||!object(reservation.pricingEvidence)||!object(reservation.pricingEvidence.rateCardSnapshot))
    throw fail("The immutable USD rate-card reservation for this audio node is incomplete.","ELEVENLABS_QUOTE_UNVERIFIED");
   const snapshot=reservation.pricingEvidence.rateCardSnapshot;
   if(snapshot.provider!=="elevenlabs"||snapshot.model!==input.model||snapshot.currency!=="USD"||
    !HASH.test(String(snapshot.sourceFingerprint||""))||snapshot.sourceFingerprint!==reservation.pricingEvidence.sourceFingerprint||
    snapshot.version!==reservation.pricingEvidence.rateCardVersion||!object(snapshot.rates))
    throw fail("The original source-fingerprinted audio rate-card snapshot does not match the approved provider quote.","ELEVENLABS_QUOTE_UNVERIFIED");
   if(input.task?.requestHash&&input.task.requestHash!==reservation.requestHash)
    throw fail("Dubbing task request hash differs from the original financial approval.","ELEVENLABS_QUOTE_UNVERIFIED");
   if(input.task?.maximumUsd!==undefined&&Math.abs(Number(input.task.maximumUsd)-Number(reservation.reservedAmount))>0.000001)
    throw fail("Dubbing task budget differs from the original provider reservation.","ELEVENLABS_QUOTE_UNVERIFIED");
   return reservation;
  }

  async function verifyEstimate(input={}){
   try{
    const reservation=await findReservation(input);
    const maximumUsd=Number(reservation.reservedAmount);
    if(input.estimate?.requestHash&&input.estimate.requestHash!==reservation.requestHash)return null;
    if(input.estimate?.maximumUsd!==undefined&&Math.abs(Number(input.estimate.maximumUsd)-maximumUsd)>0.000001)return null;
    return Object.freeze({verified:true,currency:"USD",maximumUsd,requestHash:reservation.requestHash,
     rateCardSnapshot:reservation.pricingEvidence.rateCardSnapshot});
   }catch{return null;}
  }

  async function resolveActualCost(input={}){
   const reservation=await findReservation(input);
   const rawUsage=object(input.usage)?input.usage:null;
   if(!rawUsage)throw fail("ElevenLabs actual-cost reconciliation requires structured billable usage.","ELEVENLABS_USAGE_EVIDENCE_REQUIRED");
   let usage=rawUsage;
   if(rawUsage.sourceAudioSeconds!==undefined){
    const seconds=Number(rawUsage.sourceAudioSeconds);
    if(!Number.isFinite(seconds)||seconds<0.5||seconds>10800)throw fail("Dubbing actual usage has invalid source duration.","ELEVENLABS_USAGE_EVIDENCE_REQUIRED");
    usage={audioMinutes:Number((seconds/60).toFixed(6))};
   }
   const providerTaskId=String(input.providerTaskId||input.providerReceipt?.providerRequestId||
    input.providerReceipt?.requestId||
    (input.providerReceipt?.projectId&&input.providerReceipt?.languageId?input.providerReceipt.projectId+":"+input.providerReceipt.languageId:"")||
    input.idempotencyKey||"").trim();
   const evidence=await actualCostResolver({mode:"actual",provider:"elevenlabs",model:input.model,
    input:{providerInput:{}},task:{usage},providerTaskId,maxProviderCostUsd:Number(reservation.reservedAmount),
    rateCardSnapshot:reservation.pricingEvidence.rateCardSnapshot});
   return Object.freeze({...evidence,providerTaskId,evidenceId:providerTaskId});
  }

  async function publishPrivateAsset({ownerId,projectId,jobId,runId,nodeId,buffer,mediaType,extension,metadata={}}={}){
   if(!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||""))||!UUID.test(String(jobId||""))||
    !UUID.test(String(runId||""))||!Buffer.isBuffer(buffer)||!buffer.length||buffer.length>MAX_AUDIO_BYTES||
    typeof mediaType!=="string"||mediaType.length>100||!object(metadata))
    throw fail("Generated audio asset is missing its tenant, workflow or bounded media context.","ELEVENLABS_PRIVATE_ASSET_REQUIRED");
   const assetId=randomUUID(),ext=safeExtension(extension),objectPath=ownerId+"/"+projectId+"/"+assetId+"/generated."+ext;
   const originalName=boundedName("generated-"+String(nodeId||"audio")+"."+ext);
   const sha256=createHash("sha256").update(buffer).digest("hex");
   try{
    const uploadReceipt=await storage.upload(objectPath,buffer,mediaType);
    const uploadVerified=Boolean(uploadReceipt&&typeof storage.bucket==="string"&&storage.bucket.length>0&&
     uploadReceipt.bucket===storage.bucket&&uploadReceipt.path===objectPath&&
     uploadReceipt.size===buffer.byteLength&&uploadReceipt.sha256===sha256&&uploadReceipt.contentType===mediaType);
    if(!uploadVerified)throw fail("ElevenLabs audio upload receipt does not match the configured private bucket, object path, size, SHA-256 and media type.","ELEVENLABS_PRIVATE_ASSET_REQUIRED");
    const verificationReceipt=await storage.verifyObject(objectPath,{
     expectedSize:buffer.byteLength,expectedSha256:sha256,contentType:mediaType
    });
    const readbackVerified=Boolean(verificationReceipt&&typeof storage.bucket==="string"&&storage.bucket.length>0&&
     verificationReceipt.bucket===storage.bucket&&verificationReceipt.path===objectPath&&
     verificationReceipt.size===buffer.byteLength&&verificationReceipt.sha256===sha256&&verificationReceipt.contentType===mediaType);
    if(!readbackVerified)throw fail("ElevenLabs audio storage readback does not match the private upload receipt.","ELEVENLABS_PRIVATE_ASSET_REQUIRED");
    const registered=await workflowAssets.register({assetId,ownerId,projectId,objectPath,mediaType,
     byteSize:buffer.byteLength,sha256,originalName,metadata:{...metadata,jobId,runId,nodeId,provider:"elevenlabs"}});
    if(!registered||registered.assetId!==assetId)throw fail("Generated audio asset registration was not confirmed.","ELEVENLABS_PRIVATE_ASSET_REQUIRED");
    return Object.freeze({assetId,objectPath,mediaType,byteSize:buffer.byteLength,sha256,replayed:registered.replayed===true});
   }catch(error){
    try{await storage.remove(objectPath);}catch{}
    throw error;
   }
  }

  async function resolveSourceAsset({assetId,ownerId,projectId}={}){
   if(!UUID.test(String(assetId||""))||!UUID.test(String(ownerId||""))||!UUID.test(String(projectId||"")))
    throw fail("Dubbing source identity is invalid.","ELEVENLABS_DUBBING_SOURCE_INVALID");
   const asset=await workflowAssets.get({assetId,ownerId,projectId});
   if(!asset||!["audio/mpeg","audio/wav","audio/x-wav","audio/mp4","audio/ogg","video/mp4","video/webm","video/quicktime","video/x-matroska"].includes(asset.mediaType))
    throw fail("Dubbing source is not a private audio/video asset in this project.","ELEVENLABS_DUBBING_SOURCE_INVALID");
   const signedUrl=await storage.createSignedUrl(asset.objectPath,300);
   const response=await fetchImpl(signedUrl,{redirect:"error"});
   if(!response.ok)throw fail("Private dubbing source could not be retrieved from object storage.","ELEVENLABS_DUBBING_SOURCE_INVALID");
   const declared=Number(response.headers?.get?.("content-length")||0);
   const responseType=String(response.headers?.get?.("content-type")||"").split(";")[0].trim().toLowerCase();
   if(declared>MAX_AUDIO_BYTES||responseType&&responseType!==asset.mediaType)
    throw fail("Private dubbing source exceeds the bounded size or media-type contract.","ELEVENLABS_DUBBING_SOURCE_INVALID");
   const reader=response.body?.getReader?.();
   if(!reader)throw fail("Private dubbing source response does not support bounded streaming reads.","ELEVENLABS_DUBBING_SOURCE_INVALID");
   const chunks=[];let size=0;
   while(true){
    const part=await reader.read();
    if(part.done)break;
    size+=part.value?.byteLength||0;
    if(size>MAX_AUDIO_BYTES){try{await reader.cancel();}catch{}throw fail("Private dubbing source exceeds the bounded audio-processing limit.","ELEVENLABS_DUBBING_SOURCE_INVALID");}
    chunks.push(Buffer.from(part.value));
   }
   const buffer=Buffer.concat(chunks,size);
   if(!buffer.length||buffer.length>MAX_AUDIO_BYTES||buffer.length!==Number(asset.byteSize)||
    createHash("sha256").update(buffer).digest("hex")!==String(asset.sha256).toLowerCase())
    throw fail("Private dubbing source size or SHA-256 differs from its registered asset record.","ELEVENLABS_DUBBING_SOURCE_INVALID");
   const durationSeconds=Number(asset.metadata?.durationSeconds??asset.metadata?.probe?.durationSeconds??asset.metadata?.media?.durationSeconds);
   if(!Number.isFinite(durationSeconds)||durationSeconds<0.5||durationSeconds>10800)
    throw fail("Private dubbing source lacks verified media duration metadata.","ELEVENLABS_SOURCE_DURATION_REQUIRED");
   return Object.freeze({buffer,filename:asset.originalName,mimeType:asset.mediaType,durationSeconds});
  }

  async function publishDubbingSubtitles(input={}){
   const text=String(input.text||"");
   if(!text.trim()||Buffer.byteLength(text,"utf8")>2*1024*1024)
    throw fail("Dubbing subtitles are empty or exceed the bounded text limit.","ELEVENLABS_DUBBING_SUBTITLE_ASSET_REQUIRED");
   const mediaType=input.mediaType==="text/vtt"?"text/vtt":"text/plain";
   const extension=input.extension==="vtt"?"vtt":"txt";
   return publishPrivateAsset({...input,buffer:Buffer.from(text,"utf8"),mediaType,extension});
  }

  async function operationRecord(input={}){
   return workflowProviderOperationRepository.getOperation({
    runId:input.runId, nodeId:input.nodeId, ownerId:input.ownerId, projectId:input.projectId,
    provider:input.provider||"elevenlabs", operation:input.operation
   });
  }
  async function beginOperation(input={}){
   return workflowProviderOperationRepository.beginOperation({
    runId:input.runId,jobId:input.jobId,ownerId:input.ownerId,projectId:input.projectId,
    nodeId:input.nodeId,provider:input.provider,model:input.model,operation:input.operation,
    idempotencyKey:input.idempotencyKey,requestHash:input.requestHash,maximumUsd:input.maximumUsd,
    rateCardSnapshot:input.rateCardSnapshot
   });
  }
  async function markSubmitting(input={}){
   const record=await operationRecord(input);
   if(!record)return Object.freeze({recorded:false});
   return workflowProviderOperationRepository.markSubmitting({
    operationId:record.id,ownerId:input.ownerId,projectId:input.projectId,requestHash:input.requestHash
   });
  }
  async function recordSubmission(input={}){
   const record=await operationRecord(input);
   if(!record)return Object.freeze({recorded:false});
   return workflowProviderOperationRepository.recordSubmission({
    operationId:record.id,ownerId:input.ownerId,projectId:input.projectId,
    providerRequestId:input.providerRequestId||null,usage:input.usage
   });
  }
  async function settleOperation(input={}){
   const record=await operationRecord(input);
   if(!record)return Object.freeze({settled:false});
   return workflowProviderOperationRepository.completeOperation({
    operationId:record.id,ownerId:input.ownerId,projectId:input.projectId,
    result:{
     submissionState:"completed",evidenceType:"provider_task_receipt",currency:input.currency,
     provider:input.provider,model:input.model,operation:input.operation,
     providerTaskId:input.providerTaskId,evidenceId:input.evidenceId,evidenceReference:input.evidenceReference,
     assetId:input.assetId,actualAmount:input.actualAmount,
     ...(input.mediaType?{mediaType:input.mediaType}:{}),
     ...(input.subtitleAssetId?{subtitleAssetId:input.subtitleAssetId}:{}),
     ...(input.usage?{usage:input.usage}:{})
    }
   });
  }
  async function markReconciliationRequired(input={}){
   const record=await operationRecord(input);
   if(!record)return Object.freeze({recorded:false});
   return workflowProviderOperationRepository.markReconciliationRequired({
    operationId:record.id,ownerId:input.ownerId,projectId:input.projectId,
    errorCode:input.errorCode||"PROVIDER_OPERATION_AMBIGUOUS"
   });
  }
  async function recordDubbingTask(input={}){
   const registered=await workflowDubbingRepository.registerTask({
    runId:input.runId,jobId:input.jobId,nodeId:input.nodeId,ownerId:input.ownerId,projectId:input.projectId,
    sourceAssetId:input.sourceAssetId,sourceAudioSeconds:input.sourceAudioSeconds,sourceLanguage:input.sourceLanguage,
    providerProjectId:input.providerProjectId,providerLanguageId:input.providerLanguageId,targetLanguage:input.targetLanguage,
    requestHash:input.requestHash,maximumUsd:input.maximumUsd,operation:input.operation||"dubbing"
   });
   if(registered?.recorded!==true)return Object.freeze({recorded:false});
   const task=await workflowDubbingRepository.getDubbingTaskByNode({
    runId:input.runId,nodeId:input.nodeId,ownerId:input.ownerId,projectId:input.projectId
   });
   if(!task||task.providerProjectId!==input.providerProjectId||task.providerLanguageId!==input.providerLanguageId||
      task.requestHash!==input.requestHash||!task.reservationId)
    return Object.freeze({recorded:false});
   return Object.freeze({recorded:true,taskId:registered.taskId||task.id,reservationId:task.reservationId,replayed:registered.replayed===true});
  }
  const getExistingDubbingTask=input=>workflowDubbingRepository.getDubbingTaskByNode(input);
  const dubbingLifecycleOptions=Object.freeze({
   getDubbingTask:input=>workflowDubbingRepository.getDubbingTask(input),
   claimDubbingCompletion:input=>workflowDubbingRepository.claimDubbingCompletion(input),
   renewDubbingLease:input=>workflowDubbingRepository.renewDubbingLease(input),
   checkpointDubbingOutput:input=>workflowDubbingRepository.checkpointDubbingOutput(input),
   markDubbingState:input=>workflowDubbingRepository.markDubbingState(input),
   publishDubbingAudio:input=>publishPrivateAsset({...input,projectId:input.projectId||input.projectScopeId}),
   publishDubbingSubtitles:input=>publishDubbingSubtitles({...input,projectId:input.projectId||input.projectScopeId}),
   resolveActualCost,
   settleOperation
  });
  return Object.freeze({
   gateway,authorizeJob:async input=>await authorizeJob({ownerId:input.ownerId,projectId:input.projectId})===true,
   verifyEstimate,beginOperation,markSubmitting,recordSubmission,settleOperation,markReconciliationRequired,
   publishAudioAsset:publishPrivateAsset,resolveSourceAsset,resolveActualCost,publishDubbingSubtitles,
   recordDubbingTask,getExistingDubbingTask,dubbingLifecycleOptions
  });
 };
}
