const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fail=(message,code)=>Object.assign(new Error(message),{code,blocked:true});

export function createNeonWorkflowHeyGenTranslationLifecycle({
 gateway,repository,ingestVideoOutput,publishTranslationSubtitle,resolveActualCost,settleOperation
}={}){
 const required={gateway,repository,ingestVideoOutput,resolveActualCost,settleOperation};
 for(const [name,value] of Object.entries(required))if(!value||typeof value!=="object"&&typeof value!=="function")throw new TypeError("HeyGen translation lifecycle requires "+name+".");
 for(const name of ["getTranslation"])if(typeof gateway[name]!=="function")throw new TypeError("HeyGen translation lifecycle gateway is missing "+name+".");
 for(const name of ["getTask","claimNextCompletion","renewCompletion","checkpointOutput","finishCompletion"])if(typeof repository[name]!=="function")throw new TypeError("HeyGen translation lifecycle repository is missing "+name+".");
 if(publishTranslationSubtitle!==null&&publishTranslationSubtitle!==undefined&&typeof publishTranslationSubtitle!=="function")throw new TypeError("publishTranslationSubtitle must be a function when configured.");
 if(typeof gateway.downloadTranslationCaption!=="function"&&typeof gateway.downloadProofreadSrt!=="function")throw new TypeError("HeyGen translation lifecycle gateway requires bounded subtitle download.");

 async function completeClaimedTranslation({lease,workerId,leaseSeconds=90,signal,onLease=()=>{}}={}){
  if(!object(lease)||!UUID.test(String(lease.taskId||""))||!UUID.test(String(lease.ownerId||""))||
   !UUID.test(String(lease.projectScopeId||""))||!UUID.test(String(lease.claimToken||""))||
   typeof lease.providerTranslationId!=="string"||!lease.providerTranslationId.trim()||
   typeof workerId!=="string"||!workerId.trim()||workerId.length>128)
   throw fail("HeyGen translation completion requires a valid tenant-scoped task lease.","HEYGEN_TRANSLATION_LEASE_INVALID");
  if(signal?.aborted)throw fail("HeyGen translation completion was cancelled before reconciliation.","HEYGEN_TRANSLATION_CANCELLED");
  const task=await repository.getTask({providerTranslationId:lease.providerTranslationId,ownerId:lease.ownerId,projectId:lease.projectScopeId});
  if(!object(task)||task.provider!=="heygen"||task.ownerId!==lease.ownerId||task.projectScopeId!==lease.projectScopeId||
   task.providerTranslationId!==lease.providerTranslationId||!task.reservationId||!Number.isFinite(Number(task.maximumUsd)))
   throw fail("HeyGen translation task is unauthorized or lacks its original financial reservation.","HEYGEN_TRANSLATION_TASK_FORBIDDEN");
  if(task.state==="completed"&&task.outputAssetId)return Object.freeze({status:"completed",provider:"heygen",translationId:task.providerTranslationId,
   targetLanguage:task.targetLanguage,assetId:task.outputAssetId,subtitleAssetId:task.subtitleAssetId||null,settled:true,replayed:true,
   actualAmount:task.actualAmount,currency:task.currency,evidenceId:task.evidenceId,evidenceReference:task.evidenceReference});
  try{onLease(Object.freeze({...lease,workerId,leaseSeconds}));}catch{throw fail("HeyGen translation worker could not register its completion heartbeat.","HEYGEN_TRANSLATION_LEASE_INVALID");}
  const ensureLease=()=>{if(signal?.aborted)throw fail("HeyGen translation completion lease was lost or cancelled.","HEYGEN_TRANSLATION_LEASE_LOST");};
  try{
   ensureLease();
   const providerTask=await gateway.getTranslation({translationId:task.providerTranslationId});
   ensureLease();
   if(providerTask.status==="failed"){
    await repository.finishCompletion({...lease,workerId,state:"reconciliation_required",errorCode:providerTask.failureCode||"HEYGEN_TRANSLATION_PROVIDER_FAILED"});
    return Object.freeze({status:"failed",provider:"heygen",translationId:task.providerTranslationId,settled:false,financialState:"reconciliation_required"});
   }
   if(providerTask.status!=="completed"){
    await repository.finishCompletion({...lease,workerId,state:"processing"});
    return Object.freeze({status:"processing",provider:"heygen",translationId:task.providerTranslationId});
   }
   if(!providerTask.videoUrl){
    await repository.finishCompletion({...lease,workerId,state:"reconciliation_required",errorCode:"HEYGEN_TRANSLATION_OUTPUT_URL_MISSING"});
    return Object.freeze({status:"reconciliation_required",provider:"heygen",translationId:task.providerTranslationId,financialState:"reconciliation_required"});
   }
   let assetId=task.outputAssetId||null,subtitleAssetId=task.subtitleAssetId||null;
   if(!assetId){
    const ingested=await ingestVideoOutput({url:providerTask.videoUrl,ownerId:task.ownerId,projectId:task.projectScopeId,
     jobId:task.jobId,runId:task.runId,nodeId:task.nodeId,sourceAssetId:task.sourceAssetId,
     provider:"heygen",model:"video-translation",providerTaskId:task.providerTranslationId,targetLanguage:task.targetLanguage,
     requestHash:task.requestHash,idempotencyKey:"heygen:translation:video:"+task.providerTranslationId});
    ensureLease();
    if(!object(ingested)||!UUID.test(String(ingested.assetId||"")))throw fail("Translated video was not ingested as a private tenant-scoped asset.","HEYGEN_TRANSLATION_PRIVATE_ASSET_REQUIRED");
    assetId=ingested.assetId;
   }
   if(!subtitleAssetId&&providerTask.captionUrl){
    if(typeof publishTranslationSubtitle!=="function")throw fail("HeyGen returned captions but private caption ingestion is not configured.","HEYGEN_TRANSLATION_CAPTION_INGESTION_REQUIRED");
    const subtitles=await (gateway.downloadTranslationCaption||gateway.downloadProofreadSrt).call(gateway,{url:providerTask.captionUrl});
    ensureLease();
    const published=await publishTranslationSubtitle({ownerId:task.ownerId,projectId:task.projectScopeId,jobId:task.jobId,
     runId:task.runId,nodeId:task.nodeId,sourceAssetId:task.sourceAssetId,providerTranslationId:task.providerTranslationId,
     targetLanguage:task.targetLanguage,buffer:subtitles.buffer,mediaType:subtitles.mediaType||"application/x-subrip",
     extension:"srt",idempotencyKey:"heygen:translation:subtitle:"+task.providerTranslationId,
     metadata:{provider:"heygen",operation:"video.translate.subtitles",targetLanguage:task.targetLanguage,requestHash:task.requestHash}});
    if(!object(published)||!UUID.test(String(published.assetId||"")))throw fail("Translated captions were not ingested as a private tenant-scoped asset.","HEYGEN_TRANSLATION_CAPTION_ASSET_REQUIRED");
    subtitleAssetId=published.assetId;
   }
   ensureLease();
   await repository.checkpointOutput({...lease,workerId,assetId,subtitleAssetId});
   const evidence=await resolveActualCost({ownerId:task.ownerId,projectId:task.projectScopeId,
    job:{id:task.jobId},run:{id:task.runId},node:{id:task.nodeId},provider:"heygen",model:"video-translation",
    operation:"video.translate",providerReceipt:{translationId:task.providerTranslationId,status:"completed",
     targetLanguage:task.targetLanguage,assetId,subtitleAssetId},
    usage:{referenceVideoSeconds:Number(task.sourceVideoSeconds),targetLanguage:task.targetLanguage},
    reservationId:task.reservationId,maximumUsd:Number(task.maximumUsd)});
   if(!object(evidence)||evidence.currency!=="USD"||!Number.isFinite(evidence.amount)||evidence.amount<0||
    evidence.amount>Number(task.maximumUsd)+0.000001||typeof evidence.evidenceId!=="string"||!evidence.evidenceId.trim()||
    typeof evidence.evidenceReference!=="string"||!evidence.evidenceReference.trim())
    throw fail("HeyGen translation lacks authoritative actual-cost evidence within its approved ceiling.","HEYGEN_TRANSLATION_COST_EVIDENCE_INVALID");
   const settlement=await settleOperation({ownerId:task.ownerId,projectId:task.projectScopeId,job:{id:task.jobId},run:{id:task.runId},
    node:{id:task.nodeId},idempotencyKey:"workflow:"+task.runId+":"+task.nodeId+":"+task.targetLanguage,
    provider:"heygen",model:"video-translation",operation:"video.translate",providerTaskId:task.providerTranslationId,
    assetId,subtitleAssetId,actualAmount:evidence.amount,currency:evidence.currency,evidenceId:evidence.evidenceId,evidenceReference:evidence.evidenceReference});
   if(!object(settlement)||settlement.settled!==true)throw fail("Translated output is private but financial settlement remains unresolved.","HEYGEN_TRANSLATION_SETTLEMENT_REQUIRED");
   ensureLease();
   await repository.finishCompletion({...lease,workerId,state:"completed",actualAmount:evidence.amount,currency:evidence.currency,
    evidenceType:"provider_task_receipt",evidenceId:evidence.evidenceId,evidenceReference:evidence.evidenceReference,
    providerTaskId:task.providerTranslationId});
   return Object.freeze({status:"completed",provider:"heygen",model:"video-translation",translationId:task.providerTranslationId,
    targetLanguage:task.targetLanguage,assetId,subtitleAssetId,settled:true,providerTaskId:task.providerTranslationId,
    actualAmount:evidence.amount,currency:evidence.currency,evidenceId:evidence.evidenceId,evidenceReference:evidence.evidenceReference});
  }catch(error){
   if(!signal?.aborted&&error?.code!=="HEYGEN_TRANSLATION_LEASE_LOST"){
    try{await repository.finishCompletion({...lease,workerId,state:"reconciliation_required",errorCode:error?.code||"HEYGEN_TRANSLATION_COMPLETION_FAILED"});}catch{}
   }
   throw error;
  }
 }
 async function renewTranslationCompletion(lease){
  return repository.renewCompletion(lease);
 }
 return Object.freeze({provider:"heygen",completeClaimedTranslation,renewTranslationCompletion});
}
